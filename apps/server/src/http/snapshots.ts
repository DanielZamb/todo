import {
  BearerCredential,
  InternalError,
  InvalidTask,
  NotFound,
  SnapshotList,
  SnapshotPruneReport,
  SnapshotRestoreReport,
  TodoApi,
} from "@todo/contract";
import { SnapshotManifest } from "@todo/domain";
import type { Authority, AuthRefusal, SnapshotRefused } from "@todo/store";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { accessError } from "./errors.ts";
import { type HttpSpans, noteTaskOperation } from "./tracing.ts";

const failure = () =>
  new InternalError({ message: "Snapshot operation failed" });

function refusal(result: AuthRefusal | SnapshotRefused) {
  return result.kind === "auth_refused"
    ? accessError(result)
    : new InvalidTask({ message: result.message });
}

/** Show and Restore name one Snapshot, so an unknown id is a 404. */
function lookupRefusal(result: AuthRefusal | SnapshotRefused) {
  return result.kind === "snapshot_refused" && result.code === "not_found"
    ? new NotFound({ message: result.message })
    : refusal(result);
}

/** The five Owner Snapshot routes; the Store does every decision. */
export function snapshotHandlers({
  authority,
  spans,
  wake,
}: {
  readonly authority: Authority;
  readonly spans: HttpSpans;
  readonly wake: () => void;
}) {
  const attempt = <A>(run: () => A) => {
    noteTaskOperation("snapshots");
    return Effect.try({ try: run, catch: failure });
  };
  return {
    list: HttpApiBuilder.handler(TodoApi, "snapshots", "list", () =>
      Effect.gen(function* () {
        const credential = yield* BearerCredential;
        const result = yield* attempt(() =>
          authority.listSnapshots(credential),
        );
        if (result.kind !== "listed")
          return yield* Effect.fail(refusal(result));
        return {
          snapshots: result.snapshots,
          last_snapshot_at: result.last_snapshot_at,
        };
      }).pipe(spans.encode(SnapshotList)),
    ),
    create: HttpApiBuilder.handler(
      TodoApi,
      "snapshots",
      "create",
      ({ payload }) =>
        Effect.gen(function* () {
          const credential = yield* BearerCredential;
          const result = yield* attempt(() =>
            authority.createSnapshot(credential, payload.reason),
          );
          if (result.kind !== "created")
            return yield* Effect.fail(refusal(result));
          return result.manifest;
        }).pipe(spans.encode(SnapshotManifest)),
    ),
    show: HttpApiBuilder.handler(TodoApi, "snapshots", "show", ({ params }) =>
      Effect.gen(function* () {
        const credential = yield* BearerCredential;
        const result = yield* attempt(() =>
          authority.showSnapshot(credential, params.snapshot),
        );
        if (result.kind !== "shown")
          return yield* Effect.fail(lookupRefusal(result));
        return result.manifest;
      }).pipe(spans.encode(SnapshotManifest)),
    ),
    restore: HttpApiBuilder.handler(
      TodoApi,
      "snapshots",
      "restore",
      ({ params, payload }) =>
        Effect.gen(function* () {
          const credential = yield* BearerCredential;
          const result = yield* attempt(() =>
            authority.restoreSnapshot(
              credential,
              params.snapshot,
              payload.dry_run,
              wake,
            ),
          );
          if (result.kind !== "restored")
            return yield* Effect.fail(lookupRefusal(result));
          const { report } = result;
          return {
            ...("operation_position" in report && {
              operation_position: report.operation_position,
            }),
            id: report.id,
            dry_run: report.dry_run,
            seq_before: report.seq_before,
            seq_after: report.seq_after,
            seq_delta: report.seq_delta,
            task_counts: report.task_counts,
            safety_snapshot: report.safety_snapshot,
            generation: report.generation,
          };
        }).pipe(spans.encode(SnapshotRestoreReport)),
    ),
    prune: HttpApiBuilder.handler(
      TodoApi,
      "snapshots",
      "prune",
      ({ payload }) =>
        Effect.gen(function* () {
          const credential = yield* BearerCredential;
          const result = yield* attempt(() =>
            authority.pruneSnapshots(credential, payload.dry_run),
          );
          if (result.kind !== "pruned")
            return yield* Effect.fail(refusal(result));
          return {
            dry_run: result.dry_run,
            removed: result.removed,
            retained: result.retained,
          };
        }).pipe(spans.encode(SnapshotPruneReport)),
    ),
  };
}
