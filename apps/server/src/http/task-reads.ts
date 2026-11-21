import {
  BearerCredential,
  exitStatus,
  TaskRead,
  TodoApi,
} from "@todo/contract";
import { OpLogEntry } from "@todo/domain/history";
import type { Authority } from "@todo/store";
import { Effect, Schema } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { accessError, missingProfile, missingTask, storage } from "./errors.ts";
import { listRequest, taskFilterClock } from "./task-query.ts";
import type { HttpSpans } from "./tracing.ts";

export function taskReadHandlers(authority: Authority, spans: HttpSpans) {
  return {
    list: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "list",
      ({ params, query }) =>
        Effect.gen(function* () {
          const credential = yield* BearerCredential;
          const read = yield* storage(() =>
            authority.listTasks(
              { credential, profile: params.profile },
              listRequest(query),
              taskFilterClock(),
            ),
          );
          if (read.kind === "auth_refused")
            return yield* Effect.fail(accessError(read));
          if (read.kind === "profile_deleted")
            return yield* Effect.fail(missingProfile());
          if (read.kind === "profile_absent") return [];
          if (!read.value.ok)
            return yield* Effect.fail({
              ...exitStatus(2),
              generated_at: new Date().toISOString(),
              code: "search_too_broad",
              message: read.value.error.message,
            } as const);
          return read.value.tasks;
        }).pipe(spans.encode(Schema.Array(TaskRead))),
    ),
    show: HttpApiBuilder.handler(TodoApi, "tasks", "show", ({ params }) =>
      Effect.gen(function* () {
        const credential = yield* BearerCredential;
        const read = yield* storage(() =>
          authority.showTask(
            { credential, profile: params.profile },
            params.task,
          ),
        );
        if (read.kind === "auth_refused")
          return yield* Effect.fail(accessError(read));
        if (read.kind === "profile_deleted")
          return yield* Effect.fail(missingProfile());
        if (read.kind === "profile_absent")
          return yield* Effect.fail(missingTask(params.task));
        return (
          read.value ??
          (yield* Effect.fail(missingTask(params.task, read.profile)))
        );
      }).pipe(spans.encode(TaskRead)),
    ),
  };
}

export const historyHandlers = (authority: Authority, spans: HttpSpans) =>
  HttpApiBuilder.group(TodoApi, "reads", (handlers) =>
    handlers.handle("history", ({ params }) =>
      Effect.gen(function* () {
        const credential = yield* BearerCredential;
        const read = yield* storage(() =>
          authority.taskHistory(
            { credential, profile: params.profile },
            params.task,
          ),
        );
        if (read.kind === "auth_refused")
          return yield* Effect.fail(accessError(read));
        if (read.kind === "profile_deleted")
          return yield* Effect.fail(missingProfile());
        return read.kind === "profile_absent" ? [] : read.value;
      }).pipe(spans.encode(Schema.Array(OpLogEntry))),
    ),
  );
