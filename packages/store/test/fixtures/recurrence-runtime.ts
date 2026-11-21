import { strict as assert } from "node:assert";
import {
  createSeries,
  editSeries,
  OccurrenceOrigin,
  Recurrence,
  Series,
  type TaskAppend,
  TaskDetails,
  transitionTask,
  Version,
} from "@todo/domain";
import { append, loadPackagedEngine, type Store } from "@todo/store";
import { Schema } from "effect";
import { taskHistorySchema } from "../../src/migrations/0005.ts";
import { authoritySchema } from "../../src/migrations/0006.ts";
import { profileDeletionIndex } from "../../src/migrations/0007.ts";
import { visibleSeriesOccurrences } from "../../src/projection/series.ts";
import {
  createV4,
  eventTime,
  historical,
  home,
  insertEvent,
  instant,
  raw,
  sampleTask,
  taskId,
  useStore,
  work,
} from "./point-read-data.ts";

const engine = loadPackagedEngine();
const recurrence = Schema.decodeUnknownSync(Recurrence)({
  dtstart: { kind: "date", date: "2026-03-06" },
  rrule: "FREQ=DAILY;COUNT=5",
  exdate: [],
});

function definition(id: string, profile = work, fields: Partial<Series> = {}) {
  return Schema.decodeUnknownSync(Series)({
    id,
    profile_id: profile,
    entity_version: 1,
    row_version: 1,
    recurrence,
    task: Schema.decodeUnknownSync(TaskDetails)(sampleTask(id)),
    created_at: instant,
    updated_at: instant,
    deleted_at: null,
    ...fields,
  });
}

const clockRule = (utc: string) =>
  Schema.decodeUnknownSync(Recurrence)({
    dtstart: { kind: "instant", utc, time_zone: "UTC" },
    rrule: "FREQ=DAILY;COUNT=5",
    exdate: [],
  });

const createWriter =
  (store: Store): TaskAppend =>
  (command) =>
    append(store, {
      actor: "recurrence fixture",
      profile: work,
      generation: 1,
      occurredAt: instant,
      command,
    });

const retained = {
  ...recurrence,
  exdate: Array.from({ length: 1001 }, () => recurrence.dtstart),
};

const log = "SELECT seq, event, outcome FROM op_log ORDER BY seq";
createV4();
const seeded = raw((db) => {
  db.exec(taskHistorySchema);
  db.exec(authoritySchema);
  db.exec(profileDeletionIndex);
  db.exec("PRAGMA user_version = 7");
  const legacy = definition("legacy-series:legacy");
  const detached = definition("legacy-series:detached");
  const foreign = definition("legacy-series:ordinary", home);
  const deleted = definition("deleted");
  const removed = definition("removed");
  const rejected = definition("rejected");
  const dated = definition("dated");
  const tasks = [
    [legacy, sampleTask("legacy")],
    [detached, sampleTask("detached", { legacy_series_detached: true })],
    [foreign, sampleTask("foreign", { profile_id: home })],
    [deleted, sampleTask("archived")],
    [removed, sampleTask("removed")],
    [
      definition("legacy-series:retained", work, { recurrence: retained }),
      sampleTask("retained"),
    ],
    [
      definition("legacy-series:clock", work, {
        recurrence: clockRule("2026-10-26T09:00:00Z"),
      }),
      sampleTask("clock"),
    ],
    [
      definition("old-clock", work, {
        recurrence: clockRule("2026-10-26T09:00:00Z"),
      }),
      sampleTask("old-clock", {
        occurrence: Schema.decodeUnknownSync(OccurrenceOrigin)({
          id: "old-clock-origin",
          series_id: "old-clock",
          date: "2026-10-27",
        }),
      }),
    ],
    [
      dated,
      sampleTask("dated", {
        occurrence: Schema.decodeUnknownSync(OccurrenceOrigin)({
          id: "old-origin",
          series_id: "dated",
          date: "2026-03-07",
        }),
      }),
    ],
  ] as const;
  for (const [series, task] of tasks) {
    db.query("INSERT INTO tasks(id, profile_id, payload) VALUES (?, ?, ?)").run(
      task.id,
      task.profile_id,
      JSON.stringify(task),
    );
    insertEvent(
      db,
      {
        ...eventTime,
        kind: "TaskCreated",
        task: historical(task),
        series,
        project: null,
        tags: [],
      },
      task.profile_id,
    );
  }
  const ordinary = sampleTask("ordinary");
  db.query("INSERT INTO tasks(id, profile_id, payload) VALUES (?, ?, ?)").run(
    ordinary.id,
    ordinary.profile_id,
    JSON.stringify(ordinary),
  );

  insertEvent(db, {
    ...eventTime,
    kind: "TaskEdited",
    before: historical(sampleTask("archived")),
    after: historical(sampleTask("archived", { version: Version.make(2) })),
    series_before: deleted,
    series_after: {
      ...deleted,
      row_version: Version.make(2),
      deleted_at: instant,
    },
    project_before: null,
    project_after: null,
    tags_before: [],
    tags_after: [],
  });
  insertEvent(db, {
    ...eventTime,
    kind: "TaskReverted",
    original_seq: 5,
    tasks: [],
    series: [{ before: removed, after: null }],
  });
  insertEvent(
    db,
    {
      ...eventTime,
      kind: "TaskHistoryRedacted",
      original_kind: "TaskCreated",
      attempted_kind: null,
      task_ids: [],
      replay: {
        tasks: [],
        series: [{ before: null, after: rejected }],
        projects: [],
        tags: [],
        versions: [],
        series_versions: [],
      },
    },
    work,
    "rejected",
  );
  insertEvent(db, {
    ...eventTime,
    kind: "TaskHistoryRedacted",
    original_kind: "TaskCreated",
    attempted_kind: null,
    task_ids: [],
    replay: {
      tasks: [],
      series: [{ before: null, after: definition("redacted") }],
      projects: [],
      tags: [],
      versions: [],
      series_versions: [],
    },
  });
  return db.query(log).all();
});

