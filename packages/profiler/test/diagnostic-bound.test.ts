import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  boundDiagnostics,
  DiagnosticsSnapshot,
  diagnosticBuckets,
  diagnosticEncodedBytes,
  diagnosticOutcomeOrder,
  diagnosticsBudgetBytes,
  diagnosticsDetailBudgetBytes,
  diagnosticUnobserved,
} from "../src/index.ts";

const decode = Schema.decodeUnknownOption(DiagnosticsSnapshot);
const runId = "11111111-1111-4111-8111-111111111111";
const at = "2026-11-21T12:00:00.000Z";
const days = (n: number) =>
  new Date(Date.parse(at) + n * 86_400_000).toISOString();

type Shape = {
  profiles?: number;
  deleted?: number;
  tables?: number;
  entities?: number;
  credentials?: number;
  clients?: number;
  operations?: number;
  errors?: number;
  routes?: number;
  stages?: number;
  categories?: number;
  slow?: number;
  recent?: number;
  samples?: number;
  profiler?: boolean;
  /** Short rows, so a list reaches its row limit before its byte quota. */
  small?: boolean;
  /** Every route is slow. */
  slowRoutes?: boolean;
  /** The length of the operation name on each recent Span. */
  bigRecent?: number;
  /** Large fixed fields that no list can shrink. */
  bloat?: boolean;
};

// A snapshot of the stated size. Every list is as long as asked and its items
// carry long names, so the lists do not all fit.
function build(shape: Shape = {}): DiagnosticsSnapshot {
  const n = (count: number | undefined, fallback: number) => count ?? fallback;
  const name = (prefix: string, index: number) =>
    `${prefix}-${index}-${"x".repeat(60)}`;
  const outcomes = (failed: number) =>
    diagnosticOutcomeOrder.map((_, index) =>
      index === 0
        ? 10
        : index === diagnosticOutcomeOrder.indexOf("failed")
          ? failed
          : 0,
    );
  // The last row of a list is the one that failed.
  const summary = (prefix: string, index: number, total: number) => ({
    key: name(prefix, index),
    finished: 10,
    p50_ms: 1,
    p90_ms: 4,
    p99_ms: 8,
    outcomes: outcomes(index === total - 1 ? 3 : 0),
  });
  const routes = n(shape.routes, 4);
  const samples = n(shape.samples, 60);
  const value = {
    generated_at: at,
    poll_interval_ms: 1000,
    runtime: {
      version: shape.bloat ? "v".repeat(800) : "dev",
      started_at: at,
      uptime_seconds: 5,
      memory_bytes: 1000,
    },
    profiles: Array.from({ length: n(shape.profiles, 2) }, (_, index) => ({
      id: `p${index}`,
      name: name("Profile", index),
    })),
    deleted_profiles: Array.from(
      { length: n(shape.deleted, 1) },
      (_, index) => ({
        id: `d${index}`,
        name: name("Gone", index),
      }),
    ),
    storage: {
      database_bytes: 1,
      wal_bytes: 0,
      snapshot_bytes: 0,
      external_id_tasks: 0,
      attachments: 0,
      attachment_store_bytes: 0,
      last_snapshot: null,
      restore_generation: shape.bloat ? "g".repeat(800) : "1",
      journal_pending: false,
      tables: Array.from({ length: n(shape.tables, 5) }, (_, index) => ({
        name: name("table", index),
        count: index,
      })),
      entities: Array.from({ length: n(shape.entities, 2) }, (_, index) => ({
        profile: `p${index}`,
        tasks: index,
        projects: 0,
        tags: 0,
        series: 0,
        occurrences: 0,
      })),
    },
    operations: {
      total: 1000,
      committed: 990,
      rejected: 10,
      window_seconds: 60,
      per_second: 1,
      samples: Array.from({ length: samples }, (_, index) => index / 10),
      recent: Array.from({ length: n(shape.operations, 5) }, (_, index) => ({
        seq: 1000 - index,
        type: "TaskEdited",
        profile: shape.small ? null : "work",
        outcome: index === 40 ? "rejected" : "committed",
        time: shape.small ? null : at,
      })),
    },
    clients: Array.from({ length: n(shape.clients, 1) }, (_, index) => ({
      id: index + 1,
      profile: "work",
      kind: "electron",
      connected_since: at,
      last_event_id: null,
    })),
    credentials: Array.from(
      { length: n(shape.credentials, 2) },
      (_, index) => ({
        id: name("cred", index),
        kind: "token",
        name: name("token", index),
        profile: null,
        scope: "read-only",
        created_at: days(index),
        expires_at: days(400),
        revoked_at: null,
        last_used_at: null,
      }),
    ),
    errors: Array.from({ length: n(shape.errors, 3) }, (_, index) => ({
      id: index + 1,
      time: at,
      code: "not_found",
      route: shape.small ? `GET /e${index}` : name("GET /route", index),
    })),
    latency: {
      window_seconds: 300,
      capacity: 2048,
      routes: Array.from({ length: routes }, (_, index) => ({
        route: name("GET /route", index),
        count: 5,
        p50_ms: 1,
        p95_ms: 2,
        // One slow route, the last one given (60 ms is slow, and not 200).
        p99_ms: shape.slowRoutes || index === routes - 1 ? 60 : 3,
      })),
      samples: Array.from({ length: samples }, (_, index) =>
        index === 0 ? 60 : 2.123456,
      ),
    },
    scheduler: {
      next_wake_at: at,
      pending_reminders: 0,
      last_reminder_fired: null,
    },
    omitted: {},
    ...(shape.profiler
      ? {
          profiler: {
            schema_version: 2,
            run_id: runId,
            enabled: true,
            window_seconds: 300,
            finished: 100,
            loss: {
              dropped_batches: 0,
              dropped_events: 0,
              expired_events: 0,
              capacity_events: 0,
              storage_failures: 0,
              duplicate_batches: 0,
              admission_bytes: 0,
            },
            unit: "span",
            quantiles: "histogram_upper_bound",
            outcome_order: [...diagnosticOutcomeOrder],
            histogram: {
              upper_ms: [...diagnosticBuckets, null],
              counts: Array.from({ length: 11 }, () => 1),
            },
            stages: Array.from({ length: n(shape.stages, 3) }, (_, index) =>
              summary("stage", index, n(shape.stages, 3)),
            ),
            categories: Array.from(
              { length: n(shape.categories, 0) },
              (_, index) => summary("category", index, n(shape.categories, 0)),
            ),
            slow: Array.from({ length: n(shape.slow, 2) }, (_, index) => ({
              stage: "handler",
              duration_ms: 30 + index,
              outcome: "completed",
            })),
            budget_bytes: diagnosticsBudgetBytes,
            omitted: {},
            unobserved: shape.bloat
              ? Array.from(
                  { length: 32 },
                  (_, index) => `unobserved-${index}-${"u".repeat(85)}`,
                )
              : [...diagnosticUnobserved],
            ...(shape.recent === undefined
              ? {}
              : {
                  detail: {
                    schema_version: 1,
                    run_id: runId,
                    total_recent: shape.recent,
                    recent: Array.from(
                      { length: Math.min(shape.recent, 32) },
                      (_, index) => ({
                        stage: "handler",
                        duration_ms: index === 30 ? 90 : 2,
                        outcome: index === 31 ? "failed" : "completed",
                        operation: `op-${index}-${"o".repeat(n(shape.bigRecent, 60))}`,
                      }),
                    ),
                  },
                }),
          },
        }
      : {}),
  };
  return value as unknown as DiagnosticsSnapshot;
}

