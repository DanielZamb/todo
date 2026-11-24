import type { Database } from "bun:sqlite";
import { Version } from "@todo/domain";
import type { TaskHistoryRedacted } from "@todo/domain/history";
import { Schema } from "effect";
import { taskHistorySchema } from "../../src/migrations/0005.ts";
import { taskHistorySql } from "../../src/queries/task-history.ts";
import {
  created,
  createV4,
  edge,
  emptyReplay,
  eventTime,
  failure,
  getHistory,
  historical,
  insertEvent,
  instant,
  keys,
  noEdges,
  raw,
  rejection,
  sampleTask,
  seedTask,
  taskId,
  useStore,
  work,
} from "./point-read-data.ts";

const a = sampleTask("A", {
  title: "Title erased by Purge",
  description: "Description erased by Purge",
});
const b = sampleTask("B");
const version = a.version;
const linked = { ...a, version: Version.make(2) };
const deleted = { ...linked, deleted_at: instant, version: Version.make(3) };
const ab = edge("A", "B");
const parseReplacements = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      seq: Schema.Int,
      event: Schema.String,
    }),
  ),
);

function currentEvents(db: Database) {
  return db
    .query(
      "SELECT seq, actor, profile, event, from_version, to_version, outcome, reason FROM op_log ORDER BY seq",
    )
    .all();
}

function seed() {
  createV4();
  raw((db) => {
    seedTask(db, deleted);
    seedTask(db, b);
    insertEvent(db, created(a));
    insertEvent(db, created(b));
    insertEvent(db, {
      ...eventTime,
      kind: "DependencyAdded",
      dependent_id: ab.dependent_id,
      blocker_id: ab.blocker_id,
      from_version: version,
      to_version: linked.version,
    });
    insertEvent(
      db,
      {
        ...rejection({ ...ab, ignored: "Attempt payload erased by Purge" }),
        task_id: a.id,
      },
      work,
      "rejected",
    );
    insertEvent(db, {
      ...eventTime,
      entity_version: 2,
      kind: "TaskDeleted",
      before: historical(linked),
      after: historical(deleted),
      dependencies: { ...noEdges, removed: [ab] },
    });
  });
}

function redacted(
  original_kind: string,
  replay: TaskHistoryRedacted["replay"] = emptyReplay,
) {
  return JSON.stringify({
    ...eventTime,
    kind: "TaskHistoryRedacted",
    original_kind,
    attempted_kind:
      original_kind === "TaskAttemptRejected" ? "DependencyAdded" : null,
    task_ids: [taskId("A")],
    replay,
  });
}

function purgeFacts() {
  const supplied = process.env.TODO_POINT_READ_C15_REPLACEMENTS;
  const replacements = supplied
    ? parseReplacements(JSON.parse(supplied))
    : [
        {
          seq: 1,
          event: redacted("TaskCreated", {
            ...emptyReplay,
            versions: [{ id: a.id, version }],
          }),
        },
        {
          seq: 3,
          event: redacted("DependencyAdded", {
            ...emptyReplay,
            dependencies: {
              ...noEdges,
              added: [ab],
              versions: [
                {
                  id: a.id,
                  from_version: version,
                  to_version: linked.version,
                  updated_at: instant,
                },
              ],
            },
          }),
        },
        { seq: 4, event: redacted("TaskAttemptRejected") },
        {
          seq: 5,
          event: redacted("TaskDeleted", {
            ...emptyReplay,
            dependencies: { ...noEdges, removed: [ab] },
            versions: [{ id: a.id, version: deleted.version }],
          }),
        },
      ];
  raw((db) =>
    db
      .transaction(() => {
        const guard = db
          .query<{ sql: string }, []>(
            "SELECT sql FROM sqlite_schema WHERE type = 'trigger' AND name = 'op_log_no_update'",
          )
          .get();
        if (!guard) throw new Error("Expected the Operation log guard");
        db.exec("DROP TRIGGER op_log_no_update");
        for (const { seq, event } of replacements) {
          db.run(
            "UPDATE op_log SET event = ?, entity_version = 1 WHERE seq = ?",
            [event, seq],
          );
        }
        db.run("DELETE FROM tasks WHERE id = ?", [a.id]);
        db.exec(guard.sql);
      })
      .immediate(),
  );
}

