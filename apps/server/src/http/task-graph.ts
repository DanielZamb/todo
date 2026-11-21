import { BearerCredential, GraphReport, TodoApi } from "@todo/contract";
import { graphReport, Instant, TaskGraph } from "@todo/domain";
import { measureSpan } from "@todo/profiler";
import { type Authority, materializeTaskGraph } from "@todo/store";
import { Effect, Schema } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { accessError, missingProfile, missingTask, storage } from "./errors.ts";
import { type HttpSpans, noteDependencyOperation } from "./tracing.ts";

export const graphHandler = (authority: Authority, spans: HttpSpans) =>
  HttpApiBuilder.handler(TodoApi, "tasks", "graph", ({ params }) =>
    Effect.gen(function* () {
      noteDependencyOperation("tasks.graph");
      const credential = yield* BearerCredential;
      const generated_at = Schema.decodeUnknownSync(Instant)(
        new Date().toISOString(),
      );
      const read = yield* storage(() =>
        authority.taskGraph(
          { credential, profile: params.profile },
          spans.observeStorage,
        ),
      );
      if (read.kind === "auth_refused")
        return yield* Effect.fail(accessError(read));
      if (read.kind === "profile_deleted")
        return yield* Effect.fail(missingProfile());
      if (read.kind === "profile_absent")
        return yield* Effect.fail(missingTask(params.task));
      const report = yield* storage(() => {
        const facts = measureSpan(
          () => materializeTaskGraph(read.value),
          (interval) =>
            spans.observe({
              ...interval,
              stage: "task_materialization",
              outcome: "completed",
              metadata: { statement: "store.read" },
            }),
        );
        return measureSpan(
          () =>
            graphReport(
              TaskGraph.from({ profile_id: read.profile.id, ...facts }),
              params.task,
              generated_at,
            ),
          (interval, report) =>
            spans.observe({
              ...interval,
              stage: "graph",
              outcome: report ? "completed" : "refused",
              metadata: { statement: "store.graph" },
            }),
        );
      });
      return (
        report ?? (yield* Effect.fail(missingTask(params.task, read.profile)))
      );
    }).pipe(spans.encode(GraphReport)),
  );
