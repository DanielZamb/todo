import type { Database } from "bun:sqlite";
import { ProfileId } from "@todo/domain";
import { Event, TaskHistoryRedacted } from "@todo/domain/history";
import { Schema } from "effect";
import { seriesChanges } from "../projection/series-facts.ts";

const schema = `
  CREATE TABLE series (
    id TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    payload TEXT NOT NULL CHECK (json_valid(payload)),
    version INTEGER GENERATED ALWAYS AS (json_extract(payload, '$.row_version')) VIRTUAL NOT NULL,
    CHECK (version >= 1 AND json_type(payload, '$.row_version') = 'integer'),
    CHECK (json_extract(payload, '$.id') IS id),
    CHECK (json_extract(payload, '$.profile_id') IS profile_id)
  ) STRICT;
  CREATE INDEX tasks_visible_series
    ON tasks(profile_id, json_extract(payload, '$.occurrence.series_id'))
    WHERE json_extract(payload, '$.deleted_at') IS NULL
      AND json_extract(payload, '$.occurrence.series_id') IS NOT NULL;
  ${["INSERT", "UPDATE", "DELETE"]
    .map(
      (action) => `
    CREATE TRIGGER series_domain_${action.toLowerCase()} BEFORE ${action} ON series
    WHEN domain_write_allowed() != 1
    BEGIN SELECT RAISE(ABORT, 'domain writes only'); END;
  `,
    )
    .join("")}
`;

const decodeRow = Schema.decodeUnknownSync(
  Schema.Struct({
    profile: ProfileId,
    event: Schema.fromJsonString(Schema.Union([Event, TaskHistoryRedacted])),
  }),
  { onExcessProperty: "error" },
);

export function migrateSeries(writer: Database) {
  writer.exec(schema);
  const events = writer.prepare(`
    SELECT profile, event
    FROM op_log
    WHERE outcome = 'committed'
      AND (json_type(event, '$.series') = 'object'
        OR json_array_length(event, '$.series') > 0
        OR json_type(event, '$.series_before') = 'object'
        OR json_type(event, '$.series_after') = 'object'
        OR json_array_length(event, '$.replay.series') > 0)
    ORDER BY seq
  `);
  const put = writer.prepare(`
    INSERT INTO series(id, profile_id, payload) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET payload = excluded.payload
    WHERE series.profile_id = excluded.profile_id
  `);
  const remove = writer.prepare(
    "DELETE FROM series WHERE id = ? AND profile_id = ?",
  );
  try {
    for (const row of events.iterate()) {
      const { event, profile } = decodeRow(row);
      if (
        event.kind !== "TaskCreated" &&
        event.kind !== "TaskEdited" &&
        event.kind !== "TaskReverted" &&
        event.kind !== "TaskHistoryRedacted"
      )
        throw new Error("Unexpected committed Series fact");
      for (const { before, after } of seriesChanges(event)) {
        if (
          (before && before.profile_id !== profile) ||
          (after && after.profile_id !== profile) ||
          (before && after && before.id !== after.id)
        )
          throw new Error("Invalid scope in committed Series fact");
        if (after) {
          if (put.run(after.id, profile, JSON.stringify(after)).changes !== 1)
            throw new Error("Committed Series id belongs to another Profile");
        } else if (before) {
          remove.run(before.id, profile);
        }
      }
    }
  } finally {
    events.finalize();
    put.finalize();
    remove.finalize();
  }
}
