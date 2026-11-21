import type { Database } from "bun:sqlite";
import { Version } from "@todo/domain";
import { taskHistorySchema } from "../../src/migrations/0005.ts";
import {
  created,
  createV4,
  type Event,
  edge,
  emptyReplay,
  eventTime,
  getHistory,
  historical,
  home,
  insertEvent,
  instant,
  keys,
  noEdges,
  raw,
  rejection,
  sampleTask,
  taskId,
  useStore,
  work,
} from "./point-read-data.ts";

const root = sampleTask("A");
const before = historical(root);
const after = historical({ ...root, id: taskId("B") });
const pair = { before, after };
const ab = edge("A", "B");
const cd = edge("C", "D");
const dependency = {
  dependent_id: ab.dependent_id,
  blocker_id: ab.blocker_id,
  from_version: root.version,
  to_version: Version.make(2),
};
const changes = { ...noEdges, added: [ab], removed: [cd] };
const occurrence = {
  ...after,
  id: taskId("C"),
  occurrence: { id: "occurrence-c", series_id: "series-c", date: "2026-11-21" },
};
const moved = { task: before, move_id: "move-A", original_seq: null };

type Case = {
  readonly event: {
    readonly kind: Event["kind"];
    readonly entity_version: number;
  };
  readonly ids: readonly string[];
  readonly rejection?: true;
};
function committed<Facts extends Case["event"]>(
  event: Facts,
  ids: readonly string[],
): Case {
  return { event, ids };
}

const cases: readonly Case[] = [
  committed(created(root), ["A"]),
  committed({ ...created(root), entity_version: 2, dependencies: changes }, [
    "A",
    "B",
    "C",
    "D",
  ]),
  committed(
    {
      ...eventTime,
      kind: "TaskEdited",
      ...pair,
      series_before: null,
      series_after: null,
      project_before: null,
      project_after: null,
      tags_before: [],
      tags_after: [],
    },
    ["A", "B"],
  ),
  committed(
    {
      ...eventTime,
      kind: "TaskCompleted",
      ...pair,
      next_occurrences: [occurrence],
    },
    ["A", "B", "C"],
  ),
  committed(
    {
      ...eventTime,
      kind: "TaskCancelled",
      ...pair,
      next_occurrences: [occurrence],
    },
    ["A", "B", "C"],
  ),
  committed({ ...eventTime, kind: "TaskReopened", ...pair }, ["A", "B"]),
  committed({ ...eventTime, kind: "TaskDeleted", ...pair }, ["A", "B"]),
  committed(
    {
      ...eventTime,
      kind: "TaskDeleted",
      entity_version: 2,
      ...pair,
      dependencies: changes,
    },
    ["A", "B", "C", "D"],
  ),
  committed(
    { ...eventTime, kind: "TaskPurged", task_id: "different-field", before },
    ["A"],
  ),
  committed(
    {
      ...eventTime,
      kind: "TaskReverted",
      original_seq: 1,
      tasks: [
        { before: null, after },
        { before, after: null },
      ],
      series: [],
    },
    ["A", "B"],
  ),
  committed(
    {
      ...eventTime,
      kind: "TaskReverted",
      entity_version: 2,
      original_seq: 1,
      tasks: [{ before: null, after }, pair],
      series: [],
      dependencies: changes,
    },
    ["A", "B", "C", "D"],
  ),
  committed({ ...eventTime, kind: "TaskMovedOut", ...moved }, ["A"]),
  committed(
    {
      ...eventTime,
      kind: "TaskMovedOut",
      entity_version: 2,
      ...moved,
      dependencies: changes,
    },
    ["A", "B", "C", "D"],
  ),
  committed({ ...eventTime, kind: "TaskMovedIn", ...moved }, ["A"]),
  committed({ ...eventTime, kind: "AttachmentAdded", ...pair }, ["A", "B"]),
  committed({ ...eventTime, kind: "AttachmentRemoved", ...pair }, ["A", "B"]),
  committed({ ...eventTime, kind: "DependencyAdded", ...dependency }, [
    "A",
    "B",
  ]),
  committed(
    { ...eventTime, kind: "DependencyRemoved", ...dependency, blocker_id: "A" },
    ["A"],
  ),
  committed(
    {
      ...eventTime,
      kind: "ReminderFired",
      task_id: "B",
      due_at: instant,
      task_version: 1,
      title: "Reminder",
    },
    ["B"],
  ),
  committed(
    { ...eventTime, kind: "AuthChanged", action: "read", credential_id: "A" },
    [],
  ),
  {
    ...committed(
      {
        ...eventTime,
        kind: "AuthAttemptRejected",
        action: "read",
        code: "auth",
        detail: "expired",
      },
      [],
    ),
    rejection: true,
  },
  committed(
    {
      ...eventTime,
      kind: "ProfileDeleted",
      profile: {
        id: "work",
        name: "Work",
        created_at: instant,
        updated_at: instant,
      },
      access_token_ids: ["A"],
    },
    [],
  ),
  {
    ...committed(
      {
        ...eventTime,
        kind: "ProfileDeletionRejected",
        code: "A",
        visible_task_count: 0,
      },
      [],
    ),
    rejection: true,
  },
  committed(
    {
      ...eventTime,
      kind: "DatabaseRestored",
      generation: "B",
      snapshot_id: "A",
    },
    [],
  ),
  committed(
    {
      ...eventTime,
      kind: "TaskHistoryRedacted",
      original_kind: "TaskReverted",
      attempted_kind: null,
      task_ids: ["A", "A"],
      replay: {
        ...emptyReplay,
        tasks: [{ before: null, after }],
        dependencies: { ...noEdges, removed: [cd] },
        versions: [{ id: "not-linked", version: 1 }],
      },
    },
    ["A", "B", "C", "D"],
  ),
  { ...committed(rejection(ab), ["A", "B"]), rejection: true },
  {
    ...committed(rejection({ ...ab, blocker_id: "A" }), ["A"]),
    rejection: true,
  },
  { ...committed(rejection({ dependent_id: "A" }), []), rejection: true },
  { ...committed(rejection({ blocker_id: "B" }), []), rejection: true },
  {
    ...committed(rejection({ dependent_id: "", blocker_id: "B" }), []),
    rejection: true,
  },
  {
    ...committed(rejection({ dependent_id: "A", blocker_id: "" }), []),
    rejection: true,
  },
  {
    ...committed(rejection({ dependent_id: 7, blocker_id: "B" }), []),
    rejection: true,
  },
  {
    ...committed(rejection({ dependent_id: "A", blocker_id: 7 }), []),
    rejection: true,
  },
  {
    ...committed(rejection({ dependent_id: "A", blocker_id: [] }), []),
    rejection: true,
  },
  {
    ...committed(rejection({ dependent_id: {}, blocker_id: "B" }), []),
    rejection: true,
  },
  { ...committed(rejection("A"), []), rejection: true },
  {
    ...committed(
      {
        ...rejection(null),
        task_id: "C",
        details: {
          truncated: false,
          total: 120,
          witness: {
            code: "dependency_cycle",
            generated_at: instant,
            message: "Cycle",
            details: {
              dependent_id: "A",
              blocker_id: "B",
              path: ["A", "B", "A"],
            },
          },
        },
      },
      ["C"],
    ),
    rejection: true,
  },
];

