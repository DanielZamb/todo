import { expect, it } from "@effect/vitest";
import { Instant, ProfileId } from "@todo/domain";
import type { CredentialInfo } from "@todo/domain/credentials";
import {
  DiagnosticsSnapshot,
  diagnosticEncodedBytes,
  diagnosticsBudgetBytes,
} from "@todo/profiler";
import { Schema } from "effect";
import {
  assembleDiagnostics,
  buildDiagnostics,
  type StoreFacts,
} from "../src/diagnostics/assemble.ts";
import { DiagnosticsCollector } from "../src/diagnostics/collector.ts";
import { compileRoutes } from "../src/diagnostics/routes.ts";

const decode = Schema.decodeUnknownSync(DiagnosticsSnapshot);
const start = Date.parse("2026-11-21T12:00:00.000Z");
const iso = (time: number) => Instant.make(new Date(time).toISOString());
const work = ProfileId.make("work");

function clock(initial = start) {
  const state = { wall: initial, mono: 50_000 };
  return {
    state,
    move(ms: number) {
      state.wall += ms;
      state.mono += ms;
    },
    clock: {
      now: () => state.wall,
      monotonic: () => state.mono,
    },
  };
}

const credential = (id: string, extra: Partial<CredentialInfo> = {}) =>
  ({
    id,
    kind: "token",
    name: id,
    profile: null,
    scope: "read-only",
    created_at: iso(start),
    expires_at: iso(start + 86_400_000),
    revoked_at: null,
    ...extra,
  }) as CredentialInfo;

function storeFacts(extra: Partial<StoreFacts> = {}): StoreFacts {
  return {
    profiles: {
      active: [{ id: work, name: "Work" }],
      omittedActive: 0,
      deleted: [],
      omittedDeleted: 0,
    },
    bytes: { database_bytes: 4096, wal_bytes: 32, attachment_store_bytes: 7 },
    attachments: { attachments: 2, external_id_tasks: 1 },
    tables: [{ name: "tasks", count: 3 }],
    entities: {
      profiles: [
        {
          profile: work,
          tasks: 3,
          projects: 1,
          tags: 2,
          series: 0,
          occurrences: 0,
        },
      ],
      omitted: 0,
    },
    counts: { total: 10, committed: 8, rejected: 2 },
    lastMinute: 30,
    recent: [
      {
        seq: 10,
        type: "TaskCreated",
        profile: work,
        outcome: "committed",
        time: iso(start),
      },
    ],
    credentials: { credentials: [credential("c1")], total: 1 },
    pendingReminders: 2,
    lastReminderFired: null,
    snapshots: [],
    generation: "1",
    journalPending: false,
    ...extra,
  };
}

function facts(collector: DiagnosticsCollector, store: StoreFacts) {
  return collector.facts({
    version: "build-1",
    memoryBytes: 123_456,
    nextWakeAt: start + 5_000,
    generation: store.generation,
    credentials: store.credentials,
  });
}

