import {
  BearerCredential,
  exitStatus,
  type InvalidTaskInput,
  QuickAddDraft,
  TodoApi,
} from "@todo/contract";
import { parseQuickAdd } from "@todo/domain";
import { measureSpan } from "@todo/profiler";
import type { Authority } from "@todo/store";
import { Effect, Result } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { accessError, missingProfile, storage } from "./errors.ts";
import type { HttpSpans } from "./tracing.ts";

export const quickAddHandler = (authority: Authority, spans: HttpSpans) =>
  HttpApiBuilder.handler(TodoApi, "reads", "quickAdd", ({ params, payload }) =>
    Effect.gen(function* () {
      const credential = yield* BearerCredential;
      const read = yield* storage(() =>
        authority.authenticateProfile({ credential, profile: params.profile }),
      );
      if (read.kind === "auth_refused")
        return yield* Effect.fail(accessError(read));
      if (read.kind === "profile_deleted")
        return yield* Effect.fail(missingProfile());

      const parsed = measureSpan(
        () => parseQuickAdd(payload),
        (interval, result) =>
          spans.observe({
            ...interval,
            stage: "domain",
            outcome: Result.isSuccess(result) ? "completed" : "refused",
            metadata: { operation: "reads.quickAdd" },
          }),
      );
      if (Result.isFailure(parsed))
        return yield* Effect.fail({
          _tag: "InvalidTask",
          ...exitStatus(2),
          message: parsed.failure,
        } satisfies typeof InvalidTaskInput.Type);
      return parsed.success;
    }).pipe(spans.encode(QuickAddDraft)),
  );
