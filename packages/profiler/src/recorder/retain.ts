import type { Database } from "bun:sqlite";
import type { RecordingStatus } from "../recording-schemas.ts";
import type { RecordingLimits } from "./metadata.ts";
import type { RecordingLoss } from "./protocol.ts";
import { retainedUsage } from "./usage.ts";

type Counter = Exclude<keyof RecordingLoss, "admission_bytes">;
type Evictable = { ordinal: number; charge: number };
export class CapacityError extends Error {}

export function count(db: Database, name: Counter, n: number) {
  if (!n) return;
  db.query(
    "INSERT INTO counters VALUES (?,?) ON CONFLICT(name) DO UPDATE SET value=min(value+excluded.value,9007199254740991)",
  ).run(name, n);
}

export function retainedLoss(db: Database): RecordingLoss {
  const loss = {
    dropped_batches: 0,
    dropped_events: 0,
    expired_events: 0,
    capacity_events: 0,
    storage_failures: 0,
    duplicate_batches: 0,
    admission_bytes: runCount(db) * 4096,
  };
  for (const row of db
    .query<{ name: Counter; value: number }, []>("SELECT * FROM counters")
    .all()) {
    if (Object.hasOwn(loss, row.name)) loss[row.name] = row.value;
  }
  return loss;
}

export function recordingStatus(
  db: Database,
  queuedBytes = 0,
): RecordingStatus {
  const loss = retainedLoss(db);
  const { charge, batches } = retainedUsage(db);
  return {
    bytes: charge,
    queued_bytes: queuedBytes,
    batches,
    loss,
    admission_bytes: loss.admission_bytes,
  };
}

export const runCount = (db: Database) => retainedUsage(db).runs;

function usage(db: Database, app?: string) {
  const { runs, batches, charge } = retainedUsage(db, app);
  return runs * 4096 + batches * 512 + charge;
}

function bounded(rows: Evictable[]) {
  let charge = 0;
  return rows.filter((row) => {
    charge += row.charge;
    return charge <= 1024 * 1024;
  });
}

function remove(
  db: Database,
  rows: Evictable[],
  kind: "expired_events" | "capacity_events",
) {
  if (!rows.length) return;
  const ids = JSON.stringify(rows.map(({ ordinal }) => ordinal));
  db.query(`UPDATE runs SET admission=json_set(admission,'$.incomplete',json('true'))
    WHERE id IN (SELECT run FROM events WHERE ordinal IN (SELECT value FROM json_each(?)))`).run(
    ids,
  );
  // Only a batch that held one of these events can be left with none.
  const touched = JSON.stringify(
    db
      .query<{ run: string; batch: string }, [string]>(
        "SELECT DISTINCT run,batch FROM events WHERE ordinal IN (SELECT value FROM json_each(?))",
      )
      .all(ids)
      .map(({ run, batch }) => [run, batch]),
  );
  const removed = db
    .query(
      "DELETE FROM events WHERE ordinal IN (SELECT value FROM json_each(?))",
    )
    .run(ids).changes;
  const batches = db
    .query(`DELETE FROM batches WHERE (run,id) IN
      (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))
    AND NOT EXISTS
    (SELECT 1 FROM events WHERE events.run=batches.run AND events.batch=batches.id)`)
    .run(touched).changes;
  count(db, "dropped_events", removed);
  count(db, kind, removed);
  count(db, "dropped_batches", batches);
}

/**
 * The events received before `?1`. There are seldom any, so they are found by
 * age. Left to choose, SQLite looks through every event of the run instead, and
 * did so twice for each write.
 */
export const expiredEvents = "events INDEXED BY event_age WHERE received<?1";

export function expire(db: Database, cutoff: number) {
  const rows = bounded(
    db
      .query<Evictable, [number]>(
        `SELECT ordinal,charge FROM ${expiredEvents} ORDER BY received,ordinal LIMIT 128`,
      )
      .all(cutoff),
  );
  remove(db, rows, "expired_events");
  const runs = db
    .query(`DELETE FROM runs WHERE id IN(SELECT id FROM runs WHERE updated<?
    AND NOT EXISTS(SELECT 1 FROM events WHERE run=runs.id) LIMIT 128)`)
    .run(cutoff).changes;
  return rows.length + runs;
}

export function expireInput(
  db: Database,
  cutoff: number,
  run: string,
  batch: string,
  identities: string,
) {
  const rows = db
    .query<Evictable, [number, string, string, string]>(
      `SELECT ordinal,charge FROM ${expiredEvents} AND run=?2 AND (batch=?3 OR EXISTS
      (SELECT 1 FROM json_each(?4) WHERE json_extract(value,'$[0]')=events.role
        AND json_extract(value,'$[1]')=events.sequence)) LIMIT 256`,
    )
    .all(cutoff, run, batch, identities);
  remove(db, rows, "expired_events");
}

export function enforceQuotas(
  db: Database,
  limits: RecordingLimits,
  app: string,
  run: string,
  batch: string,
) {
  const ceiling = (max: number) =>
    max - Math.min(1_048_576, Math.floor(max / 8));
  let work = 0;
  for (;;) {
    const appFull = usage(db, app) > ceiling(limits.appBytes);
    if (
      !appFull &&
      usage(db) <= ceiling(limits.totalBytes) &&
      retainedUsage(db).batches <= limits.batches
    )
      return;
    const rows = bounded(
      db
        .query<Evictable, [string | null, string, string]>(
          `SELECT ordinal,charge FROM events WHERE (run,batch)=(
       SELECT x.run,x.batch FROM events x JOIN runs r ON x.run=r.id
       WHERE (?1 IS NULL OR r.app=?1) AND NOT(x.run=?2 AND x.batch=?3)
       ORDER BY x.received,x.ordinal LIMIT 1) ORDER BY ordinal LIMIT 128`,
        )
        .all(appFull ? app : null, run, batch),
    );
    work += rows.length;
    if (!rows.length || work > 512) throw new CapacityError();
    remove(db, rows, "capacity_events");
  }
}
