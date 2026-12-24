import { expect, it } from "@effect/vitest";
import { scheduledWork } from "../src/scheduled/scheduled-work.ts";
import type { Store } from "../src/sqlite/store.ts";
import type { ReadLease } from "../src/sqlite/transactions.ts";
import { diagnosticDatabase } from "./diagnostic-database.ts";

const start = Date.parse("2026-11-21T12:00:00.000Z");

/** The reads of a Store over the free test database, counting those of the Tasks. */
function observedStore() {
  const database = diagnosticDatabase();
  database.profile("work");
  const marker = { generation: 1, seq: 0 };
  let taskReads = 0;
  const lease: ReadLease = {
    ...database.lease,
    all(sql, ...bindings) {
      if (/FROM tasks/u.test(sql)) taskReads++;
      return database.lease.all(sql, ...bindings);
    },
  };
  const store = {
    readCut: (read: (reader: ReadLease) => unknown) => ({
      value: read(lease),
      marker: { ...marker },
    }),
  } as unknown as Store;
  return {
    store,
    marker,
    addDue(id: string, utc: string) {
      database.task(id, "work", {
        due_at: { kind: "instant", utc, time_zone: "UTC" },
      });
      marker.seq++;
    },
    reads() {
      const count = taskReads;
      taskReads = 0;
      return count;
    },
  };
}

it("reads no Task again until the log has a new row, the store is restored or work is due", () => {
  const { store, marker, addDue, reads } = observedStore();
  let time = start;
  const job = scheduledWork(store, () => time);
  addDue("ahead", "2026-11-21T13:00:00.000Z");
  const pass = () => {
    expect(job.run()).toEqual({ woken: 0, reminders: 0 });
    return job.next();
  };

  expect(pass()).toBe(Date.parse("2026-11-21T13:00:00.000Z"));
  expect(reads()).toBeGreaterThan(0);
  for (let second = 1; second <= 60; second++) {
    time = start + second * 1000;
    pass();
  }
  expect(reads()).toBe(0);

  addDue("sooner", "2026-11-21T12:30:00.000Z");
  expect(pass()).toBe(Date.parse("2026-11-21T12:30:00.000Z"));
  expect(reads()).toBeGreaterThan(0);
  pass();
  expect(reads()).toBe(0);

  marker.generation++;
  pass();
  expect(reads()).toBeGreaterThan(0);
  pass();
  expect(reads()).toBe(0);
});

it("reads the Tasks at the due millisecond, and again after a pass that failed", () => {
  const { store, addDue, reads } = observedStore();
  let time = start;
  const job = scheduledWork(store, () => time);
  addDue("due", "2026-11-21T12:30:00.000Z");
  job.run();
  job.next();
  time = Date.parse("2026-11-21T12:29:59.999Z");
  reads();
  job.run();
  expect(reads()).toBe(0);
  // The test database takes no write, so the reminder that is due now fails.
  time++;
  expect(() => job.run()).toThrow();
  expect(reads()).toBeGreaterThan(0);
  expect(() => job.run()).toThrow();
  expect(reads()).toBeGreaterThan(0);
});

it("waits for nothing when no Task is scheduled", () => {
  const { store, reads } = observedStore();
  const job = scheduledWork(store, () => start);
  job.run();
  expect(job.next()).toBeNull();
  reads();
  job.run();
  expect(job.next()).toBeNull();
  expect(reads()).toBe(0);
});