function rebuild() {
  raw((db) =>
    db
      .transaction(() => {
        db.exec(
          "DROP TRIGGER task_history_on_insert; DROP TRIGGER task_history_on_update; DROP TABLE task_history",
        );
        db.exec(taskHistorySchema);
      })
      .immediate(),
  );
}

export async function purgeGuardScenario() {
  seed();
  await useStore(() => undefined);
  return raw(
    (db) => {
      const accepted = db.run(
        "UPDATE op_log SET event = ?, entity_version = 1 WHERE seq = 1",
        [redacted("TaskCreated")],
      );
      const row = db.query("SELECT event FROM op_log WHERE seq = 1").get() as {
        event: string;
      };
      const event = JSON.parse(row.event) as Record<string, unknown>;
      const changedEvent = (fields: Record<string, unknown>) =>
        JSON.stringify({ ...event, ...fields });
      const refused = (sql: string, ...parameters: (string | number)[]) =>
        failure(() => db.run(sql, parameters));
      return {
        accepted: {
          changes: accepted.changes,
          kind: event.kind,
          original_kind: event.original_kind,
        },
        refused: {
          seq: refused("UPDATE op_log SET seq = 100 WHERE seq = 1"),
          actor: refused("UPDATE op_log SET actor = 'changed' WHERE seq = 1"),
          actor_kind: refused(
            "UPDATE op_log SET actor_kind = 'owner' WHERE seq = 1",
          ),
          // The kind changes with it, so the column's own CHECK admits the
          // pair and only the History guard can refuse it.
          actor_label: refused(
            "UPDATE op_log SET actor_kind = 'token', actor_label = 'renamed' WHERE seq = 1",
          ),
          profile: refused("UPDATE op_log SET profile = 'home' WHERE seq = 1"),
          outcome: refused(
            "UPDATE op_log SET outcome = 'rejected' WHERE seq = 1",
          ),
          reason: refused("UPDATE op_log SET reason = 'changed' WHERE seq = 1"),
          from_version: refused(
            "UPDATE op_log SET from_version = 1 WHERE seq = 1",
          ),
          to_version: refused("UPDATE op_log SET to_version = 1 WHERE seq = 1"),
          occurred_at: refused(
            "UPDATE op_log SET event = ? WHERE seq = 1",
            changedEvent({ occurred_at: "2026-11-21T11:23:15Z" }),
          ),
          original_kind: refused(
            "UPDATE op_log SET event = ? WHERE seq = 1",
            changedEvent({ original_kind: "TaskEdited" }),
          ),
        },
      };
    },
    true,
    true,
  );
}

export async function purgeScenario(seedOnly = false) {
  seed();
  if (seedOnly) return raw(currentEvents);

  const history = () =>
    useStore((store) => getHistory(store, ["A", "B", "unknown"]).value);
  const pre = await history();
  const beforeKeys = raw(keys);
  raw((db) => db.transaction(() => db.exec(taskHistorySchema)).immediate());
  const migratedTwice = raw(keys);
  const version = raw((db) => db.query("PRAGMA user_version").get());
  const plan = raw((db) =>
    db.query(`EXPLAIN QUERY PLAN ${taskHistorySql}`).all(work, "A"),
  );
  rebuild();
  const preRebuilt = await history();
  const preRebuiltKeys = raw(keys);
  purgeFacts();
  const post = await history();
  const afterKeys = raw(keys);
  rebuild();
  const postRebuilt = await history();
  const postRebuiltKeys = raw(keys);
  const guards = raw(
    (db) => [
      failure(() => db.run("INSERT INTO task_history VALUES ('work', 'C', 1)")),
      failure(() => db.run("UPDATE task_history SET task_id = 'C'")),
      failure(() => db.run("DELETE FROM task_history")),
      failure(() => db.run("UPDATE op_log SET event = event WHERE seq = 1")),
      failure(() => db.run("DELETE FROM op_log WHERE seq = 1")),
      failure(() =>
        db.run(
          "INSERT INTO op_log(actor, profile, entity_version, event, outcome) VALUES ('actor', 'work', 1, '{}', 'committed')",
        ),
      ),
    ],
    false,
  );
  return {
    pre,
    post,
    preRebuilt,
    postRebuilt,
    beforeKeys,
    afterKeys,
    migratedTwice,
    preRebuiltKeys,
    postRebuiltKeys,
    version,
    plan,
    guards,
  };
}
