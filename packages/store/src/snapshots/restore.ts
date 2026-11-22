import { randomUUID } from "node:crypto";
import type { SnapshotManifest, TaskId } from "@todo/domain";
import { redactHistory } from "../append/redact-history.ts";
import { instant } from "../authority/model.ts";
import { copiedFacts, publishOwnerSnapshot } from "../sqlite/owner-snapshot.ts";
import { redactOwnerSnapshots } from "../sqlite/owner-snapshot-redaction.ts";
import {
  attachmentFilesOf,
  completePurgeCleanup,
  type Store,
  withRestoreWriter,
} from "../sqlite/store.ts";
import { readManifest, snapshotDirectory } from "./files.ts";
import { readJournal, writeJournal } from "./journal.ts";
import { type CleanupRow, readLiveFacts } from "./live-facts.ts";
import { prepareStage, removeStage, stagePath } from "./stage.ts";
import { verifySnapshot } from "./verify.ts";

type Counts = ReadonlyArray<{
  readonly profile: string;
  readonly name: string;
  readonly count: number;
}>;

function taskCounts(before: Counts, after: Counts) {
  const profiles = [
    ...new Set([...before, ...after].map(({ profile }) => profile)),
  ].sort();
  return profiles.map((profile) => {
    const was = before.find((row) => row.profile === profile);
    const now = after.find((row) => row.profile === profile);
    return {
      profile,
      name: now?.name ?? was?.name ?? profile,
      before: was?.count ?? 0,
      after: now?.count ?? 0,
    };
  });
}

const union = (...lists: readonly (readonly TaskId[])[]) => [
  ...new Set(lists.flat()),
];

export interface RestoreOptions {
  readonly dryRun: boolean;
  readonly now: () => number;
  readonly wake?: (() => void) | undefined;
}

/**
 * A Restore previews with a dry run, which writes nothing. An apply replaces
 * all content with the Snapshot's. Before it does, it takes a "pre-restore"
 * Snapshot, writes the Purged ids to the journal beside the database and
 * redacts every stored Snapshot with them. The Purged ids, the credentials
 * and the owner of the running database survive the Restore.
 */
export function restoreSnapshot(
  store: Store,
  id: string,
  options: RestoreOptions,
) {
  const directory = snapshotDirectory(store.databasePath);
  const source = readManifest(directory, id).value;
  verifySnapshot(source);
  const files = attachmentFilesOf(store);

  function stageFor(
    current: SnapshotManifest,
    purged: readonly TaskId[],
    cleanup: readonly CleanupRow[],
  ) {
    const stage = stagePath(directory);
    try {
      prepareStage({ source: current.path, stage, purged, cleanup, files });
      return { stage, facts: copiedFacts(stage) };
    } catch (error) {
      removeStage(stage);
      throw error;
    }
  }

  if (options.dryRun) {
    const live = readLiveFacts(store);
    const { stage, facts } = stageFor(
      source,
      union(live.purged, readJournal(directory)),
      live.cleanup,
    );
    removeStage(stage);
    return {
      id,
      dry_run: true,
      seq_before: live.seq,
      seq_after: facts.seq,
      seq_delta: facts.seq - live.seq,
      task_counts: taskCounts(live.counts, facts.task_counts),
      safety_snapshot: null,
      generation: live.generation,
    } as const;
  }

  const applied = withRestoreWriter(store, (lease) => {
    const live = readLiveFacts(store);
    const purged = union(live.purged, readJournal(directory));
    const safety = publishOwnerSnapshot({
      databasePath: store.databasePath,
      reason: "pre-restore",
      now: options.now,
      copy: lease.copySnapshot,
    });
    writeJournal(directory, purged);
    if (purged.length > 0)
      redactOwnerSnapshots(store.databasePath, (copy) => {
        let changed = false;
        for (const task of purged)
          if (redactHistory(copy, task)) changed = true;
        return changed;
      });
    const { stage, facts } = stageFor(
      readManifest(directory, id).value,
      purged,
      live.cleanup,
    );
    try {
      const generation = randomUUID();
      const replaced = lease.replace({
        stage,
        snapshot: id,
        generation,
        occurred_at: instant(options.now()),
      });
      return {
        live,
        facts,
        safety,
        generation,
        seq: replaced.seq,
        wal_peak_bytes: replaced.wal_peak_bytes,
      };
    } finally {
      removeStage(stage);
    }
  });
  try {
    completePurgeCleanup(store);
  } finally {
    try {
      options.wake?.();
    } catch {
      /* A later feed scan observes the committed generation. */
    }
  }
  const { live, facts } = applied;
  return {
    operation_position: { generation: applied.generation, seq: applied.seq },
    id,
    dry_run: false,
    seq_before: live.seq,
    seq_after: facts.seq,
    seq_delta: facts.seq - live.seq,
    task_counts: taskCounts(live.counts, facts.task_counts),
    safety_snapshot: readManifest(directory, applied.safety.id).value,
    generation: applied.generation,
    wal_peak_bytes: applied.wal_peak_bytes,
  } as const;
}