it("assembles every section from what the store and the server know, and the result decodes", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(time.clock);
  collector.request("GET", "/health", 3, 200);
  const store = storeFacts({
    snapshots: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        created_at: iso(start - 1_000),
        seq: 9,
        size: 500,
        schema_version: 3,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        created_at: iso(start - 90_000),
        seq: 4,
        size: 250,
        schema_version: 3,
      },
    ],
    lastReminderFired: { seq: 6, profile: work, time: iso(start - 60_000) },
    journalPending: true,
    generation: "restored-7",
  });
  const snapshot = decode(assembleDiagnostics(store, facts(collector, store)));
  expect(snapshot.generated_at).toBe(iso(start));
  expect(snapshot.poll_interval_ms).toBe(1000);
  expect(snapshot.runtime).toEqual({
    version: "build-1",
    started_at: iso(start),
    uptime_seconds: 0,
    memory_bytes: 123_456,
  });
  expect(snapshot.profiles).toEqual([{ id: work, name: "Work" }]);
  expect(snapshot.deleted_profiles).toEqual([]);
  expect(snapshot.storage).toEqual({
    database_bytes: 4096,
    wal_bytes: 32,
    // The Snapshot files added up, and nothing else.
    snapshot_bytes: 750,
    external_id_tasks: 1,
    attachments: 2,
    attachment_store_bytes: 7,
    last_snapshot: {
      id: "11111111-1111-4111-8111-111111111111",
      created_at: iso(start - 1_000),
      seq: 9,
      size: 500,
      schema_version: 3,
    },
    restore_generation: "restored-7",
    journal_pending: true,
    tables: [{ name: "tasks", count: 3 }],
    entities: store.entities.profiles,
  });
  expect(snapshot.operations).toEqual({
    total: 10,
    committed: 8,
    rejected: 2,
    window_seconds: 60,
    per_second: 0.5,
    samples: [],
    recent: [
      {
        seq: 10,
        type: "TaskCreated",
        profile: work,
        outcome: "committed",
        time: iso(start),
      },
    ],
  });
  expect(snapshot.scheduler).toEqual({
    next_wake_at: iso(start + 5_000),
    pending_reminders: 2,
    last_reminder_fired: {
      seq: 6,
      type: "ReminderFired",
      profile: work,
      outcome: "committed",
      time: iso(start - 60_000),
    },
  });
  expect(snapshot.latency.routes).toEqual([
    { route: "GET /health", count: 1, p50_ms: 3, p95_ms: 3, p99_ms: 3 },
  ]);
  expect(snapshot.profiler).toBeUndefined();
});

it("has no last Snapshot and no wake when there are none", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(time.clock);
  const store = storeFacts();
  const snapshot = assembleDiagnostics(store, {
    ...facts(collector, store),
    nextWakeAt: null,
  });
  expect(snapshot.storage.last_snapshot).toBeNull();
  expect(snapshot.storage.snapshot_bytes).toBe(0);
  expect(snapshot.scheduler.next_wake_at).toBeNull();
  expect(snapshot.scheduler.last_reminder_fired).toBeNull();
});

it("shows a kind of operation the snapshot does not name as Unknown, and keeps one it does", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(time.clock);
  const row = (seq: number, type: string) => ({
    seq,
    type,
    profile: null,
    outcome: "rejected" as const,
    time: null,
  });
  const store = storeFacts({
    recent: [
      row(5, "AuthAttemptRejected"),
      row(4, "TaskEdited"),
      row(3, "SomethingNew"),
      row(2, "Unknown"),
      row(1, ""),
    ],
  });
  const snapshot = decode(assembleDiagnostics(store, facts(collector, store)));
  expect(snapshot.operations.recent.map(({ type }) => type)).toEqual([
    "AuthAttemptRejected",
    "TaskEdited",
    "Unknown",
    "Unknown",
    "Unknown",
  ]);
});

it("says when each credential last authenticated, and null for one never used", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(time.clock);
  collector.credentialUsed("c1", start - 4_000);
  const store = storeFacts({
    credentials: {
      credentials: [credential("c1"), credential("c2")],
      total: 2,
    },
  });
  const snapshot = decode(assembleDiagnostics(store, facts(collector, store)));
  expect(
    snapshot.credentials.map(({ id, last_used_at }) => [id, last_used_at]),
  ).toEqual([
    ["c1", iso(start - 4_000)],
    ["c2", null],
  ]);
});

it("counts what the store's own limits left out, so the bound adds to it", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(time.clock);
  const store = storeFacts({
    profiles: {
      active: [{ id: work, name: "Work" }],
      omittedActive: 4,
      deleted: [],
      omittedDeleted: 3,
    },
    entities: { profiles: [], omitted: 5 },
    credentials: { credentials: [credential("c1")], total: 9 },
  });
  const snapshot = assembleDiagnostics(store, facts(collector, store));
  expect(snapshot.omitted).toEqual({
    profiles: 4,
    deleted_profiles: 3,
    entities: 5,
    credentials: 8,
  });
  const bounded = buildDiagnostics(store, facts(collector, store));
  expect(bounded.omitted.profiles).toBe(4);
  expect(bounded.omitted.credentials).toBe(8);
  expect(bounded.omitted.tables).toBe(0);
});

