import { expect, it } from "@effect/vitest";
import type { WindowSummary } from "@todo/profiler";
import {
  earliestWake,
  profilerSource,
  recorderTrouble,
  recordRequest,
} from "../src/diagnostics/sources.ts";

const runId = "11111111-1111-4111-8111-111111111111";
const noLoss = {
  dropped_batches: 0,
  dropped_events: 0,
  expired_events: 0,
  capacity_events: 0,
  storage_failures: 0,
  duplicate_batches: 0,
  admission_bytes: 0,
};

it("takes the earliest wake the jobs planned, and none before they ran", () => {
  expect(earliestWake([])).toBeNull();
  expect(earliestWake([null, null, null])).toBeNull();
  expect(earliestWake([300, null, 100])).toBe(100);
  expect(earliestWake([null, 50, 70])).toBe(50);
  expect(earliestWake([100, 200, null])).toBe(100);
  expect(earliestWake([5, null])).toBe(5);
  expect(earliestWake([9, 9, 9])).toBe(9);
  expect(earliestWake([0, 5])).toBe(0);
  expect(earliestWake([-5, 5])).toBe(-5);
});

function fakeRecorder(replies: {
  summary?: unknown;
  recent?: unknown;
  runId?: string;
}) {
  const calls: unknown[][] = [];
  const checks: unknown[] = [];
  const recorder = {
    runId: replies.runId ?? runId,
    owner: (check: unknown) => {
      checks.push(check);
      return {
        summary: async (...args: unknown[]) => {
          calls.push(["summary", ...args]);
          return (replies.summary ?? { kind: "unavailable" }) as {
            kind: string;
          };
        },
        recent: async (...args: unknown[]) => {
          calls.push(["recent", ...args]);
          return (replies.recent ?? { kind: "unavailable" }) as {
            kind: string;
          };
        },
      };
    },
  };
  return { recorder, calls, checks };
}
const summary: WindowSummary & { kind: "summary" } = {
  kind: "summary",
  tallies: [
    {
      stage: "handler",
      category: "unknown",
      outcome: "completed",
      bucket: 1,
      count: 4,
    },
  ],
  slow: [],
  slowTotal: 0,
  loss: { ...noLoss },
};
const recent = {
  kind: "recent",
  total: 9,
  spans: [{ stage: "handler", duration_ms: 3, outcome: "completed" }],
};
const permit = () => "current-owner-session" as const;

it("has no profiler source without a recorder", () => {
  expect(profilerSource(undefined, permit)).toBeUndefined();
});

it("gives the profiler object of the server's own run, asking the recorder for the Owner's Session", async () => {
  const { recorder, calls, checks } = fakeRecorder({ summary });
  const source = profilerSource(recorder, permit);
  const profiler = await source?.("session-secret", false);
  expect(profiler?.run_id).toBe(runId);
  expect(profiler?.finished).toBe(4);
  expect(profiler?.detail).toBeUndefined();
  // The recorder is given the permit check, the credential and nothing else to read.
  expect(checks).toEqual([permit]);
  expect(calls).toEqual([["summary", "session-secret"]]);
});

it("adds the Spans that matter most only when detail is asked for", async () => {
  const { recorder, calls } = fakeRecorder({ summary, recent });
  const source = profilerSource(recorder, permit);
  const plain = await source?.("secret", false);
  expect(plain?.detail).toBeUndefined();
  expect(calls.map(([name]) => name)).toEqual(["summary"]);
  const detailed = await source?.("secret", true);
  expect(detailed?.detail).toMatchObject({
    schema_version: 1,
    run_id: runId,
    total_recent: 9,
  });
  expect(detailed?.detail?.recent).toHaveLength(1);
  expect(calls.map(([name]) => name)).toEqual(["summary", "summary", "recent"]);
  expect(calls[2]).toEqual(["recent", "secret"]);
});

