import { describe, expect, it } from "@effect/vitest";
import type { readTraceJoins, SpanSample } from "@todo/profiler";
import type { Store } from "@todo/store";
import { Effect } from "effect";
import { vi } from "vitest";

type MockStore = Store & {
  onSnapshot: () => unknown;
  onPruneCredentials: () => number;
  onNextExpiry: () => number | null;
  onDueWork: () => { woken: number; reminders: number };
  onNextWake: () => number | null;
};

vi.mock("@todo/store", () => ({
  runDailySnapshot: (store: MockStore) => store.onSnapshot(),
  pruneExpiredCredentials: (store: MockStore) => store.onPruneCredentials(),
  nextCredentialExpiry: (store: MockStore) => store.onNextExpiry(),
  runDueWork: (store: MockStore) => store.onDueWork(),
  nextScheduledWake: (store: MockStore) => store.onNextWake(),
}));

import { credentialCleanup } from "../src/credential-cleanup.ts";
import { dailySnapshots } from "../src/daily-snapshots.ts";
import { httpSpans, traceRequest } from "../src/http/tracing.ts";
import { type JobClock, job } from "../src/job.ts";
import { reminders } from "../src/reminders.ts";

const uuidV4Pattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const engine = {
  version: "3.54.1",
  sourceId: `2026-10-16 14:45:20 ${"e".repeat(64)}`,
};

type ObservedSpan = {
  readonly sample: SpanSample;
  readonly joins: ReturnType<typeof readTraceJoins>;
  readonly role: "server" | "scheduler" | undefined;
};

