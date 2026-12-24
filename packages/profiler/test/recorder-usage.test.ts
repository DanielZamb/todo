import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { append } from "../src/recorder/append.ts";
import { createServerEventBuilder } from "../src/recorder/index.ts";
import { prepareBatch, recordingLimits } from "../src/recorder/metadata.ts";
import {
  expire,
  expiredEvents,
  recordingStatus,
} from "../src/recorder/retain.ts";
import { catalog, ddl } from "../src/recorder/schema.ts";
import { retainedUsage } from "../src/recorder/usage.ts";

const engine = {
  version: "3.54.1",
  sourceId: `2026-10-16 14:45:20 ${"e".repeat(64)}`,
};
const start = 1_000_000_000_000;
const limits = { ...recordingLimits, appBytes: 512 * 1024, batches: 40 };

let scratch: ReturnType<typeof createScratchDirectory>;
let path: string;
let db: Database;
beforeEach(() => {
  scratch = createScratchDirectory("todo-usage-test-");
  path = join(scratch.path, "recordings.db");
  db = new Database(path);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
  db.exec(ddl);
});
afterEach(() => {
  db.close();
  scratch.remove();
});

function serverRun() {
  const run = {
    run_id: randomUUID(),
    app: "server" as const,
    build_id: "a".repeat(64),
    contract_id: "b".repeat(64),
  };
  const builder = createServerEventBuilder(run, engine);
  return () => {
    const text = builder.spanBatch({
      stage: "handler",
      start_ms: 1,
      duration_ms: 2,
      outcome: "completed",
      metadata: { operation: "tasks.list" },
    });
    const batch = text && prepareBatch(text, engine, recordingLimits, true);
    if (!batch) throw new Error("Expected a batch");
    return batch;
  };
}

/** What the tables themselves add up to. */
const counted = () =>
  db
    .query(`SELECT (SELECT count(*) FROM runs) runs, (SELECT count(*) FROM batches) batches,
      (SELECT coalesce(sum(charge),0) FROM events) charge`)
    .get();

it("keeps the sums equal to the tables through writes, evictions, expiry and a removed run", () => {
  const next = serverRun();
  for (let i = 0; i < 120; i++) {
    append(db, limits, next(), start + i);
    expect(retainedUsage(db)).toEqual(counted());
  }
  const { batches, bytes, loss } = recordingStatus(db);
  expect(batches).toBeLessThanOrEqual(limits.batches);
  expect(bytes).toBeLessThanOrEqual(limits.appBytes);
  expect(loss.capacity_events).toBeGreaterThan(0);

  const other = serverRun();
  append(db, limits, other(), start + 500);
  while (expire(db, start + 400) > 0)
    expect(retainedUsage(db)).toEqual(counted());
  expect(retainedUsage(db)).toMatchObject({ runs: 1, batches: 1 });

  db.exec("DELETE FROM runs");
  expect(retainedUsage(db)).toEqual({ runs: 0, batches: 0, charge: 0 });
  expect(retainedUsage(db)).toEqual(counted());
});

it("follows a rollback, a savepoint and a dry run", () => {
  const next = serverRun();
  append(db, limits, next(), start);
  const before = retainedUsage(db);
  append(db, limits, next(), start, true);
  expect(retainedUsage(db)).toEqual(before);
  db.exec("BEGIN IMMEDIATE");
  append(db, limits, next(), start);
  expect(retainedUsage(db).batches).toBe(before.batches + 1);
  db.exec("ROLLBACK");
  expect(retainedUsage(db)).toEqual(before);
  expect(retainedUsage(db)).toEqual(counted());
});

it("counts again after another connection wrote, and leaves the file's schema as it was", () => {
  const schema = catalog(db);
  append(db, limits, serverRun()(), start);
  expect(retainedUsage(db).runs).toBe(1);
  const other = new Database(path);
  try {
    append(other, limits, serverRun()(), start);
    expect(retainedUsage(other)).toEqual(counted());
  } finally {
    other.close();
  }
  expect(retainedUsage(db).runs).toBe(2);
  expect(retainedUsage(db)).toEqual(counted());
  expect(retainedUsage(db, "server").runs).toBe(2);
  expect(retainedUsage(db, "cli")).toEqual({ runs: 0, batches: 0, charge: 0 });
  expect(catalog(db)).toBe(schema);
});

it("finds expired events by age and not among all the events of a run", () => {
  const plan = db
    .query<{ detail: string }, [number, string]>(
      `EXPLAIN QUERY PLAN SELECT 1 FROM ${expiredEvents} AND run=?2 LIMIT 1`,
    )
    .all(start, "run");
  expect(plan.map(({ detail }) => detail)).toEqual([
    "SEARCH events USING INDEX event_age (received<?)",
  ]);
});
