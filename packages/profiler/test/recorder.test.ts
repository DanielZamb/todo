// Admission and lifecycle cases share the same private store and worker fixture.
import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import {
  buildProfiler,
  buildProfilerSample,
  emptyRecordingAdmission,
  measureSpan,
  readTraceJoins,
} from "../src/index.ts";
import { recordingLimits, startRecorder } from "../src/recorder/index.ts";
import { prepareBatch } from "../src/recorder/metadata.ts";
import type { OpenRecorder } from "../src/recorder/protocol.ts";

const entry = new URL("./fixtures/recorder-worker.ts", import.meta.url);
const testLibrary = process.env.TODO_RECORDER_TEST_DYLIB;
const build = "deadbeef";
const contractId = "unknown";
const trace = "c1000000-0000-4000-8000-000000000001";
const start = 100_000;
const action = "c1000000-0000-4000-8000-000000000002";
const wal = {
  stage: "wal.commit",
  start_ms: 7,
  duration_ms: 2,
  outcome: "completed",
  metadata: { busy_count: null },
} as const;
const engine = {
  version: "3.54.1",
  sourceId:
    "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
};
if (testLibrary && !Database.setCustomSQLite(testLibrary))
  throw new Error("Could not load test Engine");

function cli() {
  const run = {
    run_id: randomUUID(),
    app: "cli",
    build_id: build,
    contract_id: contractId,
  };
  const payload = (sequence: number, duration_ms = 2) => ({
    name: "span.finished",
    schema_version: 1,
    run_id: run.run_id,
    process_role: "cli",
    build_id: build,
    contract_id: contractId,
    mode: "terminal",
    input_kind: "command",
    workload: "cold",
    category: { inventory_id: "unknown", subtype: "unknown" },
    sequence,
    monotonic_ms: 10,
    clock_unit: "ms",
    trace_id: trace,
    span_id: randomUUID(),
    ...wal,
    duration_ms,
  });
  const batch = (events: unknown[], batch_id: string = randomUUID()) => ({
    schema_version: 1,
    batch_id,
    run,
    events,
  });
  return { run, payload, batch };
}

type Credential = "owner" | "expired" | "revoked" | "access-token" | "trace";
const current = (credential: Credential) =>
  credential === "owner" ? "current-owner-session" : "denied";

it("uses the carried defaults", () => {
  expect(recordingLimits).toEqual({
    batchBytes: 131072,
    batchEvents: 128,
    queueBytes: 1048576,
    pendingBatches: 1024,
    knownRuns: 5120,
    appBytes: 33554432,
    totalBytes: 268435456,
    retentionMs: 604800000,
    batches: 4096,
  });
});

it("validates the complete versioned batch with the shared event schema", () => {
  const { batch, payload } = cli();
  const event = payload(1);
  const input = batch([event]);
  expect(
    prepareBatch(JSON.stringify(input), engine, recordingLimits, false),
  ).toEqual({
    ...input,
    run: { ...input.run, engine },
  });
  expect(
    prepareBatch(
      JSON.stringify(batch([{ ...event, task_id: trace }])),
      engine,
      recordingLimits,
      false,
    ),
  ).toBeNull();
});

