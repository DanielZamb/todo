import type { Database } from "bun:sqlite";
import type { DiagnosticEvent } from "../diagnostic-event.ts";
import type { DiagnosticLoss } from "../diagnostics.ts";
import {
  type RecordingStatus,
  recordingRunListLimit,
} from "../recording-schemas.ts";
import {
  analyzeRecording,
  capRecordingSummary,
  recordingComparisonRefusal,
} from "../recording-summary.ts";
import {
  type ServerRunSummary,
  summarizeServerSpans,
} from "../server-summary.ts";
import {
  decodeAdmission,
  decodeRun,
  decodeStoredEvent,
  recordingLimits,
} from "./metadata.ts";
import type {
  CompareReply,
  ReadReply,
  RecordedRun,
  RunList,
  ShowPage,
  ShowReply,
} from "./protocol.ts";
import { expiredEvents, recordingStatus } from "./retain.ts";

type RunRow = { definition: string; admission: string; expired: 0 | 1 };
type RunCounts = { events: number; bytes: number };
const visible = `(updated>=?1 OR EXISTS(SELECT 1 FROM events WHERE run=runs.id AND received>=?1))`;
const columns = `definition,admission,EXISTS(SELECT 1 FROM ${expiredEvents} AND run=runs.id) expired`;

function readRun(row: RunRow): RecordedRun {
  const admission = decodeAdmission(JSON.parse(row.admission));
  return {
    ...decodeRun(JSON.parse(row.definition)),
    admission: row.expired ? { ...admission, incomplete: true } : admission,
  };
}

export function runs(db: Database, cutoff: number, offset: number): RunList {
  const data = db
    .query<RunRow, [number, number]>(
      `SELECT ${columns} FROM runs WHERE ${visible} ORDER BY updated,id LIMIT ${recordingRunListLimit + 1} OFFSET ?2`,
    )
    .all(cutoff, offset);
  const page = data.slice(0, recordingRunListLimit);
  const items = page.map((row) => {
    const run = readRun(row);
    const counts = db
      .query<RunCounts, [string, number]>(
        "SELECT count(*) events,coalesce(sum(length(CAST(content AS BLOB))),0) bytes FROM events WHERE run=?1 AND received>=?2",
      )
      .get(run.run_id, cutoff) ?? { events: 0, bytes: 0 };
    const batches =
      db
        .query<{ n: number }, [string]>(
          "SELECT count(*) n FROM batches WHERE run=?1",
        )
        .get(run.run_id)?.n ?? 0;
    return {
      run,
      events: counts.events,
      bytes: counts.bytes,
      batches,
    };
  });
  const status = recordingStatus(db);
  return {
    kind: "runs",
    runs: items.map(({ run }) => run),
    items,
    next:
      data.length > recordingRunListLimit
        ? offset + recordingRunListLimit
        : null,
    loss: status.loss,
    status,
  };
}

export function readPage(
  db: Database,
  cutoff: number,
  id: string,
  after: number,
): ReadReply {
  const captured = db.transaction(() => {
    const row = db
      .query<RunRow, [number, string]>(
        `SELECT ${columns} FROM runs WHERE id=?2 AND ${visible}`,
      )
      .get(cutoff, id);
    if (!row) return { kind: "missing" } as const;
    if (
      after &&
      !db
        .query("SELECT 1 FROM events WHERE run=? AND ordinal=? AND received>=?")
        .get(id, after, cutoff)
    )
      return { kind: "expired_cursor" } as const;
    const events = db
      .query<
        { ordinal: number; content: string; batch: string },
        [string, number, number]
      >(
        "SELECT ordinal,content,batch FROM events WHERE run=? AND received>=? AND ordinal>? ORDER BY ordinal LIMIT 129",
      )
      .all(id, cutoff, after);
    // Q2 determinism refinement: derive empty-event batch_id from persisted batch
    // identity (or run_id fallback) rather than generating an ephemeral UUID.
    const batchId =
      events[0]?.batch ??
      db
        .query<{ id: string }, [string]>(
          "SELECT id FROM batches WHERE run=?1 ORDER BY received, id LIMIT 1",
        )
        .get(id)?.id ??
      id;
    return { row, events, batchId, status: recordingStatus(db) };
  })();
  if ("kind" in captured) return { kind: captured.kind };
  const run = readRun(captured.row);
  const events = [];
  let last = after;
  let bytes = Buffer.byteLength(JSON.stringify(run)) + 128;
  for (const row of captured.events) {
    bytes += Buffer.byteLength(row.content) + 1;
    if (
      bytes > recordingLimits.batchBytes ||
      row.batch !== captured.events[0]?.batch ||
      events.length === recordingLimits.batchEvents
    )
      break;
    events.push(decodeStoredEvent(JSON.parse(row.content)));
    last = row.ordinal;
  }
  return {
    kind: "page",
    run,
    batch_id: captured.batchId as RecordedRun["run_id"],
    events,
    next: captured.events.length > events.length ? last : null,
    status: captured.status,
  };
}