function replaceRefusal(db: Database, seq: number, id: string) {
  const guard = db
    .query<{ sql: string }, []>(
      "SELECT sql FROM sqlite_schema WHERE name = 'op_log_no_update'",
    )
    .get();
  if (!guard) throw new Error("Expected the Operation log guard");
  db.exec("DROP TRIGGER op_log_no_update");
  db.run("UPDATE op_log SET event = ? WHERE seq = ?", [
    JSON.stringify({
      ...eventTime,
      kind: "TaskHistoryRedacted",
      original_kind: "TaskAttemptRejected",
      attempted_kind: "DependencyAdded",
      task_ids: [id],
      replay: emptyReplay,
    }),
    seq,
  ]);
  db.exec(guard.sql);
}

export async function mixedHistory() {
  createV4();
  await useStore(() => undefined);
  const expected: { profile: string; task_id: string; seq: number }[] = [];
  raw((db) =>
    db
      .transaction(() => {
        for (const profile of [work, home]) {
          cases.forEach(({ event, ids, rejection }, index) => {
            const seq = insertEvent(
              db,
              event,
              profile,
              rejection ? "rejected" : "committed",
            );
            const replace = rejection && index % 5 === 0;
            if (replace) replaceRefusal(db, seq, "D");
            for (const id of replace ? ["D"] : ids)
              expected.push({ profile, task_id: id, seq });
          });
        }
        insertEvent(db, created(root), null);
      })
      .immediate(),
  );
  expected.sort(
    (a, b) =>
      a.profile.localeCompare(b.profile) ||
      a.task_id.localeCompare(b.task_id) ||
      a.seq - b.seq,
  );
  const generated = raw(keys);
  const allIds = ["A", "B", "C", "D", "different-field", "not-linked", "7"];
  const read = () =>
    useStore((store) => [
      getHistory(store, allIds, work).value,
      getHistory(store, allIds, home).value,
    ]);
  const history = await read();
  raw((db) => db.transaction(() => db.exec(taskHistorySchema)).immediate());
  return {
    cases: cases.length,
    generated,
    expected,
    rebuilt: raw(keys),
    history,
    rebuiltHistory: await read(),
  };
}