it("labels a request by its route, counts an error by its status, and reads both at five minutes", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(
    time.clock,
    compileRoutes([{ method: "GET", path: "/things/:thing" }]),
  );
  collector.request("GET", "/things/abc", 4, 200);
  collector.request("GET", "/things/def", 6, 404);
  collector.request("GET", "/nowhere", 2, 500);
  const store = storeFacts();
  const snapshot = decode(assembleDiagnostics(store, facts(collector, store)));
  expect(snapshot.latency.routes).toEqual([
    { route: "GET /things/:thing", count: 2, p50_ms: 4, p95_ms: 6, p99_ms: 6 },
    { route: "unmatched", count: 1, p50_ms: 2, p95_ms: 2, p99_ms: 2 },
  ]);
  expect(snapshot.errors).toEqual([
    { id: 2, time: iso(start), code: "internal_error", route: "unmatched" },
    { id: 1, time: iso(start), code: "not_found", route: "GET /things/:thing" },
  ]);
  time.move(300_001);
  const later = decode(assembleDiagnostics(store, facts(collector, store)));
  expect(later.latency.routes).toEqual([]);
  expect(later.errors).toEqual([]);
  expect(later.runtime.uptime_seconds).toBe(300.001);
  expect(later.runtime.started_at).toBe(iso(start));
});

it("writes an error row's time from the wall clock it happened at, not the moment of the read", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(time.clock);
  collector.request("GET", "/nowhere", 2, 500);
  time.move(120_000);
  const store = storeFacts();
  const snapshot = decode(assembleDiagnostics(store, facts(collector, store)));
  expect(snapshot.errors[0]?.time).toBe(iso(start));
  expect(snapshot.generated_at).toBe(iso(start + 120_000));
});

it("lists the open streams, and a stream that closed is gone", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(time.clock);
  const electron = collector.clients.connect(work, "electron");
  const cli = collector.clients.connect(work, "cli", "12");
  collector.clients.disconnect(electron);
  const store = storeFacts();
  const snapshot = decode(assembleDiagnostics(store, facts(collector, store)));
  expect(snapshot.clients).toEqual([
    {
      id: cli,
      profile: work,
      kind: "cli",
      connected_since: iso(start),
      last_event_id: "12",
    },
  ]);
});

it("shows the throughput the sampler took, and clears it when the generation changes", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(time.clock);
  const client = collector.clients.connect(work, "swiftui");
  collector.clients.delivered(client, "30");
  collector.sample(10, "1");
  time.move(1_000);
  collector.sample(14, "1");
  time.move(1_000);
  collector.sample(14, "1");
  const store = storeFacts();
  const before = assembleDiagnostics(store, facts(collector, store));
  expect(before.operations.samples).toEqual([4, 0]);
  expect(before.clients[0]?.last_event_id).toBe("30");
  // The same generation again changes nothing.
  const same = assembleDiagnostics(
    store,
    facts(collector, storeFacts({ generation: "1" })),
  );
  expect(same.operations.samples).toEqual([4, 0]);
  // A restore: the log is another log, and so are the stream cursors.
  const restored = storeFacts({ generation: "2" });
  const after = assembleDiagnostics(restored, facts(collector, restored));
  expect(after.operations.samples).toEqual([]);
  expect(after.clients[0]?.last_event_id).toBeNull();
  time.move(1_000);
  collector.sample(3, "2");
  expect(
    assembleDiagnostics(restored, facts(collector, restored)).operations
      .samples,
  ).toEqual([]);
});

it("takes the generation of the first read as the baseline, and clears nothing for it", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(time.clock);
  const client = collector.clients.connect(work, "swiftui", "5");
  collector.sample(1, "7");
  time.move(1_000);
  collector.sample(3, "7");
  const store = storeFacts({ generation: "7" });
  const snapshot = assembleDiagnostics(store, facts(collector, store));
  expect(snapshot.operations.samples).toEqual([2]);
  expect(snapshot.clients.find(({ id }) => id === client)?.last_event_id).toBe(
    "5",
  );
});