describe.skipIf(!testLibrary || process.platform !== "darwin")(
  "server recorder",
  () => {
    let scratch: ReturnType<typeof createScratchDirectory>;
    let root: string;
    let taskDatabase: string;
    let directory: string;
    let path: string;
    let now: number;
    const recorders: ReturnType<typeof startRecorder>[] = [];
    beforeEach(() => {
      scratch = createScratchDirectory("todo-m28-test-");
      root = scratch.path;
      taskDatabase = join(root, "todo.db");
      directory = join(root, "diagnostic-recordings");
      path = join(directory, "recordings.db");
      now = start;
    });
    afterEach(async () => {
      await Promise.all(
        recorders.splice(0).map((recorder) => recorder.close()),
      );
      scratch.remove();
    });
    function open(options: Partial<OpenRecorder> = {}, workerEntry = entry) {
      const recorder = startRecorder({
        entry: workerEntry,
        taskDatabase,
        engine,
        build,
        contractId,
        now: () => now,
        ...options,
      });
      recorders.push(recorder);
      const owner = recorder.owner(current);
      return { recorder, owner };
    }

    it("publishes an exact committed retry once and decodes approved metadata after reopen", async () => {
      const { recorder, owner } = open();
      const { batch, run, payload } = cli();
      const event = payload(1);
      const original = batch([event]);
      const send = () => JSON.stringify(original);
      const expectedAdmission = emptyRecordingAdmission();
      expect(await owner.ingest("owner", send)).toMatchObject({
        kind: "stored",
        duplicate: false,
        events: 1,
        admission: expectedAdmission,
        status: { batches: 1 },
      });
      expect(await owner.ingest("owner", send)).toMatchObject({
        kind: "stored",
        duplicate: true,
        events: 1,
        admission: expectedAdmission,
        status: { batches: 1, loss: { duplicate_batches: 1 } },
      });
      await recorder.close();

      const reopened = open().owner;
      const page = await reopened.read("owner", run.run_id);
      expect(page).toEqual({
        kind: "page",
        run: {
          ...run,
          engine,
          admission: expectedAdmission,
        },
        batch_id: original.batch_id,
        events: [event],
        next: null,
        status: {
          bytes: expect.any(Number),
          queued_bytes: 0,
          batches: 1,
          admission_bytes: 4096,
          loss: expect.objectContaining({ duplicate_batches: 1 }),
        },
      });
      expect(await reopened.runs("owner")).toMatchObject({
        kind: "runs",
        loss: { duplicate_batches: 1 },
        items: [expect.objectContaining({ events: 1, batches: 1 })],
        status: { batches: 1, loss: { duplicate_batches: 1 } },
      });
    });

    it("marks a conflicting sequence without publishing any accompanying event", async () => {
      const { recorder, owner } = open();
      const { batch, run, payload } = cli();
      const first = payload(1);
      await owner.ingest("owner", () => JSON.stringify(batch([first])));
      const changed = { ...first, duration_ms: 3 };
      expect(
        await owner.ingest("owner", () =>
          JSON.stringify(batch([payload(2), changed])),
        ),
      ).toEqual({
        kind: "sequence_conflict",
        recovery:
          "The whole batch was refused. Retry its non-conflicting events unchanged with a new batch id.",
      });
      await recorder.close();
      const reopened = open().owner;
      const page = await reopened.read("owner", run.run_id);
      expect(page).toMatchObject({
        events: [first],
        run: {
          admission: {
            schema_version: 1,
            policy: "whole_batch",
            refused_batches: 1,
            unadmitted_events: 2,
            incomplete: true,
          },
        },
      });
      expect(
        await reopened.ingest("owner", () =>
          JSON.stringify(batch([payload(2)])),
        ),
      ).toMatchObject({
        kind: "stored",
        duplicate: false,
        events: 1,
      });
      expect(await reopened.runs("owner")).toMatchObject({
        loss: { dropped_batches: 1, dropped_events: 2 },
      });
    });

    it("checks batch identity and repeated action phases before admitting a whole batch", async () => {
      const { owner } = open();
      const { batch, run, payload } = cli();
      const first = batch([payload(1)]);
      await owner.ingest("owner", () => JSON.stringify(first));
      expect(
        await owner.ingest("owner", () =>
          JSON.stringify(batch([payload(2)], first.batch_id)),
        ),
      ).toMatchObject({ kind: "batch_conflict" });
      const { stage, start_ms, duration_ms, outcome, metadata, ...envelope } =
        payload(3);
      void [stage, start_ms, duration_ms, outcome, metadata];
      const phase = {
        ...envelope,
        name: "ui.action.started",
        action_id: action,
      };
      expect(
        await owner.ingest("owner", () => JSON.stringify(batch([phase]))),
      ).toMatchObject({ kind: "stored" });
      expect(
        await owner.ingest("owner", () =>
          JSON.stringify(batch([payload(4), { ...phase, sequence: 5 }])),
        ),
      ).toMatchObject({ kind: "action_conflict" });
      expect(await owner.read("owner", run.run_id)).toMatchObject({
        events: first.events,
        next: expect.any(Number),
      });
    });

    it("authorizes before invoking the body reader and again before publishing an async read", async () => {
      const { recorder, owner } = open();
      const { batch, run, payload } = cli();
      await owner.ingest("owner", () => JSON.stringify(batch([payload(1)])));
      let reads = 0;
      for (const credential of [
        "access-token",
        "expired",
        "revoked",
        "trace",
      ] as const) {
        expect(
          await owner.ingest(credential, () => {
            reads++;
            return "invalid";
          }),
        ).toEqual({ kind: "denied" });
        expect(await owner.read(credential, "bad id")).toEqual({
          kind: "denied",
        });
        expect(await owner.runs(credential, -1)).toEqual({ kind: "denied" });
      }
      expect(reads).toBe(0);
      let admitted = true;
      const session = recorder.owner(() =>
        admitted ? "current-owner-session" : "denied",
      );
      const inFlight = session.read("server-verified request", run.run_id);
      admitted = false;
      expect(await inFlight).toEqual({ kind: "denied" });

      admitted = true;
      const result = await session.ingest(
        "server-verified request",
        async () => {
          admitted = false;
          return JSON.stringify(batch([payload(2)]));
        },
      );
      expect(result).toEqual({ kind: "denied" });
    });

    it("writes the Spans observed together as one batch, before anything that reads them", async () => {
      const { recorder, owner } = open();
      const observed = Array.from({ length: 30 }, () => recorder.observe(wal));
      const summary = await owner.summary("owner");
      if (summary.kind !== "summary") throw new Error(JSON.stringify(summary));
      expect(summary.tallies.reduce((sum, row) => sum + row.count, 0)).toBe(30);
      for (const receipt of await Promise.all(observed))
        expect(receipt).toEqual({
          kind: "stored",
          duplicate: false,
          events: 1,
        });
      const list = await owner.runs("owner");
      if (list.kind !== "runs") throw new Error(JSON.stringify(list));
      expect(list.items).toMatchObject([{ events: 30, batches: 1 }]);

      // A server that stops keeps the Spans that were still waiting.
      const last = recorder.observe(wal);
      await recorder.close();
      expect(await last).toMatchObject({ kind: "stored" });
    });

    it("counts the server's own run over a window, and nothing of another run", async () => {
      const { recorder, owner } = open();
      const handler = (
        duration_ms: number,
        outcome: "completed" | "failed" = "completed",
      ) => ({ stage: "handler", start_ms: 1, duration_ms, outcome }) as const;
      expect(await recorder.observe(handler(2))).toMatchObject({
        kind: "stored",
      });
      expect(await recorder.observe(handler(30))).toMatchObject({
        kind: "stored",
      });
      expect(await recorder.observe({ ...wal, duration_ms: 3 })).toMatchObject({
        kind: "stored",
      });
      expect(await recorder.observe(handler(1, "failed"))).toMatchObject({
        kind: "stored",
      });
      // Another run's Spans are in the same database and are not this run's.
      const { batch, payload } = cli();
      await owner.ingest("owner", () =>
        JSON.stringify(batch([payload(1, 500), payload(2, 600)])),
      );
      const summary = await owner.summary("owner");
      if (summary.kind !== "summary") throw new Error(JSON.stringify(summary));
      expect(summary.tallies.reduce((sum, row) => sum + row.count, 0)).toBe(4);
      expect(summary.slowTotal).toBe(2);
      expect(summary.slow.map((row) => row.duration_ms)).toEqual([30, 1]);
      const profiler = buildProfiler(recorder.runId, summary);
      expect(profiler?.finished).toBe(4);
      expect(profiler?.stages.map((row) => row.key)).toEqual([
        "handler",
        "wal.commit",
      ]);
      expect(profiler?.histogram.counts[1]).toBe(2);

      // Five minutes on, the same Spans are out of the default window and in a longer one.
      now = start + 400_000;
      const later = await owner.summary("owner");
      expect(later).toMatchObject({
        kind: "summary",
        tallies: [],
        slowTotal: 0,
      });
      const longer = await owner.summary("owner", 600_000);
      if (longer.kind !== "summary") throw new Error(JSON.stringify(longer));
      expect(longer.tallies.reduce((sum, row) => sum + row.count, 0)).toBe(4);
    });

    it("lists the Spans that matter most, the slow and failed first, then the newest", async () => {
      const { recorder, owner } = open();
      const handler = (
        duration_ms: number,
        outcome: "completed" | "failed" = "completed",
      ) => ({ stage: "handler", start_ms: 1, duration_ms, outcome }) as const;
      for (const span of [
        handler(2),
        handler(40),
        handler(2),
        handler(1, "failed"),
        handler(2),
        handler(3),
      ])
        expect(await recorder.observe(span)).toMatchObject({ kind: "stored" });
      const recent = await owner.recent("owner", 3);
      if (recent.kind !== "recent") throw new Error(JSON.stringify(recent));
      expect(recent.total).toBe(6);
      // The two that matter, and the newest ordinary one, newest first.
      expect(recent.spans.map((row) => [row.duration_ms, row.outcome])).toEqual(
        [
          [3, "completed"],
          [1, "failed"],
          [40, "completed"],
        ],
      );
      expect(buildProfilerSample(recorder.runId, recent)?.total_recent).toBe(6);
      const all = await owner.recent("owner");
      expect(all).toMatchObject({ kind: "recent", total: 6 });
    });

    it("asks the same owner check for a summary and for recent Spans, and refuses a bad window or limit", async () => {
      const { recorder, owner } = open();
      expect(await recorder.observe(wal)).toMatchObject({ kind: "stored" });
      for (const credential of [
        "access-token",
        "expired",
        "revoked",
        "trace",
      ] as const) {
        expect(await owner.summary(credential)).toEqual({ kind: "denied" });
        expect(await owner.summary(credential, "bad window")).toEqual({
          kind: "denied",
        });
        expect(await owner.recent(credential)).toEqual({ kind: "denied" });
        expect(await owner.recent(credential, -1)).toEqual({ kind: "denied" });
      }
      for (const window of [
        999,
        0,
        -1,
        1.5,
        Number.NaN,
        recordingLimits.retentionMs + 1,
        "300000",
        null,
      ])
        expect(await owner.summary("owner", window), String(window)).toEqual({
          kind: "invalid_read",
        });
      for (const limit of [0, -1, 1.5, 33, Number.NaN, "3", null])
        expect(await owner.recent("owner", limit), String(limit)).toEqual({
          kind: "invalid_read",
        });
      expect(await owner.recent("owner", 32, 999)).toEqual({
        kind: "invalid_read",
      });
      expect(
        await owner.summary("owner", recordingLimits.retentionMs),
      ).toMatchObject({ kind: "summary" });
      expect(await owner.recent("owner", 32)).toMatchObject({ kind: "recent" });
      // A Session that stopped being the owner's while the read was queued gets nothing.
      let admitted = true;
      const session = recorder.owner(() =>
        admitted ? "current-owner-session" : "denied",
      );
      const inFlight = session.summary("server-verified request");
      admitted = false;
      expect(await inFlight).toEqual({ kind: "denied" });
      admitted = true;
      const second = session.recent("server-verified request");
      admitted = false;
      expect(await second).toEqual({ kind: "denied" });
    });

    it("reports the recorder's loss counters in the summary", async () => {
      const { recorder, owner } = open();
      expect(await recorder.observe(wal)).toMatchObject({ kind: "stored" });
      const { batch, payload } = cli();
      await owner.ingest("owner", () => JSON.stringify(batch([payload(1)])));
      await owner.ingest("owner", () =>
        JSON.stringify(batch([payload(2), { ...payload(1), duration_ms: 9 }])),
      );
      const summary = await owner.summary("owner");
      expect(summary).toMatchObject({
        kind: "summary",
        loss: { dropped_batches: 1, dropped_events: 2 },
      });
    });

    it("refuses content and added Engine fields before a run can be published", async () => {
      const { owner } = open();
      const { run, batch, payload } = cli();
      for (const extra of [
        { task_id: trace },
        { title: "secret" },
        { sql: "SELECT private" },
        { path: "/example/private" },
        { credential: "secret" },
      ]) {
        expect(
          await owner.ingest("owner", () =>
            JSON.stringify(batch([{ ...payload(1), ...extra }])),
          ),
        ).toEqual({ kind: "invalid_batch" });
      }
      const nested = {
        ...payload(1),
        metadata: { busy_count: null, sql: "SELECT private" },
      };
      expect(
        await owner.ingest("owner", () => JSON.stringify(batch([nested]))),
      ).toEqual({ kind: "invalid_batch" });
      const forged = { ...run, engine };
      expect(
        await owner.ingest("owner", () =>
          JSON.stringify({ ...batch([payload(1)]), run: forged }),
        ),
      ).toEqual({ kind: "invalid_batch" });
      const server = { ...run, app: "server" };
      expect(
        await owner.ingest("owner", () =>
          JSON.stringify({
            ...batch([{ ...payload(1), process_role: "server" }]),
            run: server,
          }),
        ),
      ).toEqual({ kind: "invalid_batch" });
      expect(await owner.runs("owner")).toMatchObject({ runs: [] });
    });

    it("enforces wire bytes, event count and queue slots before publication", async () => {
      const { owner } = open({
        limits: { batchBytes: 2048, batchEvents: 1, pendingBatches: 1 },
      });
      const { batch, payload } = cli();
      const text = JSON.stringify(batch([payload(1)]));
      expect(await owner.ingest("owner", () => text.padEnd(2049, " "))).toEqual(
        {
          kind: "invalid_batch",
        },
      );
      expect(
        await owner.ingest("owner", () =>
          JSON.stringify(batch([payload(1), payload(2)])),
        ),
      ).toEqual({ kind: "invalid_batch" });
      const first = owner.ingest("owner", () => text);
      const second = owner.ingest("owner", () =>
        JSON.stringify(batch([payload(2)])),
      );
      expect(await second).toEqual({ kind: "queue_full" });
      expect(await first).toMatchObject({
        kind: "stored",
        duplicate: false,
        events: 1,
      });
      expect(await owner.runs("owner")).toMatchObject({
        loss: { dropped_batches: 1, dropped_events: 1 },
      });
    });

    it("applies the byte reservation to the encoded request", async () => {
      const { owner } = open({ limits: { queueBytes: 500 } });
      const { batch, payload } = cli();
      expect(
        await owner.ingest("owner", () => JSON.stringify(batch([payload(1)]))),
      ).toEqual({ kind: "queue_full" });
      expect(await owner.runs("owner")).toMatchObject({ runs: [] });
    });

    it("evicts oldest batches, keeps coverage marks and hides expired records", async () => {
      const { recorder, owner } = open({
        limits: { batches: 1, retentionMs: 100 },
      });
      const a = cli();
      const b = cli();
      await owner.ingest("owner", () =>
        JSON.stringify(a.batch([a.payload(1)])),
      );
      now++;
      await owner.ingest("owner", () =>
        JSON.stringify(b.batch([b.payload(1)])),
      );
      expect(await owner.read("owner", a.run.run_id)).toMatchObject({
        kind: "page",
        events: [],
        run: { admission: { incomplete: true } },
      });
      expect(await owner.runs("owner")).toMatchObject({
        loss: { capacity_events: 1 },
      });
      now += 101;
      expect(await owner.read("owner", b.run.run_id)).toEqual({
        kind: "missing",
      });
      expect(await owner.runs("owner")).toMatchObject({ runs: [] });
      await recorder.close();
      const reopened = open({ limits: { retentionMs: 100 } }).owner;
      expect(await reopened.read("owner", b.run.run_id)).toEqual({
        kind: "missing",
      });
    });

    it("limits known runs and app row charges transactionally", async () => {
      for (const limits of [{ knownRuns: 1 }, { appBytes: 15_000 }]) {
        const { recorder, owner } = open({ limits });
        const a = cli();
        const b = cli();
        const result = await owner.ingest("owner", () =>
          JSON.stringify(a.batch([a.payload(1)])),
        );
        expect(result).toMatchObject({ kind: "stored" });
        const second = await owner.ingest("owner", () =>
          JSON.stringify(b.batch([b.payload(1)])),
        );
        expect(second).toEqual({ kind: "capacity" });
        expect(await owner.read("owner", b.run.run_id)).toEqual({
          kind: "missing",
        });
        expect(await owner.read("owner", a.run.run_id)).toMatchObject({
          events: [expect.objectContaining({ sequence: 1 })],
        });
        await recorder.close();
        now += recordingLimits.retentionMs + 1;
      }
    });

    it("rolls back a transaction that would exceed the physical file ceiling", async () => {
      const { owner } = open({ limits: { totalBytes: 160_000 } });
      const { batch, payload, run } = cli();
      expect(
        await owner.ingest("owner", () =>
          JSON.stringify(
            batch(Array.from({ length: 20 }, (_, i) => payload(i + 1))),
          ),
        ),
      ).toEqual({ kind: "capacity" });
      expect(await owner.read("owner", run.run_id)).toEqual({
        kind: "missing",
      });
      expect(await owner.runs("owner")).toMatchObject({
        loss: { capacity_events: 20 },
      });
    });

    it("hides stale events and refuses their cursor while a Writer prevents deletion", async () => {
      const { owner } = open({ limits: { retentionMs: 100 } });
      const { batch, payload, run } = cli();
      await owner.ingest("owner", () => JSON.stringify(batch([payload(1)])));
      now += 80;
      const last = payload(2);
      await owner.ingest("owner", () => JSON.stringify(batch([last])));
      const first = await owner.read("owner", run.run_id);
      if (first.kind !== "page" || first.next === null)
        throw new Error("Missing cursor");
      const holder = new Worker(entry, { workerData: { kind: "hold", path } });
      const released = once(holder, "exit");
      try {
        expect(await once(holder, "message")).toEqual(["held"]);
        now += 21;
        expect(await owner.read("owner", run.run_id)).toMatchObject({
          events: [last],
          next: null,
          run: { admission: { incomplete: true } },
        });
        expect(await owner.read("owner", run.run_id, first.next)).toEqual({
          kind: "expired_cursor",
        });
      } finally {
        holder.postMessage("release");
        await released;
      }
    });

    it("refuses a foreign database without changing its files or their modes", async () => {
      mkdirSync(directory, { mode: 0o700 });
      writeFileSync(path, "foreign marker", { mode: 0o600 });
      const side = `${path}-wal`;
      writeFileSync(side, "foreign sidecar", { mode: 0o600 });
      const { recorder, owner } = open();
      expect(await owner.runs("owner")).toEqual({ kind: "unavailable" });
      expect(recorder.status().reason).toBe("foreign_database");
      expect(readFileSync(path, "utf8")).toBe("foreign marker");
      expect(readFileSync(side, "utf8")).toBe("foreign sidecar");
      expect(readdirSync(directory).sort()).toEqual([
        "recordings.db",
        "recordings.db-wal",
      ]);
      expect(lstatSync(path).mode & 0o777).toBe(0o600);
    });

    it("refuses a non-private file and preserves the original mode and contents", async () => {
      mkdirSync(directory, { mode: 0o700 });
      writeFileSync(path, "unsafe marker", { mode: 0o644 });
      const { recorder, owner } = open();
      expect(await owner.runs("owner")).toEqual({ kind: "unavailable" });
      expect(recorder.status().reason).toBe("unsafe_files");
      expect(lstatSync(path).mode & 0o777).toBe(0o644);
      expect(readFileSync(path, "utf8")).toBe("unsafe marker");
    });

    it("refuses a foreign catalog committed in WAL without modifying the named files", async () => {
      const { recorder } = open();
      expect(await recorder.observe(wal)).toMatchObject({ kind: "stored" });
      await recorder.close();
      const holder = new Worker(entry, {
        workerData: { kind: "foreign-catalog", path },
      });
      const released = once(holder, "exit");
      try {
        expect(await once(holder, "message")).toEqual(["held"]);
        const names = [
          "recordings.db",
          "recordings.db-shm",
          "recordings.db-wal",
        ];
        const bytes = names.map((name) => readFileSync(join(directory, name)));
        const reopening = open();
        expect(await reopening.owner.runs("owner")).toEqual({
          kind: "unavailable",
        });
        expect(reopening.recorder.status().reason).toBe("foreign_database");
        expect(readdirSync(directory).sort()).toEqual(names);
        expect(
          names.map((name) => readFileSync(join(directory, name))),
        ).toEqual(bytes);
      } finally {
        holder.postMessage("release");
        await released;
      }
    });

    it("requires the worker's verified Engine pair before opening a file", async () => {
      const { recorder, owner } = open({
        engine: { ...engine, version: "1.0.0" },
      });
      expect(await owner.runs("owner")).toEqual({ kind: "unavailable" });
      expect(recorder.status().reason).toBe("engine_mismatch");
      expect(readdirSync(root)).toEqual([]);
    });

    it("keeps a Task result unchanged when the recorder is locked or cannot start", async () => {
      const { recorder } = open();
      expect(await recorder.observe(wal)).toMatchObject({ kind: "stored" });
      for (const file of [path, `${path}-wal`, `${path}-shm`]) {
        expect(lstatSync(file).mode & 0o777).toBe(0o600);
      }
      expect(lstatSync(directory).mode & 0o777).toBe(0o700);
      const holder = new Worker(entry, { workerData: { kind: "hold", path } });
      const released = once(holder, "exit");
      try {
        expect(await once(holder, "message")).toEqual(["held"]);
        let receipt: ReturnType<typeof recorder.observe> | undefined;
        const task = measureSpan(
          () => ({ version: 8, status: "done" }),
          () => {
            receipt = recorder.observe(wal);
            throw new Error("simulated observer failure");
          },
        );
        expect(task).toEqual({ version: 8, status: "done" });
        expect(await receipt).toEqual({ kind: "unavailable" });
      } finally {
        holder.postMessage("release");
        await released;
      }
      expect(await recorder.observe(wal)).toMatchObject({ kind: "stored" });
      const broken = open({}, new URL("./fixtures/absent.ts", import.meta.url));
      expect(await broken.recorder.observe(wal)).toEqual({
        kind: "unavailable",
      });
    });

    it("retains the admitted Trace and request and action joins across separate Spans", async () => {
      const { recorder, owner } = open();
      const request = "c1000000-0000-4000-8000-000000000003";
      const joins = readTraceJoins(
        new Headers({
          "X-Todo-Trace": trace,
          "X-Todo-Request": request,
          "X-Todo-Action": action,
        }),
      );
      expect(
        await recorder.observe({ ...wal, stage: "wal.begin" }, joins),
      ).toMatchObject({ kind: "stored" });
      expect(await recorder.observe(wal, joins)).toMatchObject({
        kind: "stored",
      });
      const listing = await owner.runs("owner");
      if (listing.kind !== "runs" || !listing.runs[0])
        throw new Error("Missing server run");
      const { run_id } = listing.runs[0];
      const first = await owner.read("owner", run_id);
      if (first.kind !== "page" || first.next === null)
        throw new Error("Missing next page");
      const second = await owner.read("owner", run_id, first.next);
      if (second.kind !== "page") throw new Error("Missing second page");
      const fields = {
        trace_id: trace,
        request_id: request,
        action_id: action,
      };
      expect(first.events).toMatchObject([
        { ...fields, stage: "wal.begin", sequence: 1 },
      ]);
      expect(second.events).toMatchObject([
        { ...fields, stage: "wal.commit", sequence: 2 },
      ]);
      expect(first.events[0]?.span_id).not.toBe(second.events[0]?.span_id);
    });

    it("supports dryRun, show with recoveredThrough, compare, and ownerPermit checks in worker", async () => {
      const comparison = {
        fixture_hash: "1".repeat(64),
        script_hash: "2".repeat(64),
        environment_hash: "3".repeat(64),
        configuration: "release" as const,
        render_stage: "presented_frame" as const,
        concurrency: 2,
      };
      const compareContract = "c".repeat(64);
      const makeActionRun = (build_id: string) => {
        const base = cli();
        const run = {
          ...base.run,
          build_id,
          contract_id: compareContract,
          comparison,
        };
        const startEvent = {
          schema_version: 1,
          run_id: run.run_id,
          process_role: "cli",
          build_id,
          contract_id: compareContract,
          category: { inventory_id: "C02", subtype: "list" },
          mode: "terminal",
          input_kind: "command",
          workload: "warm",
          sequence: 1,
          monotonic_ms: 10,
          clock_unit: "ms",
          trace_id: trace,
          span_id: randomUUID(),
          action_id: action,
          name: "ui.input.observed",
        };
        const commitEvent = {
          ...startEvent,
          sequence: 2,
          monotonic_ms: 25,
          span_id: randomUUID(),
          name: "ui.result.committed",
          duration_ms: 15,
          outcome: "completed",
          render_stage: "layout_complete",
          correct: true,
        };
        return {
          run,
          batch: {
            schema_version: 1,
            batch_id: randomUUID(),
            run,
            events: [startEvent, commitEvent],
          },
        };
      };

      const { recorder, owner } = open();
      const first = makeActionRun("aaaa1111");
      const second = makeActionRun("bbbb2222");

      expect(
        await owner.ingest("owner", () => JSON.stringify(first.batch), {
          dryRun: true,
        }),
      ).toMatchObject({
        kind: "validated",
        duplicate: false,
        events: 2,
        status: { batches: 0 },
      });
      expect(await owner.show("owner", first.run.run_id)).toEqual({
        kind: "missing",
      });

      expect(
        await owner.ingest("owner", () => JSON.stringify(first.batch)),
      ).toMatchObject({ kind: "stored", events: 2 });
      expect(
        await owner.ingest("owner", () => JSON.stringify(second.batch)),
      ).toMatchObject({ kind: "stored", events: 2 });

      expect(await owner.show("owner", first.run.run_id)).toMatchObject({
        kind: "show",
        recovery_uncertain: false,
        summary: [{ completed_samples: 1, evidence: "sparse" }],
      });
      expect(
        await owner.compare("owner", first.run.run_id, second.run.run_id),
      ).toMatchObject({
        kind: "compare",
        comparable: true,
      });

      await recorder.close();
      const reopened = open();
      expect(
        await reopened.owner.show("owner", first.run.run_id),
      ).toMatchObject({
        kind: "show",
        recovery_uncertain: true,
        summary: [{ evidence: "incomplete" }],
      });

      let admitted = true;
      const session = reopened.recorder.owner(() =>
        admitted ? "current-owner-session" : "denied",
      );
      const pendingShow = session.show("owner", first.run.run_id);
      admitted = false;
      expect(await pendingShow).toEqual({ kind: "denied" });
      const pendingCompare = session.compare(
        "owner",
        first.run.run_id,
        second.run.run_id,
      );
      expect(await pendingCompare).toEqual({ kind: "denied" });
    });

    it("paginates runs, keeps empty incomplete export deterministic, paginates multi-batch reads, fast-fails compare, and skips dryRun conflict mutations", async () => {
      const { owner } = open();
      const comparison = {
        fixture_hash: "1".repeat(64),
        script_hash: "2".repeat(64),
        environment_hash: "3".repeat(64),
        configuration: "release" as const,
        render_stage: "presented_frame" as const,
        concurrency: 4,
      };

      const dryRun = cli();
      expect(
        await owner.ingest("owner", () =>
          JSON.stringify(dryRun.batch([dryRun.payload(1)])),
        ),
      ).toMatchObject({ kind: "stored", events: 1 });
      expect(
        await owner.ingest(
          "owner",
          () =>
            JSON.stringify(
              dryRun.batch([{ ...dryRun.payload(1), duration_ms: 9 }]),
            ),
          { dryRun: true },
        ),
      ).toMatchObject({ kind: "sequence_conflict" });
      expect(await owner.show("owner", dryRun.run.run_id)).toMatchObject({
        kind: "show",
        run: {
          admission: {
            incomplete: false,
            refused_batches: 0,
            unadmitted_events: 0,
          },
        },
        status: { loss: { dropped_batches: 0, dropped_events: 0 } },
      });

      const compareContract = "c".repeat(64);
      const emptyRun = {
        ...cli().run,
        contract_id: compareContract,
        comparison,
        admission: { ...emptyRecordingAdmission(), incomplete: true },
      };
      expect(
        await owner.ingest("owner", () =>
          JSON.stringify({
            schema_version: 1,
            batch_id: randomUUID(),
            run: emptyRun,
            events: [],
          }),
        ),
      ).toMatchObject({ kind: "stored", events: 0 });
      const readEmptyA = await owner.read("owner", emptyRun.run_id);
      const readEmptyB = await owner.read("owner", emptyRun.run_id);
      expect(readEmptyA).toEqual({
        kind: "page",
        run: expect.objectContaining({
          run_id: emptyRun.run_id,
          admission: expect.objectContaining({ incomplete: true }),
        }),
        batch_id: emptyRun.run_id,
        events: [],
        next: null,
        status: expect.objectContaining({ batches: 1 }),
      });
      expect(readEmptyB).toEqual(readEmptyA);

      const multi = cli();
      const multiRun = {
        ...multi.run,
        contract_id: compareContract,
        comparison,
      };
      const batchOneId = randomUUID();
      const batchTwoId = randomUUID();
      await owner.ingest("owner", () =>
        JSON.stringify({
          schema_version: 1,
          batch_id: batchOneId,
          run: multiRun,
          events: [{ ...multi.payload(1), contract_id: compareContract }],
        }),
      );
      await owner.ingest("owner", () =>
        JSON.stringify({
          schema_version: 1,
          batch_id: batchTwoId,
          run: multiRun,
          events: [{ ...multi.payload(2), contract_id: compareContract }],
        }),
      );
      const page1 = await owner.read("owner", multiRun.run_id);
      expect(page1).toMatchObject({
        kind: "page",
        batch_id: batchOneId,
        events: [{ sequence: 1 }],
        next: expect.any(Number),
      });
      if (page1.kind !== "page" || page1.next === null) {
        throw new Error("Expected page 1 with non-null next cursor");
      }
      const page2 = await owner.read("owner", multiRun.run_id, page1.next);
      expect(page2).toMatchObject({
        kind: "page",
        batch_id: batchTwoId,
        events: [{ sequence: 2 }],
        next: null,
      });

      const listAll = await owner.runs("owner", 0);
      expect(listAll).toMatchObject({ kind: "runs", next: null });
      if (listAll.kind !== "runs") throw new Error("Expected runs list");
      expect(listAll.items).toHaveLength(3);
      const listOffset = await owner.runs("owner", 1);
      if (listOffset.kind !== "runs") throw new Error("Expected runs list");
      expect(listOffset.items).toEqual(listAll.items.slice(1));
      const listPast = await owner.runs("owner", 3);
      expect(listPast).toMatchObject({ kind: "runs", items: [], next: null });

      const macosRun = {
        run_id: randomUUID(),
        app: "macos",
        build_id: build,
        contract_id: compareContract,
        comparison,
      };
      await owner.ingest("owner", () =>
        JSON.stringify({
          schema_version: 1,
          batch_id: randomUUID(),
          run: macosRun,
          events: [
            {
              ...multi.payload(1),
              run_id: macosRun.run_id,
              process_role: "macos",
              contract_id: compareContract,
            },
          ],
        }),
      );
      const mismatchRun = {
        ...cli().run,
        contract_id: compareContract,
        comparison: { ...comparison, fixture_hash: "9".repeat(64) },
      };
      await owner.ingest("owner", () =>
        JSON.stringify({
          schema_version: 1,
          batch_id: randomUUID(),
          run: mismatchRun,
          events: [
            {
              ...multi.payload(1),
              run_id: mismatchRun.run_id,
              contract_id: compareContract,
            },
          ],
        }),
      );

      expect(
        await owner.compare("owner", randomUUID(), multiRun.run_id),
      ).toEqual({ kind: "missing" });
      expect(
        await owner.compare("owner", dryRun.run.run_id, multiRun.run_id),
      ).toEqual({ kind: "incomparable", reason: "missing_comparison" });
      expect(
        await owner.compare("owner", emptyRun.run_id, multiRun.run_id),
      ).toEqual({ kind: "incomparable", reason: "incomplete_run" });
      expect(
        await owner.compare("owner", multiRun.run_id, macosRun.run_id),
      ).toEqual({ kind: "incomparable", reason: "app_mismatch" });
      expect(
        await owner.compare("owner", multiRun.run_id, mismatchRun.run_id),
      ).toEqual({ kind: "incomparable", reason: "fixture_mismatch" });
    });
  },
);
