import type { Database } from "bun:sqlite";
import { isDeepStrictEqual } from "node:util";
import type { OpLogEntry } from "@todo/domain/history";
import { MigrationRefusal } from "./types.ts";

// Evaluate candidate 15's history-reads predicates directly against migrated op_log
// as an independent Oracle for rewrite's trigger-populated `task_history`.
const c15TaskPair =
  "json_extract(event,'$.before.id')=:id OR json_extract(event,'$.after.id')=:id";
const c15TaskChanges = (path: string) =>
  `EXISTS (SELECT 1 FROM json_each(event,'${path}') c WHERE json_extract(c.value,'$.before.id')=:id OR json_extract(c.value,'$.after.id')=:id)`;
const c15Edges = (path: string) =>
  `EXISTS (SELECT 1 FROM json_each(event,'${path}.added') e WHERE json_extract(e.value,'$.dependent_id')=:id OR json_extract(e.value,'$.blocker_id')=:id) OR EXISTS (SELECT 1 FROM json_each(event,'${path}.removed') e WHERE json_extract(e.value,'$.dependent_id')=:id OR json_extract(e.value,'$.blocker_id')=:id)`;
const c15Successor = `${c15TaskPair} OR EXISTS (SELECT 1 FROM json_each(event,'$.next_occurrences') n WHERE json_extract(n.value,'$.id')=:id)`;
const c15Predicates: Record<OpLogEntry["event"]["kind"], string> = {
  TaskCreated: `json_extract(event,'$.task.id')=:id OR ${c15Edges("$.dependencies")}`,
  TaskEdited: c15TaskPair,
  TaskCompleted: c15Successor,
  TaskCancelled: c15Successor,
  TaskReopened: c15TaskPair,
  TaskDeleted: `${c15TaskPair} OR ${c15Edges("$.dependencies")}`,
  TaskPurged: `json_extract(event,'$.before.id')=:id OR ${c15Edges("$.dependencies")}`,
  TaskReverted: `${c15TaskChanges("$.tasks")} OR ${c15Edges("$.dependencies")}`,
  TaskMovedOut: `json_extract(event,'$.task.id')=:id OR ${c15Edges("$.dependencies")}`,
  TaskMovedIn: "json_extract(event,'$.task.id')=:id",
  AttachmentAdded: c15TaskPair,
  AttachmentRemoved: c15TaskPair,
  DependencyAdded:
    "json_extract(event,'$.dependent_id')=:id OR json_extract(event,'$.blocker_id')=:id",
  DependencyRemoved:
    "json_extract(event,'$.dependent_id')=:id OR json_extract(event,'$.blocker_id')=:id",
  ReminderFired: "json_extract(event,'$.task_id')=:id",
  TaskAttemptRejected: `json_extract(event,'$.task_id')=:id OR EXISTS (
    SELECT 1 FROM json_each(event,'$.violations') v
    WHERE json_type(v.value,'$.received.dependent_id')='text'
      AND json_extract(v.value,'$.received.dependent_id')<>''
      AND json_type(v.value,'$.received.blocker_id')='text'
      AND json_extract(v.value,'$.received.blocker_id')<>''
      AND (json_extract(v.value,'$.received.dependent_id')=:id OR json_extract(v.value,'$.received.blocker_id')=:id))`,
  AuthChanged: "0",
  AuthAttemptRejected: "0",
  ProfileDeleted: "0",
  ProfileDeletionRejected: "0",
  DatabaseRestored: "0",
  TaskHistoryRedacted: `EXISTS (SELECT 1 FROM json_each(event,'$.task_ids') t WHERE t.value=:id) OR ${c15TaskChanges("$.replay.tasks")} OR ${c15Edges("$.replay.dependencies")}`,
};
const c15Relevant = `CASE json_extract(event,'$.kind') ${Object.entries(
  c15Predicates,
)
  .map(([kind, predicate]) => `WHEN '${kind}' THEN (${predicate})`)
  .join(" ")} ELSE 0 END`;

const taskSlotKeys = new Set(["task", "before", "after", "next_occurrences"]);
const containerKeys = new Set([
  "tasks",
  "replay",
  "dependencies",
  "added",
  "removed",
  "violations",
  "received",
  "details",
  "witness",
]);

