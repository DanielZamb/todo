import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { Schema } from "effect";
import type { RecordingStatus } from "../recording-schemas.ts";
import { DiagnosticCount, EngineMetadata } from "../vocabulary.ts";
import { append } from "./append.ts";
import { recordingLimits, strict } from "./metadata.ts";
import { openPrivateStore, RecorderOpenError } from "./private-files.ts";
import {
  type RecorderRequest,
  type WorkerReply,
  workerKind,
} from "./protocol.ts";
import { compareRuns, readPage, runs, showRun } from "./read.ts";
import { CapacityError, count, expire } from "./retain.ts";
import { recentSpans, windowSummary } from "./summary.ts";

const limit = DiagnosticCount.check(Schema.isGreaterThan(0));
const Boot = Schema.Struct({
  kind: Schema.Literal(workerKind),
  taskDatabase: Schema.String,
  engine: EngineMetadata,
  limits: Schema.Struct({
    batchBytes: limit,
    batchEvents: limit,
    queueBytes: limit,
    pendingBatches: limit,
    knownRuns: limit,
    appBytes: limit,
    totalBytes: limit,
    retentionMs: limit,
    batches: limit,
  }),
});

const minute = 60_000;
class PhysicalCapacityError extends CapacityError {}

export function runRecorderWorker(): boolean {
  if (isMainThread || !parentPort || workerData?.kind !== workerKind)
    return false;
  const port = parentPort;
  const reply = (message: WorkerReply) => port.postMessage(message);

  let store: ReturnType<typeof openPrivateStore>;
  let boot: typeof Boot.Type;
  let recoveredThrough = 0;
  try {
    boot = Schema.decodeUnknownSync(Boot, strict)(workerData);
    for (const [key, value] of Object.entries(recordingLimits)) {
      if (
        Object.hasOwn(boot.limits, key) &&
        Reflect.get(boot.limits, key) > value
      )
        throw new Error("Invalid recording limits");
    }
    store = openPrivateStore(
      boot.taskDatabase,
      boot.engine,
      boot.limits.totalBytes,
    );
    recoveredThrough =
      store.db
        .query<{ n: number }, []>(
          "SELECT coalesce(max(ordinal),0) n FROM events",
        )
        .get()?.n ?? 0;
  } catch (error) {
    reply({
      kind: "open_failed",
      reason: error instanceof RecorderOpenError ? error.reason : "open_failed",
    });
    port.close();
    return true;
  }

  const { db } = store;
  const { limits } = boot;
  let droppedBatches = 0;
  let droppedEvents = 0;
  let capacityEvents = 0;
  let failures = 0;
  let stalledReader = false;
  let nextSweep = performance.now() + minute;
  let maintenanceBlockedUntil = 0;
  let timeOffset = 0;

  function addPendingLoss(status: RecordingStatus): RecordingStatus {
    return {
      ...status,
      loss: {
        ...status.loss,
        dropped_batches: status.loss.dropped_batches + droppedBatches,
        dropped_events: status.loss.dropped_events + droppedEvents,
        capacity_events: status.loss.capacity_events + capacityEvents,
        storage_failures: status.loss.storage_failures + failures,
      },
    };
  }

  function mayWrite() {
    if (!stalledReader) return true;
    const checkpoint = db
      .query<{ busy: number }, []>("PRAGMA wal_checkpoint(TRUNCATE)")
      .get();
    stalledReader = checkpoint?.busy !== 0;
    return !stalledReader;
  }

  function transaction<A>(work: () => A, dryRun = false) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      if (!dryRun) {
        count(db, "dropped_batches", droppedBatches);
        count(db, "dropped_events", droppedEvents);
        count(db, "capacity_events", capacityEvents);
        count(db, "storage_failures", failures);
        if (!store.capacity()) throw new PhysicalCapacityError();
        db.exec("COMMIT");
        droppedBatches = droppedEvents = capacityEvents = failures = 0;
      } else {
        if (db.inTransaction) db.exec("ROLLBACK");
      }
      return result;
    } catch (error) {
      if (db.inTransaction) db.exec("ROLLBACK");
      if (!dryRun && error instanceof PhysicalCapacityError) {
        stalledReader = true;
        try {
          mayWrite();
        } catch {
          /* The next write can retry the checkpoint. */
        }
      }
      throw error;
    }
  }

  function maintain(now: number, onDemand = false) {
    const clock = performance.now();
    if (clock < maintenanceBlockedUntil || (!onDemand && clock < nextSweep))
      return;
    try {
      const cutoff = now - limits.retentionMs;
      if (
        onDemand &&
        !db
          .query(`SELECT 1 FROM events WHERE received<?1
        UNION ALL SELECT 1 FROM runs WHERE updated<?1 AND NOT EXISTS
          (SELECT 1 FROM events WHERE run=runs.id) LIMIT 1`)
          .get(cutoff)
      )
        return;
      nextSweep = clock + minute;
      if (!mayWrite()) maintenanceBlockedUntil = clock + minute;
      else if (transaction(() => expire(db, cutoff)) > 0) nextSweep = clock;
    } catch {
      maintenanceBlockedUntil = clock + minute;
    }
  }

  const timer = setInterval(() => maintain(Date.now() + timeOffset), 1000);
  timer.unref();
  port.on("message", ({ id, now, command }: RecorderRequest) => {
    timeOffset = now - Date.now();
    const result = (value: Extract<WorkerReply, { kind: "reply" }>["result"]) =>
      reply({ kind: "reply", id, result: value });
    try {
      if (command.kind === "close") {
        clearInterval(timer);
        try {
          try {
            if (droppedBatches && mayWrite()) transaction(() => {});
          } finally {
            store.close();
          }
          result({ kind: "closed" });
        } finally {
          port.close();
        }
        return;
      }
      const cutoff = now - limits.retentionMs;
      switch (command.kind) {
        case "ingest": {
          const dryRun = Boolean(command.dryRun);
          if (!dryRun && !mayWrite()) throw new CapacityError();
          const receipt = transaction(
            () => append(db, limits, command.batch, now, dryRun),
            dryRun,
          );
          result(
            receipt.kind === "stored" || receipt.kind === "validated"
              ? { ...receipt, status: addPendingLoss(receipt.status) }
              : receipt,
          );
          break;
        }
        case "runs": {
          maintain(now, true);
          const list = db.transaction(() => runs(db, cutoff, command.offset))();
          const status = addPendingLoss(list.status);
          result({ ...list, status, loss: status.loss });
          break;
        }
        case "read": {
          maintain(now, true);
          const page = readPage(db, cutoff, command.run, command.after);
          result(
            page.kind === "page"
              ? { ...page, status: addPendingLoss(page.status) }
              : page,
          );
          break;
        }
        case "show": {
          maintain(now, true);
          const shown = showRun(db, cutoff, command.run, recoveredThrough);
          result(
            shown.kind === "show"
              ? { ...shown, status: addPendingLoss(shown.status) }
              : shown,
          );
          break;
        }
        case "compare": {
          maintain(now, true);
          const compared = compareRuns(
            db,
            cutoff,
            command.before,
            command.after,
            recoveredThrough,
          );
          result(
            compared.kind === "compare"
              ? {
                  ...compared,
                  before: {
                    ...compared.before,
                    status: addPendingLoss(compared.before.status),
                  },
                  after: {
                    ...compared.after,
                    status: addPendingLoss(compared.after.status),
                  },
                }
              : compared,
          );
          break;
        }
        case "summary": {
          maintain(now, true);
          const summary = windowSummary(
            db,
            command.run,
            Math.max(command.since, cutoff),
          );
          summary.loss.dropped_batches += droppedBatches;
          summary.loss.dropped_events += droppedEvents;
          summary.loss.capacity_events += capacityEvents;
          summary.loss.storage_failures += failures;
          result({ kind: "summary", ...summary });
          break;
        }
        case "recent":
          maintain(now, true);
          result({
            kind: "recent",
            ...recentSpans(
              db,
              command.run,
              Math.max(command.since, cutoff),
              command.limit,
            ),
          });
          break;
      }
    } catch (error) {
      const limited = error instanceof CapacityError;
      if (command.kind === "ingest" && !command.dryRun) {
        droppedBatches++;
        droppedEvents += command.batch.events.length;
        if (limited) capacityEvents += command.batch.events.length;
        else failures++;
      }
      result({
        kind: limited
          ? stalledReader
            ? "held_reader"
            : "capacity"
          : "unavailable",
      });
    }
  });
  reply({ kind: "ready" });
  return true;
}