const everything: Shape = {
  profiles: 500,
  deleted: 500,
  tables: 500,
  entities: 500,
  credentials: 500,
  clients: 512,
  operations: 100,
  errors: 100,
  routes: 600,
  profiler: true,
  stages: 400,
  categories: 400,
  slow: 8,
};

it("leaves a snapshot that fits as it is, and says nothing was left out", () => {
  const small = build();
  const bounded = boundDiagnostics(small);
  expect(bounded.profiles).toEqual(small.profiles);
  expect(bounded.storage.tables).toEqual(small.storage.tables);
  // The credentials come back newest first, so compare them by id.
  const byId = (rows: readonly { id: string }[]) =>
    rows.map(({ id }) => id).sort();
  expect(byId(bounded.credentials)).toEqual(byId(small.credentials));
  expect(bounded.credentials.length).toBe(small.credentials.length);
  expect(bounded.errors.map(({ id }) => id).sort()).toEqual(
    small.errors.map(({ id }) => id).sort(),
  );
  expect(bounded.latency.routes.map(({ route }) => route).sort()).toEqual(
    small.latency.routes.map(({ route }) => route).sort(),
  );
  for (const [key, count] of Object.entries(bounded.omitted))
    expect(count, key).toBe(0);
  expect(decode(bounded)._tag).toBe("Some");
});

it("holds a snapshot with far more than fits to 49,152 bytes, and the result still decodes", () => {
  const big = build(everything);
  expect(diagnosticEncodedBytes(big)).toBeGreaterThan(
    diagnosticsBudgetBytes * 4,
  );
  const bounded = boundDiagnostics(big);
  expect(diagnosticEncodedBytes(bounded)).toBeLessThanOrEqual(
    diagnosticsBudgetBytes,
  );
  expect(decode(bounded)._tag).toBe("Some");
});