it("keeps the profiler object without detail when the recent Spans cannot be read or are not valid", async () => {
  const unavailable = fakeRecorder({ summary, recent: { kind: "queue_full" } });
  const kept = await profilerSource(unavailable.recorder, permit)?.(
    "secret",
    true,
  );
  expect(kept?.finished).toBe(4);
  expect(kept?.detail).toBeUndefined();
  const invalid = fakeRecorder({
    summary,
    recent: {
      kind: "recent",
      total: 1,
      spans: [{ stage: "bogus", duration_ms: 1, outcome: "completed" }],
    },
  });
  const stripped = await profilerSource(invalid.recorder, permit)?.(
    "secret",
    true,
  );
  expect(stripped?.finished).toBe(4);
  expect(stripped?.detail).toBeUndefined();
});

it("has no profiler object when the recorder is denied, unavailable or gave a row the schema does not know", async () => {
  for (const kind of ["denied", "unavailable", "queue_full", "deadline"]) {
    const { recorder } = fakeRecorder({ summary: { kind } });
    expect(
      await profilerSource(recorder, permit)?.("secret", true),
      kind,
    ).toBeUndefined();
  }
  const bad = fakeRecorder({
    summary: {
      ...summary,
      slow: [{ stage: "bogus", duration_ms: 30, outcome: "completed" }],
      slowTotal: 1,
    },
  });
  expect(
    await profilerSource(bad.recorder, permit)?.("secret", false),
  ).toBeUndefined();
});

it("names the recorder when it is not well, and says nothing when it is", () => {
  const well = {
    condition: "ready",
    reason: null,
    failures: 0,
    dropped_batches: 0,
    dropped_events: 0,
  };
  expect(recorderTrouble(well)).toEqual([]);
  expect(recorderTrouble({ ...well, condition: "starting" })).toEqual([]);
  expect(recorderTrouble(undefined)).toEqual([
    {
      code: "Recordings unavailable: the recorder did not start",
      route: "Recording storage",
    },
  ]);
  expect(
    recorderTrouble({
      ...well,
      condition: "unavailable",
      reason: "unsafe_files",
      failures: 2,
    }),
  ).toEqual([
    {
      code: "Recordings unavailable (unsafe_files); failures: 2; dropped batches: 0; dropped events: 0",
      route: "Recording storage",
    },
  ]);
  expect(recorderTrouble({ ...well, condition: "closed" })).toHaveLength(1);
  expect(recorderTrouble({ ...well, failures: 1 })).toHaveLength(1);
  expect(recorderTrouble({ ...well, dropped_batches: 1 })).toHaveLength(1);
  expect(recorderTrouble({ ...well, dropped_events: 3 })).toEqual([
    {
      code: "Recordings ready; failures: 0; dropped batches: 0; dropped events: 3",
      route: "Recording storage",
    },
  ]);
  for (const workerReason of ["held_reader", "capacity", "unavailable"]) {
    expect(recorderTrouble({ ...well, reason: workerReason })).toEqual([
      {
        code: `Recordings ready (${workerReason}); failures: 0; dropped batches: 0; dropped events: 0`,
        route: "Recording storage",
      },
    ]);
  }
  expect(recorderTrouble({ ...well, reason: null })).toEqual([]);
});

it("counts a response under its method, its path without the query, how long it took and its status", () => {
  const seen: unknown[][] = [];
  const collector = {
    request: (...args: unknown[]) => {
      seen.push(args);
    },
  };
  let clock = 1_250;
  recordRequest(
    collector,
    new Request("http://127.0.0.1:4310/profiles/work/tasks?limit=5", {
      method: "POST",
    }),
    1_000,
    409,
    () => clock,
  );
  expect(seen).toEqual([["POST", "/profiles/work/tasks", 250, 409]]);
  clock = 1_300;
  recordRequest(
    collector,
    new Request("http://127.0.0.1/health"),
    1_000,
    200,
    () => clock,
  );
  expect(seen[1]).toEqual(["GET", "/health", 300, 200]);
});

it("never lets counting fail an answer", () => {
  const throwing = {
    request: () => {
      throw new Error("the ring is gone");
    },
  };
  expect(() =>
    recordRequest(throwing, new Request("http://127.0.0.1/health"), 0, 200),
  ).not.toThrow();
  const seen: unknown[] = [];
  expect(() =>
    recordRequest(
      { request: (...args: unknown[]) => seen.push(args) },
      { method: "GET", url: "not a url" } as unknown as Request,
      0,
      200,
    ),
  ).not.toThrow();
  expect(seen).toEqual([]);
});
