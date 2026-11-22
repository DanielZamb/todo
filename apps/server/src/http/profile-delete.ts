import {
  BearerCredential,
  exitStatus,
  ProfileDeletionReport,
  TodoApi,
} from "@todo/contract";
import type { Authority } from "@todo/store";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { accessError, storageFailure } from "./errors.ts";
import { type HttpSpans, noteTaskOperation } from "./tracing.ts";

/** DELETE /profiles/{profile}: the Store decides, takes the Snapshot and writes. */
export function profileDeleteHandler({
  authority,
  spans,
  wake,
}: {
  readonly authority: Authority;
  readonly spans: HttpSpans;
  readonly wake: () => void;
}) {
  return HttpApiBuilder.handler(
    TodoApi,
    "reads",
    "deleteProfile",
    ({ params, payload }) =>
      Effect.gen(function* () {
        noteTaskOperation("profiles.delete");
        const credential = yield* BearerCredential;
        const result = yield* Effect.tryPromise({
          try: () =>
            authority.deleteProfile(
              { credential, profile: params.profile },
              payload,
              spans.observe,
              wake,
            ),
          catch: storageFailure,
        });
        switch (result.kind) {
          case "auth_refused":
            return yield* Effect.fail(accessError(result));
          case "refused": {
            const { generated_at, code, message } = result;
            return yield* code === "not_found"
              ? Effect.fail({
                  ...exitStatus(3),
                  generated_at,
                  code,
                  message,
                })
              : Effect.fail({
                  ...exitStatus(2),
                  generated_at,
                  code,
                  message,
                  details: { visible_task_count: result.visible_task_count },
                });
          }
          case "preview":
          case "deleted":
            return result.report;
        }
      }).pipe(spans.encode(ProfileDeletionReport)),
  );
}