const migrated = await useStore(
  (store) =>
    store.readCut((lease) => ({
      rows: lease.all(
        "SELECT id, profile_id, version, json_extract(payload, '$.deleted_at') AS deleted_at FROM series ORDER BY id",
      ),
      log: lease.all(log),
      schema: lease.all("SELECT user_version FROM pragma_user_version()"),
    })).value,
);
assert.deepEqual(migrated.log, seeded);

const plan = raw((db) =>
  db
    .query(`EXPLAIN QUERY PLAN ${visibleSeriesOccurrences}`)
    .all("work", "dated"),
);

const completed = await useStore(async (store) => {
  const append = createWriter(store);
  for (const id of ["legacy", "detached", "ordinary", "dated"]) {
    const outcome = await transitionTask(
      taskId(id),
      { action: "complete", from_version: Version.make(1) },
      append,
    );
    assert.equal(outcome.kind, "Committed");
  }
  return store.readCut((lease) =>
    lease.all(
      `SELECT json_extract(payload, '$.occurrence.series_id') AS series,
       json_extract(payload, '$.occurrence.date') AS day
     FROM tasks
     WHERE json_extract(payload, '$.occurrence.time.kind') = 'date'
     ORDER BY series`,
    ),
  ).value;
});

const retainedLimits = await useStore(async (store) => {
  const append = createWriter(store);
  const kept = await editSeries(
    taskId("retained"),
    { from_version: Version.make(1), changes: {}, recurrence: retained },
    append,
  );
  const increased = await editSeries(
    taskId("retained"),
    {
      from_version: Version.make(2),
      changes: {},
      recurrence: {
        ...retained,
        exdate: [...retained.exdate, retained.dtstart],
      },
    },
    append,
  );
  return { kept: kept.kind, increased: increased.kind };
});

const editedClocks = await useStore(async (store) => {
  const append = createWriter(store);
  const rows = [];
  for (const id of ["clock", "old-clock"]) {
    const result = await editSeries(
      taskId(id),
      {
        from_version: Version.make(1),
        changes: {},
        recurrence: clockRule("2026-10-26T18:00:00Z"),
      },
      append,
    );
    assert.equal(result.kind, "Committed");
    rows.push(result.task.occurrence?.time);
  }
  return rows;
});

await useStore(async (store) => {
  const first = await createSeries(
    taskId("fault-task"),
    { task: { title: "Fault test" }, recurrence },
    createWriter(store),
  );
  assert.equal(first.kind, "Committed");
});
raw((db) =>
  db.exec(`
  CREATE TRIGGER fail_successor BEFORE INSERT ON tasks
  WHEN json_extract(NEW.payload, '$.occurrence.date') = '2026-03-07'
  BEGIN SELECT RAISE(ABORT, 'intentional successor projection failure'); END;
  CREATE TRIGGER fail_series_edit BEFORE UPDATE ON series
  BEGIN SELECT RAISE(ABORT, 'intentional Series projection failure'); END;
`),
);

const rollback = await useStore(async (store) => {
  const append = createWriter(store);
  const read = () =>
    store.readCut((lease) => ({
      tasks: lease.all("SELECT payload FROM tasks ORDER BY id"),
      series: lease.all("SELECT payload FROM series ORDER BY id"),
      log: lease.all(log),
    })).value;
  const before = read();
  const finish = await transitionTask(
    taskId("fault-task"),
    { action: "complete", from_version: Version.make(1) },
    append,
  );
  const edit = await editSeries(
    taskId("fault-task"),
    {
      from_version: Version.make(1),
      changes: { title: "Do not retain" },
      recurrence,
    },
    append,
  );
  return {
    finish: finish.kind,
    edit: edit.kind,
    after: read(),
    before,
  };
});
assert.deepEqual(rollback.after, rollback.before);

console.log(
  JSON.stringify({
    engine,
    schema: migrated.schema,
    definitions: migrated.rows,
    plan,
    completed,
    editedClocks,
    retainedLimits,
    rollback: { finish: rollback.finish, edit: rollback.edit },
  }),
);
