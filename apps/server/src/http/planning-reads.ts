import {
  BearerCredential,
  PlanningView,
  Projects,
  Tags,
  TodoApi,
} from "@todo/contract";
import { type Authority, materializeTasks } from "@todo/store";
import { derivePlanningView } from "@todo/sync";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { catalogSpans } from "./catalog-spans.ts";
import { accessError, missingProfile, storage } from "./errors.ts";
import { planningClock } from "./planning-clock.ts";
import type { HttpSpans } from "./tracing.ts";

type DefinitionReadFailure = Exclude<
  ReturnType<Authority["projects"]>,
  { kind: "read" }
>;

export function planningReadHandlers(authority: Authority, spans: HttpSpans) {
  const definitionRead = <A>(
    run: (
      credential: string,
    ) => { kind: "read"; value: readonly A[] } | DefinitionReadFailure,
  ) =>
    Effect.gen(function* () {
      const credential = yield* BearerCredential;
      const read = yield* storage(() => run(credential));
      if (read.kind === "auth_refused")
        return yield* Effect.fail(accessError(read));
      if (read.kind === "profile_deleted")
        return yield* Effect.fail(missingProfile());
      return read.kind === "read" ? read.value : [];
    });

  return {
    projects: HttpApiBuilder.handler(
      TodoApi,
      "reads",
      "projects",
      ({ params }) =>
        definitionRead((credential) =>
          authority.projects({ credential, profile: params.profile }),
        ).pipe(spans.encode(Projects)),
    ),
    tags: HttpApiBuilder.handler(TodoApi, "reads", "tags", ({ params }) =>
      definitionRead((credential) =>
        authority.tags({ credential, profile: params.profile }),
      ).pipe(spans.encode(Tags)),
    ),
    view: HttpApiBuilder.handler(
      TodoApi,
      "reads",
      "view",
      ({ params, query }) =>
        Effect.gen(function* () {
          const credential = yield* BearerCredential;
          const clock = planningClock(query);
          if (!clock.ok) return yield* Effect.fail(clock.error);
          const phases = catalogSpans(spans, "reads.view");
          const read = yield* storage(() => {
            const read = authority.planningView({
              credential,
              profile: params.profile,
            });
            if (read.kind === "auth_refused" || read.kind === "profile_deleted")
              return read;
            const tasks =
              read.kind === "read"
                ? phases.measure("task_materialization", () =>
                    materializeTasks(read.value),
                  )
                : [];
            return {
              kind: "view",
              value: phases.measure("projection", () =>
                derivePlanningView(params.view, clock.now, clock.day, tasks),
              ),
            } as const;
          });
          if (read.kind === "auth_refused")
            return yield* Effect.fail(accessError(read));
          if (read.kind === "profile_deleted")
            return yield* Effect.fail(missingProfile());
          return read.value;
        }).pipe(spans.encode(PlanningView)),
    ),
  };
}