it("gives each list a quota of its own and draws them on one allocation, so the whole stays inside the budget beside large fixed fields", () => {
  const bounded = boundDiagnostics(build({ ...everything, bloat: true }));
  expect(diagnosticEncodedBytes(bounded)).toBeLessThanOrEqual(
    diagnosticsBudgetBytes,
  );
  // A list's quota, not the shared allocation, stops the small lists.
  expect(bounded.profiles.length).toBeGreaterThan(0);
  expect(bounded.profiles.length).toBeLessThanOrEqual(8);
  expect(bounded.deleted_profiles.length).toBeLessThanOrEqual(8);
  expect(bounded.clients.length).toBeLessThanOrEqual(16);
  expect(bounded.storage.tables.length).toBeLessThanOrEqual(24);
});

it("counts what each list left out, so what was kept and what was left out add up", () => {
  const bounded = boundDiagnostics(
    build({ ...everything, profiles: 500, deleted: 300, entities: 400 }),
  );
  const sum = (kept: number, key: string) =>
    kept + (bounded.omitted[key] ?? Number.NaN);
  expect(sum(bounded.profiles.length, "profiles")).toBe(500);
  expect(sum(bounded.deleted_profiles.length, "deleted_profiles")).toBe(300);
  expect(sum(bounded.storage.tables.length, "tables")).toBe(500);
  expect(sum(bounded.storage.entities.length, "entities")).toBe(400);
  expect(sum(bounded.credentials.length, "credentials")).toBe(500);
  expect(sum(bounded.clients.length, "clients")).toBe(512);
  expect(sum(bounded.operations.recent.length, "operations")).toBe(100);
  expect(sum(bounded.errors.length, "errors")).toBe(100);
  expect(sum(bounded.latency.routes.length, "routes")).toBe(600);
  const profiler = bounded.profiler;
  expect(
    (profiler?.stages.length ?? 0) + (profiler?.omitted.stages ?? Number.NaN),
  ).toBe(400);
  expect(
    (profiler?.categories.length ?? 0) +
      (profiler?.omitted.categories ?? Number.NaN),
  ).toBe(400);
});

it("counts the important rows a list had to leave out, apart from the rest", () => {
  const bounded = boundDiagnostics(build({ routes: 300, slowRoutes: true }));
  const kept = bounded.latency.routes.length;
  expect(kept).toBeLessThan(300);
  expect(bounded.omitted.routes).toBe(300 - kept);
  expect(bounded.omitted["routes.important"]).toBe(300 - kept);
});

it("stops a list at its own row limit when its rows are small: 12 operations and errors, 60 samples", () => {
  const bounded = boundDiagnostics(
    build({ small: true, operations: 100, errors: 100, samples: 200 }),
  );
  expect(bounded.operations.recent).toHaveLength(12);
  expect(bounded.errors).toHaveLength(12);
  expect(bounded.operations.samples).toHaveLength(60);
  expect(bounded.latency.samples).toHaveLength(60);
  expect(bounded.omitted.operations).toBe(88);
  expect(bounded.omitted.errors).toBe(88);
  expect(bounded.omitted.throughput).toBe(140);
  expect(bounded.omitted.latency).toBe(140);
  // The slow sample, the oldest one given, survives the cut because it is slow: 60 ms, not 200.
  expect(bounded.latency.samples).toContain(60);
});

it("keeps the slow route and the rejected operation when most of what it drops is ordinary", () => {
  const bounded = boundDiagnostics(build({ routes: 1000, operations: 100 }));
  // The slow route was the last one given; the fast ones ahead of it were not kept in its place.
  expect(bounded.latency.routes.some(({ p99_ms }) => p99_ms >= 20)).toBe(true);
  // The rejected operation sat 40 rows down; the newest committed ones do not push it out.
  expect(
    bounded.operations.recent.some(({ outcome }) => outcome === "rejected"),
  ).toBe(true);
  expect(bounded.omitted["routes.important"]).toBe(0);
  expect(bounded.omitted["operations.important"]).toBe(0);
});

it("keeps a stage that failed when most of what it drops is ordinary", () => {
  const bounded = boundDiagnostics(build({ profiler: true, stages: 400 }));
  const kept = bounded.profiler?.stages ?? [];
  expect(kept.length).toBeLessThan(400);
  expect(kept.some(({ key }) => key.startsWith("stage-399-"))).toBe(true);
  expect(bounded.profiler?.omitted["stages.important"]).toBe(0);
});

