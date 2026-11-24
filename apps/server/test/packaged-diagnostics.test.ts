import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { DiagnosticsSnapshot } from "@todo/contract";
import {
  diagnosticEncodedBytes,
  diagnosticsBudgetBytes,
  diagnosticsDetailBudgetBytes,
  diagnosticUnobserved,
} from "@todo/profiler";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";
import {
  forbidden,
  maxSeq,
  rowsAfter,
  settle,
  unauthorized,
} from "./fixtures/profile-lifecycle.ts";
import { absent, binary, snapshotFixture } from "./fixtures/snapshot-http.ts";

// GET /diagnostics against the compiled server, a real database and a real
// recorder. Nothing sleeps for a fixed time unless a reading needs a second to
// pass: what is waited for is watched for, within a bound.
const decode = Schema.decodeUnknownSync(DiagnosticsSnapshot);
const bound = 8_000;

async function until<A>(look: () => Promise<A | undefined>) {
  const deadline = Date.now() + bound;
  for (;;) {
    const found = await look();
    if (found !== undefined) return found;
    if (Date.now() > deadline) throw new Error("Not seen within the bound");
    await settle(100);
  }
}

type Fixture = Parameters<Parameters<typeof snapshotFixture>[0]>[0];

async function read(http: Fixture["http"], detail = false) {
  const response = await http.call(
    "GET",
    detail ? "/diagnostics?detail=true" : "/diagnostics",
    200,
  );
  return {
    ...response,
    snapshot: decode(response.body),
    encoded: diagnosticEncodedBytes(response.body),
  };
}

/** A stream held open: its handshake was answered, and it is read until it is closed. */
async function hold(
  port: number,
  path: string,
  credential: string,
  headers: Record<string, string> = {},
) {
  const controller = new AbortController();
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    headers: {
      authorization: `Bearer ${credential}`,
      accept: "text/event-stream",
      ...headers,
    },
    signal: controller.signal,
  });
  expect(response.status).toBe(200);
  let text = "";
  const reading = (async () => {
    try {
      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const chunk = await reader?.read();
        if (!chunk || chunk.done) break;
        text += decoder.decode(chunk.value, { stream: true });
      }
    } catch {
      // Closing the stream ends the read.
    }
  })();
  return {
    text: () => text,
    async close() {
      controller.abort();
      await reading;
    },
  };
}

const rejected = (database: string, after: number) =>
  rowsAfter(database, after)
    .filter(({ kind }) => kind === "AuthAttemptRejected")
    .map(({ actor, profile, action, detail }) => ({
      actor,
      profile,
      action,
      detail,
    }));

