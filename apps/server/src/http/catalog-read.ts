import {
  BearerCredential,
  type CatalogQuery,
  CatalogReply,
  exitStatus,
  TodoApi,
} from "@todo/contract";
import { SearchTooBroad, type TaskPredicate } from "@todo/domain";
import {
  type Authority,
  type CatalogKnown,
  materializeCatalogFacts,
} from "@todo/store";
import { selectCatalog } from "@todo/sync";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { catalogSpans } from "./catalog-spans.ts";
import { accessError, missingProfile, storageFailure } from "./errors.ts";
import { filterUsage, planningClock } from "./planning-clock.ts";
import { listRequest } from "./task-query.ts";
import type { HttpSpans } from "./tracing.ts";

function knownCatalog(query: CatalogQuery) {
  const {
    known_generation: generation,
    known_seq: seq,
    known_day: day,
    known_stamp: stamp,
  } = query;
  if ([generation, seq, day, stamp].every((value) => value === undefined))
    return { ok: true, known: undefined } as const;
  if (
    generation !== undefined &&
    seq !== undefined &&
    day !== undefined &&
    stamp !== undefined
  )
    return {
      ok: true,
      known: { generation, seq, day, stamp } satisfies CatalogKnown,
    } as const;
  return {
    ok: false,
    error: filterUsage(
      "known_generation, known_seq, known_day and known_stamp go together; send all four from an earlier reply, or none.",
    ),
  } as const;
}

function catalogTaskRequest(query: CatalogQuery) {
  const request = listRequest(query);
  const predicates: TaskPredicate[] = [...(request.filter?.predicates ?? [])];
  if (query.project_id !== undefined)
    predicates.push({ kind: "ProjectId", id: query.project_id });
  if (query.tag_id !== undefined)
    predicates.push({ kind: "TagId", id: query.tag_id });
  return { ...request, filter: { kind: "And", predicates } } as const;
}

export function catalogHandler(authority: Authority, spans: HttpSpans) {
  return HttpApiBuilder.handler(
    TodoApi,
    "reads",
    "catalog",
    ({ params, query }) =>
      Effect.gen(function* () {
        const credential = yield* BearerCredential;
        const known = knownCatalog(query);
        const clock = planningClock(query);
        if (!clock.ok) return yield* Effect.fail(clock.error);
        if (!known.ok) return yield* Effect.fail(known.error);
        const { day, now } = clock;
        const options = catalogSpans(spans, "reads.catalog");
        const result = yield* Effect.try({
          try: () => {
            const read = authority.catalog(
              { credential, profile: params.profile },
              day,
              known.known,
            );
            if (read.kind !== "read") return read;
            if (read.value.kind === "outside_calendar") return read.value;
            const result = read.value.value;
            if (result.unchanged)
              return { kind: "catalog", value: result } as const;
            const { rows, ...header } = result;
            const facts = options.measure("task_materialization", () =>
              materializeCatalogFacts(rows),
            );
            const selected = options.measure("domain", () =>
              selectCatalog(
                facts,
                {
                  view: query.view ?? "all",
                  tasks: query.tasks ?? "all",
                  day: header.day,
                  request: catalogTaskRequest(query),
                },
                options,
              ),
            );
            return {
              kind: "catalog",
              value: { ...header, now, ...selected },
            } as const;
          },
          catch: (error) =>
            error instanceof SearchTooBroad
              ? {
                  ...exitStatus(2),
                  generated_at: new Date().toISOString(),
                  code: "search_too_broad" as const,
                  message: error.message,
                }
              : storageFailure(),
        });
        if (result.kind === "auth_refused")
          return yield* Effect.fail(accessError(result));
        if (result.kind === "outside_calendar")
          return yield* Effect.fail(
            filterUsage(
              "The planning day in this time zone must be between 0000-01-01 and 9999-12-31.",
            ),
          );
        if (result.kind !== "catalog")
          return yield* Effect.fail(missingProfile());
        return result.value;
      }).pipe(spans.encode(CatalogReply)),
  );
}