it("lists newest first: operations by seq, clients and errors by id", () => {
  const bounded = boundDiagnostics(
    build({ operations: 100, clients: 512, errors: 100 }),
  );
  const descending = (values: readonly number[]) =>
    values.every(
      (value, index) => index === 0 || (values[index - 1] ?? 0) > value,
    );
  expect(descending(bounded.operations.recent.map(({ seq }) => seq))).toBe(
    true,
  );
  expect(descending(bounded.clients.map(({ id }) => id))).toBe(true);
  expect(descending(bounded.errors.map(({ id }) => id))).toBe(true);
});

it("bounding twice changes nothing more, and never changes its input", () => {
  const big = build({
    profiles: 500,
    tables: 500,
    routes: 5000,
    credentials: 300,
    profiler: true,
    stages: 100,
  });
  const before = structuredClone(big);
  const once = boundDiagnostics(big);
  expect(big).toEqual(before);
  // The two sample lists and the slow Spans are fed in chronological order and
  // come out newest first, so a second pass takes them back in the order they
  // were given.
  const twice = boundDiagnostics({
    ...once,
    operations: {
      ...once.operations,
      samples: [...once.operations.samples].reverse(),
    },
    latency: { ...once.latency, samples: [...once.latency.samples].reverse() },
    ...(once.profiler && {
      profiler: { ...once.profiler, slow: [...once.profiler.slow].reverse() },
    }),
  });
  expect(twice).toEqual(once);
});

it("leaves out a Snapshot summary or a last reminder that alone would be over 512 bytes", () => {
  const small = build();
  const bounded = boundDiagnostics({
    ...small,
    storage: {
      ...small.storage,
      last_snapshot: {
        id: "x".repeat(600),
        created_at: at,
        seq: 1,
        size: 1,
        schema_version: 1,
      },
    },
    scheduler: {
      ...small.scheduler,
      last_reminder_fired: {
        seq: 1,
        type: "ReminderFired",
        profile: "y".repeat(600),
        outcome: "committed",
        time: at,
      },
    },
  } as unknown as DiagnosticsSnapshot);
  expect(bounded.storage.last_snapshot).toBeNull();
  expect(bounded.scheduler.last_reminder_fired).toBeNull();
  expect(boundDiagnostics(small).storage.last_snapshot).toEqual(
    small.storage.last_snapshot,
  );
});

it("holds a detailed snapshot to 65,536 bytes, keeps the slow and failed recent Spans, and counts the rest", () => {
  const bounded = boundDiagnostics(
    build({
      profiles: 300,
      tables: 300,
      routes: 1000,
      credentials: 150,
      profiler: true,
      stages: 150,
      recent: 400,
    }),
  );
  expect(diagnosticEncodedBytes(bounded)).toBeLessThanOrEqual(
    diagnosticsDetailBudgetBytes,
  );
  expect(bounded.profiler?.budget_bytes).toBe(diagnosticsDetailBudgetBytes);
  const recent = bounded.profiler?.detail?.recent ?? [];
  expect(recent.length).toBeGreaterThan(0);
  expect(recent.length).toBeLessThanOrEqual(32);
  expect(recent.some(({ duration_ms }) => duration_ms === 90)).toBe(true);
  expect(recent.some(({ outcome }) => outcome === "failed")).toBe(true);
  expect(bounded.profiler?.omitted["detail.recent"]).toBe(400 - recent.length);
  expect(decode(bounded)._tag).toBe("Some");
});

it("draws the detail sample on what the compact body left of the larger budget, keeping its slow and failed Spans first", () => {
  const bounded = boundDiagnostics(
    build({ ...everything, recent: 400, bigRecent: 700 }),
  );
  const recent = bounded.profiler?.detail?.recent ?? [];
  expect(diagnosticEncodedBytes(bounded)).toBeLessThanOrEqual(
    diagnosticsDetailBudgetBytes,
  );
  // The larger budget leaves room for more than half of the 32; the compact one would not.
  expect(recent.length).toBeGreaterThan(16);
  expect(recent.length).toBeLessThan(32);
  expect(recent.some(({ duration_ms }) => duration_ms === 90)).toBe(true);
  expect(recent.some(({ outcome }) => outcome === "failed")).toBe(true);
  expect(bounded.profiler?.omitted["detail.recent"]).toBe(400 - recent.length);
});

it("gives a compact snapshot no detail sample, and a detailed one the larger budget", () => {
  const withDetail = boundDiagnostics(build({ profiler: true, recent: 10 }));
  expect(withDetail.profiler?.detail).toBeDefined();
  expect(withDetail.profiler?.budget_bytes).toBe(diagnosticsDetailBudgetBytes);
  const compact = boundDiagnostics(build({ profiler: true }));
  expect(compact.profiler?.detail).toBeUndefined();
  expect(compact.profiler?.budget_bytes).toBe(diagnosticsBudgetBytes);
});