describe.skipIf(!binary)(
  "packaged GET /diagnostics",
  { timeout: 90_000 },
  () => {
    it("gives the Owner's Session a compact snapshot of every section, never cached", async () => {
      await snapshotFixture(async ({ http }) => {
        await http.write("POST", "/profiles/work/tasks", { title: "one" });
        const health = await http.call("GET", "/health", 200);
        const first = await read(http);
        expect(first.headers.get("cache-control")).toBe("no-store");
        expect(first.headers.get("content-type")).toContain("application/json");
        expect(Object.keys(first.body as object).sort()).toEqual(
          [
            "clients",
            "credentials",
            "deleted_profiles",
            "errors",
            "generated_at",
            "latency",
            "omitted",
            "operations",
            "poll_interval_ms",
            "profiler",
            "profiles",
            "runtime",
            "scheduler",
            "storage",
          ].sort(),
        );
        expect(first.encoded).toBeLessThanOrEqual(diagnosticsBudgetBytes);
        const { snapshot } = first;
        expect(snapshot.poll_interval_ms).toBe(1000);
        // The build id, where candidate 15 wrote the constant "0.1.0".
        const build = (health.body as { build: string }).build;
        expect(snapshot.runtime.version).toBe(build);
        expect(snapshot.runtime.uptime_seconds).toBeGreaterThan(0);
        expect(snapshot.runtime.memory_bytes).toBeGreaterThan(0);
        expect(Date.parse(snapshot.runtime.started_at)).toBeLessThanOrEqual(
          Date.parse(snapshot.generated_at),
        );
        expect(snapshot.profiles.map(({ id }) => id).sort()).toEqual([
          "play",
          "work",
        ]);
        expect(snapshot.deleted_profiles).toEqual([]);
        expect(snapshot.storage.database_bytes).toBeGreaterThan(0);
        expect(snapshot.storage.restore_generation).not.toBe("");
        expect(snapshot.storage.journal_pending).toBe(false);
        // Owner init triggers daily.tick(), so today's initial daily Snapshot is already present.
        const listed = (await http.call("GET", "/snapshots", 200)).body as {
          snapshots: {
            id: string;
            created_at: string;
            seq: number;
            size: number;
            schema_version: number;
            reason: string;
          }[];
        };
        expect(listed.snapshots).toHaveLength(1);
        const daily = listed.snapshots[0];
        expect(daily?.reason).toBe("daily");
        expect(daily?.size).toBeGreaterThan(0);
        expect(daily?.seq).toBeGreaterThanOrEqual(1);
        expect(snapshot.storage.last_snapshot).toEqual({
          id: daily?.id,
          created_at: daily?.created_at,
          seq: daily?.seq,
          size: daily?.size,
          schema_version: daily?.schema_version,
        });
        expect(snapshot.storage.snapshot_bytes).toBe(daily?.size);
        expect(snapshot.storage.tables.map(({ name }) => name)).toContain(
          "op_log",
        );
        const byProfile = new Map<
          string,
          (typeof snapshot.storage.entities)[number]
        >(snapshot.storage.entities.map((row) => [row.profile, row]));
        expect(byProfile.get("work")?.tasks).toBe(1);
        expect(byProfile.get("play")?.tasks).toBe(0);
        const { operations } = snapshot;
        expect(operations.total).toBe(
          operations.committed + operations.rejected,
        );
        expect(operations.window_seconds).toBe(60);
        expect(operations.recent[0]).toMatchObject({
          type: "TaskCreated",
          profile: "work",
          outcome: "committed",
        });
        // The Session is the one credential, and this very read was its use.
        expect(snapshot.credentials).toHaveLength(1);
        expect(snapshot.credentials[0]).toMatchObject({
          kind: "session",
          name: null,
        });
        expect(snapshot.credentials[0]?.last_used_at).not.toBeNull();
        // The reminders job runs at least once a second.
        const wake = Date.parse(snapshot.scheduler.next_wake_at ?? "");
        expect(Math.abs(wake - Date.parse(snapshot.generated_at))).toBeLessThan(
          3_000,
        );
        expect(snapshot.scheduler.pending_reminders).toBe(0);
        expect(snapshot.scheduler.last_reminder_fired).toBeNull();
        expect(snapshot.clients).toEqual([]);
        expect(snapshot.errors).toEqual([]);
        expect(snapshot.latency).toMatchObject({
          window_seconds: 300,
          capacity: 2048,
        });
        const routes = new Map(
          snapshot.latency.routes.map((row) => [row.route, row]),
        );
        expect(routes.get("GET /health")?.count).toBe(1);
        expect(routes.get("POST /auth/sessions")?.count).toBe(1);
        expect(routes.get("POST /profiles/:profile/tasks")?.count).toBe(1);
        // A read is counted when it is answered, so the first does not see itself.
        expect(routes.has("GET /diagnostics")).toBe(false);
        const second = await read(http);
        expect(
          second.snapshot.latency.routes.find(
            ({ route }) => route === "GET /diagnostics",
          )?.count,
        ).toBe(1);

        // What the recorder counted of the server's own Spans, in the last five minutes.
        const profiled = await until(async () => {
          const { snapshot: later } = await read(http);
          return later.profiler && later.profiler.finished > 0
            ? later.profiler
            : undefined;
        });
        expect(profiled).toMatchObject({
          schema_version: 2,
          enabled: true,
          window_seconds: 300,
          unit: "span",
          quantiles: "histogram_upper_bound",
          budget_bytes: diagnosticsBudgetBytes,
        });
        expect(profiled.detail).toBeUndefined();
        expect(profiled.unobserved).toEqual([...diagnosticUnobserved]);
        for (const dropped of [
          "started",
          "unfinished",
          "active",
          "lost_starts",
          "deliveries",
        ])
          expect(Object.keys(profiled)).not.toContain(dropped);
        expect(profiled.histogram.counts.reduce((a, b) => a + b, 0)).toBe(
          profiled.finished,
        );
      });
    });

    it("gives a detailed snapshot a larger budget and at most 32 recent Spans, and refuses a detail that is not true", async () => {
      await snapshotFixture(async ({ http }) => {
        await http.write("POST", "/profiles/work/tasks", { title: "one" });
        await until(async () => {
          const { snapshot } = await read(http);
          return snapshot.profiler && snapshot.profiler.finished > 0
            ? true
            : undefined;
        });
        const detailed = await read(http, true);
        expect(detailed.encoded).toBeLessThanOrEqual(
          diagnosticsDetailBudgetBytes,
        );
        const profiler = detailed.snapshot.profiler;
        expect(profiler?.budget_bytes).toBe(diagnosticsDetailBudgetBytes);
        const sample = profiler?.detail;
        expect(sample).toMatchObject({
          schema_version: 1,
          run_id: profiler?.run_id,
        });
        expect(sample?.recent.length).toBeGreaterThan(0);
        expect(sample?.recent.length).toBeLessThanOrEqual(32);
        expect(sample?.total_recent).toBeGreaterThanOrEqual(
          sample?.recent.length ?? 0,
        );
        // The compact snapshot has none of it.
        const compact = await read(http);
        expect(compact.snapshot.profiler?.detail).toBeUndefined();
        expect(compact.snapshot.profiler?.budget_bytes).toBe(
          diagnosticsBudgetBytes,
        );
        for (const bad of ["false", "yes", "TRUE", "1", ""])
          await http.call("GET", `/diagnostics?detail=${bad}`, 400);
      });
    });

    it("refuses everyone but the Owner's Session, and records a refused read", async () => {
      await snapshotFixture(async ({ http, database }) => {
        let counter = 0;
        // Two identical refusals of one actor are one row inside a clock minute, so a pair
        // that crossed a minute is made again with a Token of its own.
        for (let attempt = 0; attempt < 3; attempt++) {
          const token = await http.token(
            `diagnostics-${++counter}`,
            null,
            "read-write",
          );
          const before = maxSeq(database);
          const minute = Math.floor(Date.now() / 60_000);
          for (let call = 0; call < 2; call++) {
            const refused = await http.call("GET", "/diagnostics", 403, {
              authorization: token.credential,
            });
            expect(refused.body).toEqual(forbidden("owner_required"));
          }
          if (Math.floor(Date.now() / 60_000) !== minute) continue;
          expect(rejected(database, before)).toEqual([
            {
              actor: token.id,
              profile: null,
              action: "read",
              detail: "owner_required",
            },
          ]);
          break;
        }
        // Both no credential and an invalid one are refused as anonymous; two
        // identical refusals inside the same clock minute merge into one row.
        const remaining = 60_000 - (Date.now() % 60_000);
        if (remaining < 2_000) await settle(remaining + 50);
        const before = maxSeq(database);
        const minute = Math.floor(Date.now() / 60_000);
        const missing = await http.call("GET", "/diagnostics", 401, {
          authorization: null,
        });
        expect(missing.body).toEqual(unauthorized("invalid_credential"));
        const expectedAnonymous = [
          {
            actor: "anonymous",
            profile: null,
            action: "read",
            detail: "invalid_credential",
          },
        ];
        expect(rejected(database, before)).toEqual(expectedAnonymous);
        const bad = await http.call("GET", "/diagnostics", 401, {
          authorization: "not-a-credential",
        });
        expect(bad.body).toEqual(unauthorized("invalid_credential"));
        if (Math.floor(Date.now() / 60_000) === minute) {
          expect(rejected(database, before)).toEqual(expectedAnonymous);
        } else {
          expect(rejected(database, before)).toEqual([
            ...expectedAnonymous,
            ...expectedAnonymous,
          ]);
        }
        // The Owner sees the refusals as operations.
        const { snapshot } = await read(http);
        expect(
          snapshot.operations.recent.filter(
            ({ type }) => type === "AuthAttemptRejected",
          ).length,
        ).toBeGreaterThanOrEqual(2);
        expect(
          snapshot.operations.recent.every(
            ({ type, outcome }) =>
              type !== "AuthAttemptRejected" || outcome === "rejected",
          ),
        ).toBe(true);
      });
    });

    it("counts requests under their route templates and lists the errors, with no id in either", async () => {
      await snapshotFixture(async ({ http }) => {
        for (let call = 0; call < 3; call++)
          await http.call("GET", "/profiles/work/tasks", 200);
        await http.call("GET", `/profiles/work/tasks/${absent}`, 404);
        await http.call("GET", "/diagnostics?detail=nope", 400);
        const { snapshot } = await read(http);
        const routes = new Map(
          snapshot.latency.routes.map((row) => [row.route, row]),
        );
        expect(routes.get("GET /profiles/:profile/tasks")?.count).toBe(3);
        expect(routes.get("GET /profiles/:profile/tasks/:task")?.count).toBe(1);
        expect(routes.get("GET /diagnostics")?.count).toBe(1);
        for (const row of snapshot.latency.routes) {
          expect(row.route).toMatch(
            /^(GET|POST|PATCH|DELETE|PUT) \/|^unmatched$/,
          );
          expect(row.route).not.toContain("work");
          expect(row.route).not.toContain(absent);
          expect(row.p50_ms).toBeLessThanOrEqual(row.p95_ms);
          expect(row.p95_ms).toBeLessThanOrEqual(row.p99_ms);
        }
        expect(snapshot.latency.samples.length).toBeGreaterThan(0);
        expect(snapshot.latency.samples.length).toBeLessThanOrEqual(60);
        // Newest first: the refused detail, then the missing Task.
        expect(snapshot.errors.map(({ code, route }) => [code, route])).toEqual(
          [
            ["invalid_request", "GET /diagnostics"],
            ["not_found", "GET /profiles/:profile/tasks/:task"],
          ],
        );
        expect(snapshot.errors[0]?.id).toBeGreaterThan(
          snapshot.errors[1]?.id ?? 0,
        );
      });
    });

    it("lists an open stream with the kind it names and when it opened, and drops it when it closes", async () => {
      await snapshotFixture(async ({ http, owner, port }) => {
        const written = await http.write("POST", "/profiles/play/tasks", {
          title: "before",
        });
        const seq = written.operation_position?.seq ?? 0;
        const patches = await hold(port, "/profiles/work/patches", owner, {
          "x-todo-client": "electron",
        });
        const legacy = await hold(port, "/profiles/play/events", owner, {
          "x-todo-client": "cli",
          "last-event-id": String(seq),
        });
        const plain = await hold(port, "/profiles/work/events", owner, {
          "last-event-id": "0",
        });
        try {
          const listed = (await read(http)).snapshot.clients;
          expect(listed).toHaveLength(3);
          const byKind = new Map(listed.map((client) => [client.kind, client]));
          // A Patch client's last event id is null: its Cursor is opaque.
          expect(byKind.get("electron")).toMatchObject({
            profile: "work",
            last_event_id: null,
          });
          expect(byKind.get("cli")).toMatchObject({
            profile: "play",
            last_event_id: String(seq),
          });
          expect(byKind.get("unknown")?.profile).toBe("work");
          // Newest first.
          expect(listed.map(({ id }) => id)).toEqual(
            [...listed.map(({ id }) => id)].sort((a, b) => b - a),
          );
          for (const client of listed)
            expect(Date.parse(client.connected_since)).toBeLessThanOrEqual(
              Date.now(),
            );
          // The legacy stream names the last event it sent.
          const next = await http.write("POST", "/profiles/play/tasks", {
            title: "after",
          });
          const sent = String(next.operation_position?.seq);
          await until(async () => {
            const cli = (await read(http)).snapshot.clients.find(
              ({ kind }) => kind === "cli",
            );
            return cli?.last_event_id === sent ? true : undefined;
          });
          expect(legacy.text()).toContain(`id: ${sent}`);
        } finally {
          await patches.close();
          await legacy.close();
          await plain.close();
        }
        await until(async () =>
          (await read(http)).snapshot.clients.length === 0 ? true : undefined,
        );
      });
    });

    it("says when a bearer last authenticated, and null for one never used", async () => {
      await snapshotFixture(async ({ http }) => {
        const used = await http.token("diagnostics-used", null, "read-only");
        await http.token("diagnostics-unused", null, "read-only");
        const before = Date.now();
        await http.call("GET", "/profiles/work/tasks", 200, {
          authorization: used.credential,
        });
        const { snapshot } = await read(http);
        const byName = new Map(
          snapshot.credentials.map((credential) => [
            credential.name,
            credential,
          ]),
        );
        const lastUsed = byName.get("diagnostics-used")?.last_used_at;
        expect(lastUsed).toBeTruthy();
        expect(Date.parse(lastUsed ?? "")).toBeGreaterThanOrEqual(
          before - 1_000,
        );
        expect(byName.get("diagnostics-unused")?.last_used_at).toBeNull();
        expect(byName.get(null)?.kind).toBe("session");
      });
    });

    it("samples the Operation log's throughput once a second", async () => {
      await snapshotFixture(async ({ http }) => {
        await settle(1_200);
        for (let index = 0; index < 5; index++)
          await http.write("POST", "/profiles/work/tasks", {
            title: `task ${index}`,
          });
        const { snapshot } = await until(async () => {
          const result = await read(http);
          return Math.max(0, ...result.snapshot.operations.samples) > 0
            ? result
            : undefined;
        });
        expect(snapshot.operations.samples.length).toBeLessThanOrEqual(60);
        expect(snapshot.operations.per_second).toBeGreaterThan(0);
        const created = snapshot.operations.recent.filter(
          ({ type }) => type === "TaskCreated",
        );
        expect(created.length).toBeGreaterThanOrEqual(5);
        const seqs = snapshot.operations.recent.map(({ seq }) => seq);
        expect(seqs).toEqual([...seqs].sort((a, b) => b - a));
      });
    });

    it("follows a due Task in the scheduler section: pending first, then reminded", async () => {
      await snapshotFixture(async ({ http }) => {
        const due = (utc: string) => ({
          kind: "instant",
          utc,
          time_zone: "UTC",
        });
        await http.write("POST", "/profiles/work/tasks", {
          title: "later",
          due_at: due("2099-01-01T00:00:00Z"),
        });
        const waiting = (await read(http)).snapshot.scheduler;
        expect(waiting.pending_reminders).toBe(1);
        expect(waiting.last_reminder_fired).toBeNull();
        // A due Instant that has passed is reminded within a few ticks.
        await http.write("POST", "/profiles/work/tasks", {
          title: "now",
          due_at: due("2026-11-20T10:05:00Z"),
        });
        const reminded = await until(async () => {
          const { scheduler } = (await read(http)).snapshot;
          return scheduler.last_reminder_fired ? scheduler : undefined;
        });
        expect(reminded.last_reminder_fired).toMatchObject({
          type: "ReminderFired",
          profile: "work",
          outcome: "committed",
        });
        expect(reminded.pending_reminders).toBe(1);
      });
    });

    it("shows the newest Snapshot and the bytes of the Snapshots, and reads them without changing a file", async () => {
      await snapshotFixture(async ({ http }) => {
        const created = await http.call("POST", "/snapshots", 200, {
          payload: { reason: "diagnostics" },
        });
        const manifest = created.body as { id: string; size: number };
        // The server may have taken a daily Snapshot of its own when the Owner was made.
        const listed = (await http.call("GET", "/snapshots", 200)).body as {
          snapshots: { id: string; size: number }[];
        };
        expect(listed.snapshots.map(({ id }) => id)).toContain(manifest.id);
        const { snapshot } = await read(http);
        expect(snapshot.storage.last_snapshot).toMatchObject({
          id: listed.snapshots[0]?.id,
          size: listed.snapshots[0]?.size,
        });
        expect(snapshot.storage.snapshot_bytes).toBe(
          listed.snapshots.reduce((total, { size }) => total + size, 0),
        );
      });
    });

    it("keeps the read and leaves out the profiler object when the recorder cannot run", async () => {
      const home = createScratchDirectory("m68-diagnostics-");
      const database = join(home.path, "todo.db");
      // A file where the recorder's folder belongs: it cannot open its store.
      writeFileSync(join(home.path, "diagnostic-recordings"), "not a folder");
      const server = launchServer(binary, home.path, { TODO_DB: database });
      try {
        const ready = await server.ready;
        const http = caller(ready.port);
        const passphrase = "diagnostics-without-a-recorder";
        await provision(`${database}.sock`, {
          kind: "init",
          profile: "work",
          passphrase,
        });
        await http.login(passphrase);
        const { snapshot, body } = await read(http);
        expect(Object.keys(body as object)).not.toContain("profiler");
        expect(snapshot.profiles.map(({ id }) => id)).toEqual(["work"]);
        expect(snapshot.runtime.version).not.toBe("");
        const trouble = snapshot.errors.find(
          ({ route }) => route === "Recording storage",
        );
        expect(trouble?.code).toMatch(/^Recordings unavailable/);
        // It is the newest news, with the largest id.
        expect(snapshot.errors[0]).toEqual(trouble);
      } finally {
        try {
          await server.stop();
        } finally {
          home.remove();
        }
      }
    });
  },
);
