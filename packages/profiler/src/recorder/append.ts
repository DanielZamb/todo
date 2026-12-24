import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mergeRecordingAdmission } from "../recording-schemas.ts";
import {
  decodeAdmission,
  emptyAdmission,
  type RecordingBatch,
  type RecordingLimits,
} from "./metadata.ts";
import { type Conflict, type Receipt, refusalRecovery } from "./protocol.ts";
import {
  CapacityError,
  count,
  enforceQuotas,
  expire,
  expiredEvents,
  expireInput,
  recordingStatus,
  runCount,
} from "./retain.ts";

const canonical = (input: unknown) =>
  JSON.stringify(input, (_key, value: unknown) =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, Reflect.get(value, key)]),
        )
      : value,
  );
const fingerprint = (text: string) =>
  createHash("sha256").update(text).digest("hex");

function conflict(error: unknown): Conflict | undefined {
  if (!(error instanceof Error)) return;
  switch (error.message) {
    case "run_conflict":
    case "batch_conflict":
    case "sequence_conflict":
      return error.message;
    default:
      if (
        error.message.includes("UNIQUE constraint failed: index 'event_phase'")
      )
        return "action_conflict";
  }
}

const add = (value: number | null, n: number) =>
  value !== null && Number.isSafeInteger(value + n) ? value + n : null;

// The caller owns BEGIN IMMEDIATE and turns this result into a receipt after COMMIT.
// When `dryRun` is true, an enclosing `dry_run` savepoint guarantees zero DB mutations
// even when called directly outside the worker transaction wrapper.
export function append(
  db: Database,
  limits: RecordingLimits,
  batch: RecordingBatch,
  now: number,
  dryRun = false,
): Receipt {
  const { batch_id, run, events } = batch;
  const id = run.run_id;
  let dryRunActive = dryRun;
  if (dryRunActive) db.exec("SAVEPOINT dry_run");
  try {
    const cutoff = now - limits.retentionMs;
    expire(db, cutoff);
    if (events.length > 0) {
      expireInput(
        db,
        cutoff,
        id,
        batch_id,
        JSON.stringify(
          events.map(({ process_role, sequence }) => [process_role, sequence]),
        ),
      );
    }

    const definition = canonical(run);
    const getRun = () =>
      db
        .query<{ app: string; admission: string }, [string]>(
          "SELECT app,admission FROM runs WHERE id=?",
        )
        .get(id);
    const register = () =>
      db
        .query("INSERT INTO runs VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING")
        .run(id, run.app, definition, JSON.stringify(emptyAdmission), now);
    if (!getRun() && runCount(db) >= limits.knownRuns)
      throw new CapacityError();

    db.exec("SAVEPOINT incoming");
    let added = 0;
    try {
      register();
      const existing = getRun();
      if (!existing) throw new Error("Missing recording run");
      const currentAdmission = decodeAdmission(JSON.parse(existing.admission));
      const mergedAdmission = batch.admission
        ? mergeRecordingAdmission(currentAdmission, batch.admission)
        : currentAdmission;
      db.query("UPDATE runs SET admission=?,updated=? WHERE id=?").run(
        JSON.stringify(mergedAdmission),
        now,
        id,
      );

      if (events.length > 0) {
        const batchFingerprint = fingerprint(
          canonical({
            schema_version: batch.schema_version,
            batch_id,
            run,
            events,
          }),
        );
        db.query(
          "INSERT INTO batches VALUES(?,?,?,?) ON CONFLICT(run,id) DO NOTHING",
        ).run(id, batch_id, batchFingerprint, now);
        const insert =
          db.query(`INSERT INTO events(run,batch,role,sequence,content,fingerprint,received,charge)
          VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(run,role,sequence) DO NOTHING`);
        for (const event of events) {
          const text = canonical(event);
          const charge =
            Math.ceil((2 * Buffer.byteLength(text) + 4096) / 1024) * 1024;
          added += insert.run(
            id,
            batch_id,
            event.process_role,
            event.sequence,
            text,
            fingerprint(text),
            now,
            charge,
          ).changes;
        }
      }
      const duplicate = events.length > 0 && added === 0;
      if (duplicate) {
        db.query(`DELETE FROM batches WHERE run=?1 AND id=?2 AND NOT EXISTS
          (SELECT 1 FROM events WHERE run=?1 AND batch=?2)`).run(id, batch_id);
        count(db, "duplicate_batches", 1);
      }
      enforceQuotas(db, limits, run.app, id, events.length > 0 ? batch_id : "");
      db.exec("RELEASE incoming");
      const hasExpired = Boolean(
        db
          .query(`SELECT 1 FROM ${expiredEvents} AND run=?2 LIMIT 1`)
          .get(cutoff, id),
      );
      const effectiveAdmission = hasExpired
        ? { ...mergedAdmission, incomplete: true }
        : mergedAdmission;
      if (dryRunActive) {
        db.exec("ROLLBACK TO dry_run; RELEASE dry_run");
        dryRunActive = false;
      }
      return {
        kind: dryRun ? "validated" : "stored",
        duplicate,
        events: events.length,
        admission: effectiveAdmission,
        status: recordingStatus(db),
      };
    } catch (error) {
      db.exec("ROLLBACK TO incoming; RELEASE incoming");
      const reason = conflict(error);
      if (!reason) throw error;
      if (dryRun) return { kind: reason, recovery: refusalRecovery };
      if (!getRun()) register();
      const row = getRun();
      if (!row) throw new Error("Missing recording run");
      const admission = decodeAdmission(JSON.parse(row.admission));
      db.query("UPDATE runs SET admission=?,updated=? WHERE id=?").run(
        JSON.stringify({
          ...admission,
          refused_batches: add(admission.refused_batches, 1),
          unadmitted_events: add(admission.unadmitted_events, events.length),
          incomplete: true,
        }),
        now,
        id,
      );
      count(db, "dropped_batches", 1);
      count(db, "dropped_events", events.length);
      enforceQuotas(db, limits, row.app, id, "");
      return { kind: reason, recovery: refusalRecovery };
    }
  } finally {
    if (dryRunActive) db.exec("ROLLBACK TO dry_run; RELEASE dry_run");
  }
}
