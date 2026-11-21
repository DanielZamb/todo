import type { Database } from "bun:sqlite";
import {
  decodeAdmission,
  decodeRun,
  decodeStoredEvent,
  recordingLimits,
} from "./metadata.ts";
import type { ReadReply, RecordedRun, RunList } from "./protocol.ts";
import { retainedLoss } from "./retain.ts";

type RunRow = { definition: string; admission: string; expired: 0 | 1 };
const visible = `(updated>=?1 OR EXISTS(SELECT 1 FROM events WHERE run=runs.id AND received>=?1))`;
const columns = `definition,admission,EXISTS(SELECT 1 FROM events WHERE run=runs.id AND received<?1) expired`;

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
      `SELECT ${columns} FROM runs WHERE ${visible} ORDER BY updated,id LIMIT 101 OFFSET ?2`,
    )
    .all(cutoff, offset);
  return {
    kind: "runs",
    runs: data.slice(0, 100).map(readRun),
    next: data.length > 100 ? offset + 100 : null,
    loss: retainedLoss(db),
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
    return { row, events };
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
    events,
    next: captured.events.length > events.length ? last : null,
  };
}