export function referencesTaskId(
  value: unknown,
  id: string,
  inTaskSlot = false,
): boolean {
  if (Array.isArray(value))
    return value.some((item) => referencesTaskId(item, id, inTaskSlot));
  if (value === null || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (
    (inTaskSlot && record.id === id) ||
    record.task_id === id ||
    record.dependent_id === id ||
    record.blocker_id === id
  ) {
    return true;
  }
  if (Array.isArray(record.path) && record.path.includes(id)) return true;
  for (const key of Object.keys(record)) {
    if (taskSlotKeys.has(key) && referencesTaskId(record[key], id, true)) {
      return true;
    }
    if (containerKeys.has(key) && referencesTaskId(record[key], id, false)) {
      return true;
    }
  }
  return false;
}

function collectReferencedTaskIds(
  value: unknown,
  out: Set<string>,
  inTaskSlot = false,
): void {
  if (Array.isArray(value)) {
    for (const item of value) collectReferencedTaskIds(item, out, inTaskSlot);
    return;
  }
  if (value === null || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  if (inTaskSlot && typeof record.id === "string" && record.id.length > 0) {
    out.add(record.id);
  }
  for (const key of ["task_id", "dependent_id", "blocker_id"] as const) {
    const val = record[key];
    if (typeof val === "string" && val.length > 0) out.add(val);
  }
  if (Array.isArray(record.path)) {
    for (const entry of record.path) {
      if (typeof entry === "string" && entry.length > 0) out.add(entry);
    }
  }
  if (Array.isArray(record.task_ids)) {
    for (const entry of record.task_ids) {
      if (typeof entry === "string" && entry.length > 0) out.add(entry);
    }
  }
  for (const key of Object.keys(record)) {
    if (taskSlotKeys.has(key)) {
      collectReferencedTaskIds(record[key], out, true);
    } else if (containerKeys.has(key)) {
      collectReferencedTaskIds(record[key], out, false);
    }
  }
}

export function collectHistoryOraclePairs(
  targetDb: Database,
  targetView: {
    readonly profiles: readonly { readonly id: string }[];
    readonly deletedProfiles: readonly string[];
    readonly tasks: readonly {
      readonly id: string;
      readonly profile_id: string;
    }[];
    readonly purged: readonly string[];
  },
) {
  const pairKeys = new Set<string>();
  const allProfiles = new Set<string>([
    ...targetView.profiles.map((p) => p.id),
    ...targetView.deletedProfiles,
  ]);
  const allTaskIds = new Set<string>([
    ...targetView.tasks.map((t) => t.id),
    ...targetView.purged,
  ]);
  for (const row of targetDb
    .query<{ profile: string; task_id: string }, []>(
      "SELECT DISTINCT profile, task_id FROM task_history",
    )
    .all()) {
    pairKeys.add(`${row.profile}\0${row.task_id}`);
    allProfiles.add(row.profile);
    allTaskIds.add(row.task_id);
  }
  for (const t of targetView.tasks) {
    pairKeys.add(`${t.profile_id}\0${t.id}`);
  }
  for (const row of targetDb
    .query<{ profile: string; event: string }, []>(
      "SELECT profile, event FROM op_log WHERE profile IS NOT NULL",
    )
    .all()) {
    allProfiles.add(row.profile);
    const ids = new Set<string>();
    collectReferencedTaskIds(JSON.parse(row.event), ids);
    for (const id of ids) {
      allTaskIds.add(id);
      pairKeys.add(`${row.profile}\0${id}`);
    }
  }
  for (const profile of allProfiles) {
    for (const taskId of allTaskIds) {
      pairKeys.add(`${profile}\0${taskId}`);
    }
  }
  return [...pairKeys]
    .map((key) => {
      const sepIdx = key.indexOf("\0");
      return {
        profile: key.slice(0, sepIdx),
        task_id: key.slice(sepIdx + 1),
      };
    })
    .sort(
      (a, b) =>
        (a.profile < b.profile ? -1 : a.profile > b.profile ? 1 : 0) ||
        (a.task_id < b.task_id ? -1 : a.task_id > b.task_id ? 1 : 0),
    );
}

export function verifyTaskHistoryAgainstC15Oracle(
  targetDb: Database,
  targetView: Parameters<typeof collectHistoryOraclePairs>[1] & {
    readonly taskHistory: readonly {
      readonly profile: string;
      readonly task_id: string;
      readonly seq: number;
    }[];
  },
) {
  const candidatePairs = collectHistoryOraclePairs(targetDb, targetView);
  const c15Query = targetDb.prepare<
    { seq: number },
    { profile: string; id: string }
  >(
    `SELECT seq FROM op_log WHERE profile = :profile AND (${c15Relevant}) ORDER BY seq`,
  );
  const c15HistoryPairs: Array<{
    profile: string;
    task_id: string;
    seq: number;
  }> = [];
  try {
    for (const pair of candidatePairs) {
      for (const hit of c15Query.all({
        profile: pair.profile,
        id: pair.task_id,
      })) {
        c15HistoryPairs.push({
          profile: pair.profile,
          task_id: pair.task_id,
          seq: hit.seq,
        });
      }
    }
  } finally {
    c15Query.finalize();
  }
  c15HistoryPairs.sort(
    (a, b) =>
      (a.profile < b.profile ? -1 : a.profile > b.profile ? 1 : 0) ||
      (a.task_id < b.task_id ? -1 : a.task_id > b.task_id ? 1 : 0) ||
      a.seq - b.seq,
  );
  if (!isDeepStrictEqual(targetView.taskHistory, c15HistoryPairs)) {
    throw new MigrationRefusal(
      "verification_failed",
      "Verification mismatch for A task_history vs c15 history-reads predicates",
      1,
    );
  }
}