it("forgets the last use of a credential that is out of force, unless the list was cut short", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(time.clock);
  collector.credentialUsed("gone", start - 1_000);
  collector.credentialUsed("c1", start - 2_000);
  const cut = storeFacts({
    credentials: { credentials: [credential("c1")], total: 5 },
  });
  facts(collector, cut);
  expect(collector.credentialUse.lastUsed("gone")).toBe(start - 1_000);
  const whole = storeFacts();
  facts(collector, whole);
  expect(collector.credentialUse.lastUsed("gone")).toBeNull();
  expect(collector.credentialUse.lastUsed("c1")).toBe(start - 2_000);
});

it("cuts an enormous snapshot to its byte budget, and the result still decodes", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(time.clock);
  for (let index = 0; index < 3_000; index++)
    collector.record(`GET /route-${index}-${"x".repeat(40)}`, 25, 500);
  for (let index = 0; index < 512; index++)
    collector.clients.connect(work, "electron");
  const store = storeFacts({
    profiles: {
      active: Array.from({ length: 128 }, (_, index) => ({
        id: ProfileId.make(`profile-${index}`),
        name: `Profile number ${index} ${"n".repeat(60)}`,
      })),
      omittedActive: 0,
      deleted: [],
      omittedDeleted: 0,
    },
    tables: Array.from({ length: 300 }, (_, index) => ({
      name: `table_${index}_${"t".repeat(40)}`,
      count: index,
    })),
    credentials: {
      credentials: Array.from({ length: 128 }, (_, index) =>
        credential(`credential-${index}-${"c".repeat(40)}`),
      ),
      total: 128,
    },
    recent: Array.from({ length: 100 }, (_, index) => ({
      seq: 1_000 - index,
      type: "TaskEdited",
      profile: work,
      outcome: "committed" as const,
      time: iso(start),
    })),
  });
  const input = facts(collector, store);
  const whole = assembleDiagnostics(store, input);
  expect(diagnosticEncodedBytes(whole)).toBeGreaterThan(diagnosticsBudgetBytes);
  const bounded = buildDiagnostics(store, input);
  expect(diagnosticEncodedBytes(bounded)).toBeLessThanOrEqual(
    diagnosticsBudgetBytes,
  );
  decode(bounded);
  expect(bounded.omitted.tables).toBeGreaterThan(0);
  // The failed and slow routes are the important ones; the byte bound counts them.
  expect(bounded.omitted["routes.important"]).toBeGreaterThan(0);
  expect(bounded.errors.length).toBeLessThanOrEqual(12);
});

it("takes a profiler object through as it was given, and none when there is none", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(time.clock);
  const store = storeFacts();
  const input = facts(collector, store);
  expect("profiler" in assembleDiagnostics(store, input)).toBe(false);
  const marker = { marker: true } as unknown as NonNullable<
    DiagnosticsSnapshot["profiler"]
  >;
  expect(
    assembleDiagnostics(store, { ...input, profiler: marker }).profiler,
  ).toBe(marker);
});

it("keeps a route that only failed, however fast, over routes that were merely listed first", () => {
  const time = clock();
  const collector = new DiagnosticsCollector(time.clock);
  // The failed route sorts last, so the byte bound would cut it first if it did
  // not know the route failed.
  collector.record("GET /zzz-failed", 1, 500);
  for (let index = 0; index < 64; index++)
    collector.record(
      `GET /route-${String(index).padStart(2, "0")}-${"r".repeat(60)}`,
      1,
      200,
    );
  const store = storeFacts();
  const bounded = buildDiagnostics(store, facts(collector, store));
  const routes = bounded.latency.routes.map(({ route }) => route);
  expect(routes.length).toBeLessThan(64);
  expect(routes).toContain("GET /zzz-failed");
  expect(bounded.omitted["routes.important"]).toBe(0);
  expect(bounded.omitted.routes).toBeGreaterThan(0);
});
