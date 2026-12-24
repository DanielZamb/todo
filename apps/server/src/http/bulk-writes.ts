import {
  BatchEditReport,
  type BatchEditRequest,
  type BatchEditRow,
  BearerCredential,
  exitStatus,
  ImportReport,
  type ImportRequest,
  TodoApi,
} from "@todo/contract";
import type { Instant, ProfileId } from "@todo/domain";
import type { Authority } from "@todo/store";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import {
  accessError,
  missingProfile,
  missingTask,
  storageFailure,
} from "./errors.ts";
import {
  type HttpSpans,
  noteExpectedRefusal,
  noteTaskOperation,
} from "./tracing.ts";

type BatchItem = Extract<
  Awaited<ReturnType<Authority["appendBatchEdit"]>>,
  { kind: "batch" }
>["items"][number];

function batchRow(
  { task_id, from_version, ...item }: BatchItem,
  generated_at: Instant,
): BatchEditRow {
  const base = { task_id, from_version };
  switch (item.kind) {
    case "updated":
      return {
        ...base,
        current_version: item.current_version,
        outcome: "updated",
      };
    case "conflict":
      return {
        ...base,
        current_version: item.current_version,
        outcome: "rejected",
        error: {
          ...exitStatus(4),
          generated_at,
          code: "occ_conflict",
          message:
            "Conflict. Reload Tasks, preview and apply with the current Version.",
          details: { current_version: item.current_version },
        },
      };
    case "missing": {
      const context = missingTask(task_id, item.profile);
      return {
        ...base,
        current_version: null,
        outcome: "rejected",
        error: {
          ...exitStatus(3),
          generated_at,
          code: "not_found",
          message: context.message,
          details: { current_version: null, ...context.details },
        },
      };
    }
    case "rejected":
      return {
        ...base,
        current_version: item.current_version,
        outcome: "rejected",
        error: {
          ...exitStatus(2),
          generated_at,
          code: item.code,
          message: "Change rejected. Check the field value and preview again.",
          details: { current_version: item.current_version },
        },
      };
  }
}

export function bulkWriteHandlers({
  authority,
  spans,
  wake,
}: {
  readonly authority: Authority;
  readonly spans: HttpSpans;
  readonly wake: () => void;
}) {
  function batch(profile: ProfileId, input: BatchEditRequest) {
    return Effect.gen(function* () {
      noteTaskOperation("tasks.batchEdit");
      const credential = yield* BearerCredential;
      const result = yield* Effect.tryPromise({
        try: () =>
          authority.appendBatchEdit(
            { credential, profile },
            input,
            spans.observe,
            wake,
          ),
        catch: storageFailure,
      });
      switch (result.kind) {
        case "auth_refused":
          return yield* Effect.fail(accessError(result));
        case "profile_deleted":
          return yield* Effect.fail(missingProfile());
        case "profile_absent":
          noteExpectedRefusal();
          return yield* Effect.fail(storageFailure());
        case "batch":
          return {
            generated_at: result.generated_at,
            dry_run: result.dry_run,
            items: result.items.map((item) =>
              batchRow(item, result.generated_at),
            ),
            totals: result.totals,
            ...(result.position && { operation_position: result.position }),
          } satisfies BatchEditReport;
        default:
          return yield* Effect.fail(storageFailure());
      }
    }).pipe(spans.encode(BatchEditReport));
  }
  function importTasks(profile: ProfileId, input: ImportRequest) {
    return Effect.gen(function* () {
      noteTaskOperation("tasks.importTasks");
      const credential = yield* BearerCredential;
      const result = yield* Effect.tryPromise({
        try: () =>
          authority.appendImport(
            { credential, profile },
            input,
            spans.observe,
            wake,
          ),
        catch: storageFailure,
      });
      switch (result.kind) {
        case "auth_refused":
          return yield* Effect.fail(accessError(result));
        case "profile_deleted":
          return yield* Effect.fail(missingProfile());
        case "absent_profile_with_work":
          noteExpectedRefusal();
          return yield* Effect.fail(storageFailure());
        case "import":
          return {
            generated_at: result.generated_at,
            dry_run: result.dry_run,
            items: result.items.map((item) => {
              if (item.outcome !== "rejected") return item;
              const { exit, ...error } = item.error;
              return { ...item, error: { ...exitStatus(exit), ...error } };
            }),
            totals: result.totals,
            ...(result.position && { operation_position: result.position }),
            ...(result.snapshot_id !== undefined && {
              snapshot_id: result.snapshot_id,
            }),
          } satisfies ImportReport;
        default:
          return yield* Effect.fail(storageFailure());
      }
    }).pipe(spans.encode(ImportReport));
  }

  return {
    batchEdit: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "batchEdit",
      ({ params, payload }) => batch(params.profile, payload),
    ),
    importTasks: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "importTasks",
      ({ params, payload }) => importTasks(params.profile, payload),
    ),
  };
}
