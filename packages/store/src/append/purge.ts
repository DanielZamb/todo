import { unlinkSync } from "node:fs";
import type { PurgeTask, TaskId } from "@todo/domain";
import { queueTaskCleanup } from "../attachments/purge-cleanup.ts";
import { type AuthorityOptions, instant } from "../authority/model.ts";
import { authorizationSpans } from "../authority/resolve.ts";
import {
  authorizeTaskWriter,
  taskWriteAuthority,
} from "../authority/task-write.ts";
import { readPurgedTaskIds } from "../projection/purged-tasks.ts";
import { readTask } from "../projection/tasks.ts";
import { catchUpJournal } from "../snapshots/journal.ts";
import { SnapshotRefusal } from "../snapshots/refusal.ts";
import { generationOf, readPublicPosition } from "../sqlite/generation.ts";
import { createOwnerSnapshot } from "../sqlite/owner-snapshot.ts";
import { redactOwnerSnapshots } from "../sqlite/owner-snapshot-redaction.ts";
import {
  attachmentFilesOf,
  completeOwnPurgeCleanup,
  type Store,
  withPurgeWriter,
} from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { storedTask } from "./facts.ts";
import { record } from "./log.ts";
import { type AppendObserver, appendObservations } from "./observations.ts";
import { publishTaskCommit } from "./publication.ts";
import { redactHistoryMany } from "./redact-history.ts";
import type { TransferTarget } from "./transfer.ts";
import { recordMutationRefusal } from "./transfer-refusal.ts";

function purgeTarget(
  reader: ReadLease,
  target: TransferTarget,
  input: typeof PurgeTask.Type,
) {
  if (generationOf(reader) !== target.generation)
    return { kind: "Refused", reason: "stale_generation", seq: null } as const;
  const task = readTask(reader, target.profile, target.task);
  if (task === null) return { kind: "missing_task" } as const;
  if (task.version !== input.from_version)
    return { kind: "conflict", latest: task } as const;
  if (task.deleted_at === null)
    return { kind: "live_task", latest: task } as const;
  return { kind: "eligible", task } as const;
}

export async function appendPurge(
  store: Store,
  target: TransferTarget,
  input: typeof PurgeTask.Type,
  options: AuthorityOptions,
  observe?: AppendObserver,
  wake?: () => void,
) {
  const now = options.now ?? Date.now;
  const time = instant(now());
  const spans = appendObservations(observe);
  const authSpans = authorizationSpans(options.observe);
  const { credential, profile, task } = target;
  const select = (reader: ReadLease) =>
    spans.phase(
      "domain",
      () => purgeTarget(reader, target, input),
      ({ kind }) =>
        kind === "eligible"
          ? "completed"
          : kind === "conflict"
            ? "conflicted"
            : "refused",
    );
  if (input.dry_run) {
    try {
      return store.readCut((reader) => {
        const access = taskWriteAuthority(
          reader,
          credential,
          profile,
          now(),
          authSpans.collect,
        );
        if (access.kind === "denied") return access.refusal;
        if (access.kind !== "allowed") return access;
        const decision = select(reader);
        return decision.kind === "eligible"
          ? ({ kind: "preview", generated_at: time } as const)
          : decision;
      }).value;
    } finally {
      authSpans.deliver();
      spans.deliver();
    }
  }

  let snapshot: ReturnType<typeof createOwnerSnapshot> | undefined;
  // Every Purged id, read in the transaction that purged this Task.
  let purgedIds: readonly TaskId[] = [];
  const written = (() => {
    try {
      return withPurgeWriter(
        store,
        ({ writer, copySnapshot, redact }) => {
          const access = authorizeTaskWriter(
            writer,
            credential,
            profile,
            now(),
            authSpans.collect,
          );
          if (access.kind !== "allowed") return access;
          const decision = select(writer);
          if (decision.kind !== "eligible") {
            if (decision.kind !== "Refused") {
              const missing = decision.kind === "missing_task";
              recordMutationRefusal(
                writer,
                {
                  actor: access.actor,
                  profile,
                  task,
                  version: input.from_version,
                  time,
                },
                "TaskPurged",
                missing
                  ? "profile_mismatch"
                  : decision.kind === "conflict"
                    ? "conflict"
                    : "validation",
                {
                  kind: "TaskPurged",
                  task_id: task,
                  occurred_at: time,
                  ...(missing
                    ? {}
                    : { from_version: input.from_version, changes: {} }),
                },
              );
            }
            return decision;
          }
          snapshot = createOwnerSnapshot(store, "pre-purge", now, copySnapshot);
          redactOwnerSnapshots(store.databasePath, (copy) =>
            redactHistoryMany(copy, [task]),
          );
          return spans.phase(
            "projection",
            () => {
              const before = decision.task;
              const files = attachmentFilesOf(store);
              const seq = record(writer, access.actor, {
                outcome: "committed",
                profile,
                fromVersion: before.version,
                toVersion: null,
                event: {
                  kind: "TaskPurged",
                  entity_version: 1,
                  occurred_at: time,
                  task_id: task,
                  before: storedTask(before),
                },
              });
              if (
                !redact(() =>
                  redactHistoryMany(writer, [task], (row) =>
                    queueTaskCleanup(writer, files, row),
                  ),
                )
              )
                throw new Error("Purge failed to redact its committed Task");
              purgedIds = readPurgedTaskIds(writer);
              writer.run(
                "UPDATE store_state SET generation = generation + 1 WHERE singleton = 1",
              );
              return {
                kind: "purged",
                generated_at: time,
                position: readPublicPosition(writer, seq),
                generation: generationOf(writer),
              } as const;
            },
            () => "completed",
          );
        },
        // After the commit and under the same Writer reservation, never
        // before: a journal id whose Purge rolled back would redact a live Task.
        (outcome) => {
          if (outcome.kind === "purged")
            catchUpJournal(store.databasePath, purgedIds);
        },
      );
    } catch (cause) {
      if (snapshot) {
        try {
          unlinkSync(snapshot.path.replace(/\.sqlite$/u, ".json"));
          unlinkSync(snapshot.path);
        } catch (cleanup) {
          throw new AggregateError(
            [cause, cleanup],
            "Purge and the pre-purge Snapshot cleanup failed",
          );
        }
      }
      // A stored Snapshot, or the folder that holds them, that fails its
      // integrity check is the Owner's to repair: a refusal after the Writer
      // rolled back and the copy is gone, naming the Snapshot when there is one.
      // Only a fault of the transaction's body gets here: the journal write
      // after the commit is caught by the grant, so a Purge that committed is
      // never answered as refused.
      if (cause instanceof SnapshotRefusal && cause.code === "invalid_snapshot")
        return {
          kind: "snapshot_refused",
          code: cause.code,
          message: cause.message,
          ...(cause.snapshotId === undefined
            ? {}
            : { snapshot_id: cause.snapshotId }),
        } as const;
      throw cause;
    } finally {
      spans.deliver();
      authSpans.deliver();
    }
  })();
  if (written.kind !== "purged") return written;
  try {
    completeOwnPurgeCleanup(store);
  } catch (cause) {
    try {
      wake?.();
    } catch {
      /* A later feed scan observes the committed generation. */
    }
    throw cause;
  }
  if (!wake) return written;
  const response = await publishTaskCommit(
    store,
    profile,
    written.generation,
    { credential, now, observe: options.observe },
    wake,
  );
  if (response.kind === "Refused" && response.reason === "stale_generation")
    return { kind: "purged", generated_at: time } as const;
  return response.kind === "publish" ? written : response;
}
