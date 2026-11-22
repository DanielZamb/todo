import {
  OccurrenceOrigin,
  Recurrence,
  Series,
  TaskDetails,
} from "@todo/domain";
import { Schema } from "effect";
import { redactHistory } from "../../src/append/redact-history.ts";
import { withPurgeWriter } from "../../src/sqlite/store.ts";
import {
  created,
  createV4,
  insertEvent,
  instant,
  raw,
  sampleTask,
  seedTask,
  useStore,
  work,
} from "./point-read-data.ts";

// Only a migrated candidate 15 database holds a legacy Series: its id is
// `legacy-series:` plus the id of the origin Task, which has no occurrence.
const legacy = "legacy-series:origin";

const definition = Schema.decodeUnknownSync(Series)({
  id: legacy,
  profile_id: work,
  entity_version: 1,
  row_version: 1,
  recurrence: Schema.decodeUnknownSync(Recurrence)({
    dtstart: { kind: "date", date: "2026-03-06" },
    rrule: "FREQ=DAILY;COUNT=5",
    exdate: [],
  }),
  task: Schema.decodeUnknownSync(TaskDetails)(sampleTask("origin")),
  created_at: instant,
  updated_at: instant,
  deleted_at: null,
});

/** Purging one occurrence must keep the legacy Series of the Task that survives. */
export async function purgeLegacySeriesScenario() {
  createV4();
  const origin = sampleTask("origin");
  const occurrence = sampleTask("occurrence", {
    occurrence: Schema.decodeUnknownSync(OccurrenceOrigin)({
      id: "origin-occurrence",
      series_id: legacy,
      date: "2026-03-07",
    }),
  });
  raw((db) => {
    seedTask(db, origin);
    seedTask(db, occurrence);
    insertEvent(db, { ...created(origin), series: definition });
    insertEvent(db, created(occurrence));
  });
  // Opening the Store migrates the database and projects the Series.
  const before = await useStore(() => raw(seriesIds));
  const changed = await useStore((store) =>
    withPurgeWriter(store, ({ writer, redact }) =>
      redact(() => redactHistory(writer, occurrence.id)),
    ),
  );
  return {
    before,
    changed,
    after: raw(seriesIds),
    purged: raw((db) => db.query("SELECT id FROM purged_tasks").all()),
    tasks: raw((db) => db.query("SELECT id FROM tasks ORDER BY id").all()),
    events: raw((db) =>
      db
        .query(
          "SELECT seq, json_extract(event, '$.kind') AS kind, json_extract(event, '$.series.id') AS series FROM op_log ORDER BY seq",
        )
        .all(),
    ),
  };
}

function seriesIds(db: Parameters<Parameters<typeof raw>[0]>[0]) {
  return db.query("SELECT id FROM series ORDER BY id").all();
}