describe("scheduler pass traceJob roots", () => {
  it("gives each scheduler tick its own scheduler-role UUID v4 trace_id shared across job and storage spans with no request_id", async () => {
    const recorded: ObservedSpan[] = [];
    const spans = httpSpans((sample, joins, role) => {
      recorded.push({ sample, joins: joins ?? {}, role });
    });

    const fixedClock: JobClock = {
      now: () => Date.UTC(2026, 10, 24, 12, 0, 0),
      sleep: () => Effect.void,
    };

    let snapshotWritten = false;
    const store = {
      onSnapshot: () => {
        if (!snapshotWritten) {
          snapshotWritten = true;
          spans.observeStorage({
            operation: "write",
            engine,
            stage: "wal.begin",
            start_ms: 1,
            duration_ms: 0.4,
            outcome: "completed",
            metadata: { busy_count: 0 },
          });
          spans.observeStorage({
            operation: "write",
            engine,
            stage: "database",
            start_ms: 1.5,
            duration_ms: 0.6,
            outcome: "completed",
            metadata: { operation: "profiles", statement: "store.read" },
          });
          return { snapshotId: "snap-1" };
        }
        spans.observeStorage({
          operation: "read",
          engine,
          stage: "database",
          start_ms: 2,
          duration_ms: 0.2,
          outcome: "completed",
          metadata: { operation: "profiles", statement: "store.read" },
        });
        return null;
      },
      onPruneCredentials: () => {
        spans.observeStorage({
          operation: "write",
          engine,
          stage: "wal.begin",
          start_ms: 3,
          duration_ms: 0.3,
          outcome: "completed",
          metadata: { busy_count: 0 },
        });
        return 1;
      },
      onNextExpiry: () => {
        spans.observeStorage({
          operation: "read",
          engine,
          stage: "database",
          start_ms: 3.4,
          duration_ms: 0.1,
          outcome: "completed",
          metadata: { operation: "profiles", statement: "store.read" },
        });
        return fixedClock.now() + 500;
      },
      onDueWork: () => {
        spans.observeStorage({
          operation: "write",
          engine,
          stage: "wal.begin",
          start_ms: 4,
          duration_ms: 0.35,
          outcome: "completed",
          metadata: { busy_count: 0 },
        });
        return { woken: 1, reminders: 0 };
      },
      onNextWake: () => {
        spans.observeStorage({
          operation: "read",
          engine,
          stage: "database",
          start_ms: 4.5,
          duration_ms: 0.1,
          outcome: "completed",
          metadata: { operation: "profiles", statement: "store.read" },
        });
        return fixedClock.now() + 750;
      },
    } as unknown as MockStore;

    // Ambient HTTP request context (even when active around tick!) must never leak into scheduler.
    await traceRequest(
      new Request("http://127.0.0.1:4311/health", {
        headers: {
          "x-todo-trace": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          "x-todo-request": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        },
      }),
      async () => {
        // Pass 1: dailySnapshots writes today's snapshot -> job + write storage spans.
        const beforePass1 = recorded.length;
        const daily = dailySnapshots(store, spans.observe, fixedClock);
        daily.tick();
        const pass1 = recorded.slice(beforePass1);

        expect(pass1.map((e) => e.sample.stage)).toEqual([
          "wal.begin",
          "writer_lock_wait",
          "database",
          "job",
        ]);
        expect(pass1[3]?.sample).toMatchObject({
          stage: "job",
          outcome: "completed",
          metadata: { operation: "snapshots" },
        });
        expect(pass1[1]?.sample.metadata).toEqual({
          lock_holder: "external_or_unknown",
        });

        const pass1TraceIds = new Set(pass1.map((e) => e.joins.trace_id));
        expect(pass1TraceIds.size).toBe(1);
        const [pass1TraceId] = [...pass1TraceIds];
        expect(pass1TraceId).toMatch(uuidV4Pattern);
        expect(pass1TraceId).not.toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
        for (const item of pass1) {
          expect(item.role).toBe("scheduler");
          expect(item.joins.request_id).toBeUndefined();
          expect(item.joins.action_id).toBeUndefined();
        }

        // Pass 2: no-op read still runs under a fresh scheduler trace_id.
        const beforePass2 = recorded.length;
        daily.tick();
        const pass2 = recorded.slice(beforePass2);
        expect(pass2.map((e) => e.sample.stage)).toEqual(["database"]);
        const [pass2TraceId] = [...new Set(pass2.map((e) => e.joins.trace_id))];
        expect(pass2TraceId).toMatch(uuidV4Pattern);
        expect(pass2TraceId).not.toBe(pass1TraceId);
        expect(pass2[0]?.role).toBe("scheduler");
        expect(pass2[0]?.joins.request_id).toBeUndefined();

        // Pass 3: credentialCleanup prunes expired credential under its own trace_id.
        const beforeCleanup = recorded.length;
        credentialCleanup(store, spans.observe, fixedClock).tick();
        const cleanupPass = recorded.slice(beforeCleanup);
        expect(cleanupPass.map((e) => e.sample.stage)).toEqual([
          "wal.begin",
          "writer_lock_wait",
          "job",
          "database",
        ]);
        expect(cleanupPass[2]?.sample).toMatchObject({
          stage: "job",
          outcome: "completed",
          metadata: { operation: "credentials" },
        });
        const cleanupTraceIds = new Set(
          cleanupPass.map((e) => e.joins.trace_id),
        );
        expect(cleanupTraceIds.size).toBe(1);
        const [cleanupTraceId] = [...cleanupTraceIds];
        expect(cleanupTraceId).toMatch(uuidV4Pattern);
        expect(cleanupTraceId).not.toBe(pass2TraceId);
        for (const item of cleanupPass) {
          expect(item.role).toBe("scheduler");
          expect(item.joins.request_id).toBeUndefined();
        }

        // Pass 4: reminders wakes due item and runs wait() under one trace_id.
        const beforeReminders = recorded.length;
        reminders(store, spans.observe, fixedClock).tick();
        const remindersPass = recorded.slice(beforeReminders);
        expect(remindersPass.map((e) => e.sample.stage)).toEqual([
          "wal.begin",
          "writer_lock_wait",
          "job",
          "database",
        ]);
        expect(remindersPass[2]?.sample).toMatchObject({
          stage: "job",
          outcome: "completed",
          metadata: { operation: "reminders" },
        });
        const reminderTraceIds = new Set(
          remindersPass.map((e) => e.joins.trace_id),
        );
        expect(reminderTraceIds.size).toBe(1);
        const [reminderTraceId] = [...reminderTraceIds];
        expect(reminderTraceId).toMatch(uuidV4Pattern);
        expect(reminderTraceId).not.toBe(cleanupTraceId);
        for (const item of remindersPass) {
          expect(item.role).toBe("scheduler");
          expect(item.joins.request_id).toBeUndefined();
        }

        return new Response(null, { status: 200 });
      },
    );
  });

  it("correlates a failed scheduler tick and its storage attempt under one scheduler trace_id", () => {
    const recorded: ObservedSpan[] = [];
    const spans = httpSpans((sample, joins, role) => {
      recorded.push({ sample, joins: joins ?? {}, role });
    });

    const failingClock: JobClock = {
      now: () => 1_700_000_000_000,
      sleep: () => Effect.void,
    };

    const failing = job({
      operation: "reminders",
      observe: spans.observe,
      clock: failingClock,
      run: () => {
        spans.observeStorage({
          operation: "write",
          engine,
          stage: "wal.begin",
          start_ms: 0,
          duration_ms: 0.5,
          outcome: "failed",
          metadata: { busy_count: 1 },
        });
        throw Object.assign(new Error("database is locked"), {
          code: "SQLITE_BUSY",
        });
      },
      wait: () => 100,
      retry: 1_000,
    });

    expect(failing.tick()).toBe(1_000);
    expect(recorded).toHaveLength(3);
    expect(recorded.map((e) => e.sample.stage)).toEqual([
      "wal.begin",
      "writer_lock_wait",
      "job",
    ]);
    expect(recorded[2]?.sample).toMatchObject({
      stage: "job",
      outcome: "failed",
      metadata: { operation: "reminders", error: "storage" },
    });
    const traceIds = new Set(recorded.map((e) => e.joins.trace_id));
    expect(traceIds.size).toBe(1);
    expect([...traceIds][0]).toMatch(uuidV4Pattern);
    for (const item of recorded) {
      expect(item.role).toBe("scheduler");
      expect(item.joins.request_id).toBeUndefined();
    }
  });
});