export interface ReadHooks {
  readonly onChunk?: () => void;
  readonly dataVersion?: () => number | undefined;
}

const pragmaDataVersion = (db: Database) =>
  db.query<{ data_version: number }, []>("PRAGMA data_version").get()
    ?.data_version;

function loadVisibleRun(db: Database, cutoff: number, id: string) {
  const row = db
    .query<RunRow, [number, string]>(
      `SELECT ${columns} FROM runs WHERE id=?2 AND ${visible}`,
    )
    .get(cutoff, id);
  return row ? readRun(row) : undefined;
}

type LoadedRunSnapshot =
  | { readonly kind: "missing" }
  | { readonly kind: "recording_changed" }
  | {
      readonly kind: "loaded";
      readonly run: RecordedRun;
      readonly recovered: boolean;
      readonly events: DiagnosticEvent[];
      readonly status: RecordingStatus;
    };

function readRunSnapshot(
  db: Database,
  cutoff: number,
  id: string,
  recoveredThrough: number,
  hooks?: ReadHooks,
): LoadedRunSnapshot {
  const versionOf = () => hooks?.dataVersion?.() ?? pragmaDataVersion(db);
  const beforeVersion = versionOf();
  const initial = db.transaction(() => {
    const run = loadVisibleRun(db, cutoff, id);
    if (!run) return undefined;
    const recovered =
      recoveredThrough > 0 &&
      Boolean(
        db
          .query(
            "SELECT 1 FROM events WHERE run=?1 AND received>=?2 AND ordinal<=?3 LIMIT 1",
          )
          .get(id, cutoff, recoveredThrough),
      );
    return { run, recovered };
  })();
  if (!initial) return { kind: "missing" };

  const events: DiagnosticEvent[] = [];
  let after = 0;
  for (;;) {
    const rows = db.transaction(() =>
      db
        .query<{ ordinal: number; content: string }, [string, number, number]>(
          "SELECT ordinal,content FROM events WHERE run=?1 AND received>=?2 AND ordinal>?3 ORDER BY ordinal LIMIT 128",
        )
        .all(id, cutoff, after),
    )();
    for (const row of rows) {
      events.push(decodeStoredEvent(JSON.parse(row.content)));
      after = row.ordinal;
    }
    hooks?.onChunk?.();
    if (rows.length < 128) break;
  }

  const status = db.transaction(() => recordingStatus(db))();
  if (versionOf() !== beforeVersion) return { kind: "recording_changed" };
  return {
    kind: "loaded",
    run: initial.run,
    recovered: initial.recovered,
    events,
    status,
  };
}

/**
 * Summarizes one visible run inside chunked snapshots guarded by
 * `PRAGMA data_version`, preserving `recoveredThrough` and legacy terminal markers.
 */
export function showRun(
  db: Database,
  cutoff: number,
  id: string,
  recoveredThrough: number,
  hooks?: ReadHooks,
): ShowReply {
  const snap = readRunSnapshot(db, cutoff, id, recoveredThrough, hooks);
  if (snap.kind !== "loaded") return snap;

  const analysis = analyzeRecording(
    snap.events,
    snap.recovered,
    new Map([[snap.run.run_id, snap.run.admission]]),
  );
  const { summary, omitted_groups } = capRecordingSummary(analysis.summary);
  return {
    kind: "show",
    run: snap.run,
    summary,
    omitted_groups,
    clock_discontinuities: analysis.clock_discontinuities,
    sequence_gaps: analysis.sequence_gaps,
    recovery_uncertain: analysis.recovery_uncertain,
    unattributed_lost_starts: analysis.unattributed_lost_starts,
    status: snap.status,
  };
}

