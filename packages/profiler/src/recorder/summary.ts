import type { Database } from "bun:sqlite";
import {
  type RecentSpans,
  type SpanTally,
  slowSpanLimit,
  slowSpanMs,
  type WindowSummary,
} from "../diagnostic-summary.ts";
import { diagnosticBuckets } from "../diagnostics.ts";
import { retainedLoss } from "./retain.ts";

// Every query reads the finished Spans of one run that were received at or after
// `since`. The window is cut by `event_age(received, ordinal)` and the run by
// `event_run(run, ordinal)`, so the cost follows the window, not the database.
const finished = `run=?1 AND received>=?2 AND json_extract(content,'$.name')='span.finished'`;
const duration = `json_extract(content,'$.duration_ms')`;
const outcome = `json_extract(content,'$.outcome')`;
const important = `(${duration}>=${slowSpanMs} OR ${outcome}<>'completed')`;
// The index of the histogram bucket a duration falls in, from the same upper
// bounds the profiler object prints.
const bucket = `CASE ${diagnosticBuckets
  .map((bound, index) => `WHEN ${duration}<=${bound} THEN ${index}`)
  .join(" ")} ELSE ${diagnosticBuckets.length} END`;

/** The most distinct (stage, category, outcome, bucket) rows one summary can hold. */
const tallyLimit = 4096;

type TallyRow = {
  stage: string;
  category: string | null;
  outcome: string;
  bucket: number;
  count: number;
};
type SlowRow = {
  stage: string;
  duration_ms: number;
  outcome: string;
  request_id: string | null;
};
type RecentRow = SlowRow & {
  operation: unknown;
  trace_id: string | null;
  action_id: string | null;
};

/**
 * One run's finished Spans in a window, counted in SQL: a row per stage,
 * category, outcome and histogram bucket, the newest slow Spans and how many
 * there are, and the recorder's loss counters. One read transaction, so the
 * parts agree.
 */
export function windowSummary(
  db: Database,
  run: string,
  since: number,
): WindowSummary {
  return db.transaction(() => {
    const tallies = db
      .query<TallyRow, [string, number]>(
        `SELECT json_extract(content,'$.stage') AS stage,
                json_extract(content,'$.category.inventory_id') AS category,
                ${outcome} AS outcome, ${bucket} AS bucket, count(*) AS count
           FROM events WHERE ${finished}
          GROUP BY stage, category, outcome, bucket
          ORDER BY stage, category, outcome, bucket LIMIT ${tallyLimit}`,
      )
      .all(run, since)
      .map(
        (row): SpanTally => ({
          stage: row.stage,
          category: row.category ?? "unknown",
          outcome: row.outcome,
          bucket: row.bucket,
          count: row.count,
        }),
      );
    const slowTotal =
      db
        .query<{ count: number }, [string, number]>(
          `SELECT count(*) AS count FROM events WHERE ${finished} AND ${important}`,
        )
        .get(run, since)?.count ?? 0;
    const slow = db
      .query<SlowRow, [string, number]>(
        `SELECT json_extract(content,'$.stage') AS stage, ${duration} AS duration_ms,
                ${outcome} AS outcome, json_extract(content,'$.request_id') AS request_id
           FROM events WHERE ${finished} AND ${important}
          ORDER BY ordinal DESC LIMIT ${slowSpanLimit}`,
      )
      .all(run, since)
      .reverse()
      .map((row) => ({
        stage: row.stage,
        duration_ms: row.duration_ms,
        outcome: row.outcome,
        ...(row.request_id ? { request_id: row.request_id } : {}),
      }));
    return { tallies, slow, slowTotal, loss: retainedLoss(db) };
  })();
}

/**
 * The finished Spans of one run in a window that matter most: up to `limit` of
 * them, the slow or not completed ones first and then the newest, listed
 * newest first, with how many the window holds.
 */
export function recentSpans(
  db: Database,
  run: string,
  since: number,
  limit: number,
): RecentSpans {
  return db.transaction(() => {
    const total =
      db
        .query<{ count: number }, [string, number]>(
          `SELECT count(*) AS count FROM events WHERE ${finished}`,
        )
        .get(run, since)?.count ?? 0;
    const spans = db
      .query<RecentRow, [string, number, number]>(
        `SELECT stage, duration_ms, outcome, operation, trace_id, request_id, action_id FROM (
           SELECT ordinal, json_extract(content,'$.stage') AS stage, ${duration} AS duration_ms,
                  ${outcome} AS outcome, json_extract(content,'$.metadata.operation') AS operation,
                  json_extract(content,'$.trace_id') AS trace_id,
                  json_extract(content,'$.request_id') AS request_id,
                  json_extract(content,'$.action_id') AS action_id
             FROM events WHERE ${finished}
            ORDER BY ${important} DESC, ordinal DESC LIMIT ?3)
          ORDER BY ordinal DESC`,
      )
      .all(run, since, limit)
      .map((row) => ({
        stage: row.stage,
        duration_ms: row.duration_ms,
        outcome: row.outcome,
        ...(typeof row.operation === "string"
          ? { operation: row.operation }
          : {}),
        ...(row.trace_id ? { trace_id: row.trace_id } : {}),
        ...(row.request_id ? { request_id: row.request_id } : {}),
        ...(row.action_id ? { action_id: row.action_id } : {}),
      }));
    return { total, spans };
  })();
}