export type ServerRunSummaryReply =
  | {
      readonly kind: "server_summary";
      readonly run: RecordedRun;
      readonly summary: ServerRunSummary;
      readonly status: RecordingStatus;
    }
  | { readonly kind: "missing" }
  | { readonly kind: "recording_changed" };

/**
 * Summarizes `server` and `scheduler` spans stored in a run (per route, per
 * stage phase, per job, and per SSE delivery) under the same snapshot and
 * `PRAGMA data_version` consistency guarantees as `showRun`.
 */
export function serverRunSummary(
  db: Database,
  cutoff: number,
  id: string,
  recoveredThrough: number,
  extraLoss?: DiagnosticLoss,
  hooks?: ReadHooks,
): ServerRunSummaryReply {
  const snap = readRunSnapshot(db, cutoff, id, recoveredThrough, hooks);
  if (snap.kind !== "loaded") return snap;

  const loss: DiagnosticLoss = extraLoss
    ? {
        ...snap.status.loss,
        dropped_batches:
          snap.status.loss.dropped_batches + extraLoss.dropped_batches,
        dropped_events:
          snap.status.loss.dropped_events + extraLoss.dropped_events,
        expired_events:
          snap.status.loss.expired_events + extraLoss.expired_events,
        capacity_events:
          snap.status.loss.capacity_events + extraLoss.capacity_events,
        storage_failures:
          snap.status.loss.storage_failures + extraLoss.storage_failures,
        duplicate_batches:
          snap.status.loss.duplicate_batches + extraLoss.duplicate_batches,
      }
    : snap.status.loss;
  const status: RecordingStatus = { ...snap.status, loss };

  return {
    kind: "server_summary",
    run: snap.run,
    summary: summarizeServerSpans(snap.events, {
      app: snap.run.app,
      recovered: snap.recovered,
      admission: snap.run.admission,
      loss,
    }),
    status,
  };
}

const hasPostScanIncompleteness = (page: ShowPage) =>
  page.sequence_gaps > 0 ||
  page.clock_discontinuities > 0 ||
  page.recovery_uncertain ||
  page.unattributed_lost_starts > 0;

/**
 * Compares two visible runs, checking `recordingComparisonRefusal` on run
 * definitions first so invalid pairs fast-fail before scanning `events`, then
 * verifying post-scan continuity (`Q2b`) after preserving `recording_changed`.
 */
export function compareRuns(
  db: Database,
  cutoff: number,
  beforeId: string,
  afterId: string,
  recoveredThrough: number,
  hooks?: ReadHooks,
): CompareReply {
  const versionOf = () => hooks?.dataVersion?.() ?? pragmaDataVersion(db);
  const beforeVersion = versionOf();
  const runsMeta = db.transaction(() => ({
    before: loadVisibleRun(db, cutoff, beforeId),
    after: loadVisibleRun(db, cutoff, afterId),
  }))();
  if (!runsMeta.before || !runsMeta.after) return { kind: "missing" };

  const refusal = recordingComparisonRefusal(runsMeta.before, runsMeta.after);
  if (refusal) {
    if (versionOf() !== beforeVersion) return { kind: "recording_changed" };
    return { kind: "incomparable", reason: refusal };
  }

  const beforeShow: ShowReply = showRun(
    db,
    cutoff,
    beforeId,
    recoveredThrough,
    hooks,
  );
  if (beforeShow.kind !== "show") return beforeShow;
  const afterShow: ShowReply = showRun(
    db,
    cutoff,
    afterId,
    recoveredThrough,
    hooks,
  );
  if (afterShow.kind !== "show") return afterShow;
  if (versionOf() !== beforeVersion) return { kind: "recording_changed" };

  if (
    hasPostScanIncompleteness(beforeShow as ShowPage) ||
    hasPostScanIncompleteness(afterShow as ShowPage)
  ) {
    return { kind: "incomparable", reason: "incomplete_run" };
  }

  return {
    kind: "compare",
    before: beforeShow as ShowPage,
    after: afterShow as ShowPage,
    comparable: true,
  };
}
