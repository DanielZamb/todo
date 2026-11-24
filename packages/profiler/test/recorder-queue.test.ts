import { afterEach, expect, it, vi } from "@effect/vitest";
import { Schema } from "effect";
import {
  type RecordingLimits,
  recordingLimits,
} from "../src/recorder/metadata.ts";
import {
  type RecorderCommand,
  type RecorderRequest,
  type WorkerBoot,
  type WorkerReply,
  workerKind,
} from "../src/recorder/protocol.ts";
import {
  RecorderQueue,
  type RecorderWorkerLike,
} from "../src/recorder/queue.ts";
import { emptyRecordingAdmission } from "../src/recording-schemas.ts";
import { DiagnosticRunId } from "../src/vocabulary.ts";

const runId = Schema.decodeUnknownSync(DiagnosticRunId)(
  "11111111-1111-4111-8111-111111111111",
);
const batchId = Schema.decodeUnknownSync(DiagnosticRunId)(
  "22222222-2222-4222-8222-222222222222",
);
const engine = {
  version: "3.54.1",
  sourceId: `2026-10-16 14:45:20 ${"e".repeat(64)}`,
};

class FakeWorker implements RecorderWorkerLike {
  readonly listeners = new Map<string, Set<(arg: unknown) => void>>();
  readonly posted: RecorderRequest[] = [];
  refs = 0;
  terminated = false;

  on(event: "message", listener: (message: WorkerReply) => void): unknown;
  on(event: "error", listener: () => void): unknown;
  on(event: "exit", listener: () => void): unknown;
  on(
    event: string,
    listener: ((message: WorkerReply) => void) | (() => void),
  ): void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as (arg: unknown) => void);
  }

  emit(event: "message" | "error" | "exit", payload?: unknown) {
    for (const listener of this.listeners.get(event) ?? []) {
      listener(payload);
    }
  }

  reply(reply: WorkerReply) {
    this.emit("message", reply);
  }

  postMessage(message: RecorderRequest) {
    this.posted.push(message);
    if (message.command.kind === "close") {
      queueMicrotask(() =>
        this.reply({
          kind: "reply",
          id: message.id,
          result: { kind: "closed" },
        }),
      );
    }
  }

  ref() {
    this.refs++;
  }

  unref() {
    this.refs = Math.max(0, this.refs - 1);
  }

  async terminate() {
    this.terminated = true;
    return 0;
  }
}

function makeBatch(eventsCount = 1) {
  return {
    schema_version: 1 as const,
    batch_id: batchId,
    run: {
      run_id: runId,
      app: "server" as const,
      build_id: "a".repeat(64),
      contract_id: "b".repeat(64),
      admission: emptyRecordingAdmission(),
    },
    events: Array.from({ length: eventsCount }, (_, index) => ({
      schema_version: 1 as const,
      run_id: runId,
      process_role: "server" as const,
      build_id: "a".repeat(64),
      contract_id: "b".repeat(64),
      mode: "headless" as const,
      input_kind: "background" as const,
      workload: "unknown" as const,
      category: {
        inventory_id: "unknown" as const,
        subtype: "unknown" as const,
      },
      sequence: index + 1,
      monotonic_ms: index,
      clock_unit: "ms" as const,
      trace_id: "33333333-3333-4333-8333-333333333333",
      span_id: "44444444-4444-4444-8444-444444444444",
      name: "span.finished" as const,
      stage: "entry" as const,
      duration_ms: 5,
      outcome: "completed" as const,
    })),
  };
}

const storedReceipt = {
  kind: "stored" as const,
  duplicate: false,
  events: 1,
  admission: emptyRecordingAdmission(),
  status: {
    bytes: 4096,
    queued_bytes: 0,
    batches: 1,
    loss: {
      dropped_batches: 0,
      dropped_events: 0,
      expired_events: 0,
      capacity_events: 0,
      storage_failures: 0,
      duplicate_batches: 0,
      admission_bytes: 4096,
    },
    admission_bytes: 4096,
  },
};

function setupQueue(limitOverrides: Partial<RecordingLimits> = {}) {
  vi.useFakeTimers();
  let monotonicMs = 1_000;
  let wallMs = 1_700_000_000_000;
  const workers: FakeWorker[] = [];
  const boots: WorkerBoot[] = [];
  const queue = new RecorderQueue(
    new URL("file:///worker.ts"),
    {
      kind: workerKind,
      taskDatabase: "/tmp/todo.db",
      engine,
      limits: { ...recordingLimits, ...limitOverrides },
    },
    () => wallMs,
    {
      createWorker: (_entry, boot) => {
        boots.push(boot);
        const w = new FakeWorker();
        workers.push(w);
        return w;
      },
      monotonic: () => monotonicMs,
    },
  );
  const advance = (ms: number) => {
    monotonicMs += ms;
    wallMs += ms;
    vi.advanceTimersByTime(ms);
  };
  const currentWorker = () => {
    const w = workers.at(-1);
    if (!w) throw new Error("Expected worker");
    return w;
  };
  return { queue, workers, boots, currentWorker, advance };
}

afterEach(() => {
  vi.useRealTimers();
});

it("enforces pendingBatches and queueBytes bounds under burst load without blocking, draining queued_bytes cleanly", async () => {
  const { queue, currentWorker } = setupQueue({ pendingBatches: 3 });
  const w = currentWorker();
  w.reply({ kind: "ready" });

  const cmd = (n: number): RecorderCommand => ({
    kind: "ingest",
    batch: makeBatch(n) as never,
  });

  // 1 active + 2 queued fills pendingBatches = 3; 4th overflows immediately with queue_full.
  const p1 = queue.submit(cmd(2));
  const p2 = queue.submit(cmd(3));
  const p3 = queue.submit(cmd(4));
  const overflow = await queue.submit(cmd(5));
  expect(overflow).toEqual({ kind: "queue_full" });
  expect(queue.status()).toMatchObject({
    condition: "ready",
    dropped_batches: 1,
    dropped_events: 5,
  });
  expect(queue.status().queued_bytes).toBeGreaterThan(0);

  // Drain the 3 admitted calls in FIFO order and confirm queued_bytes returns to 0.
  for (const [index, pending] of [p1, p2, p3].entries()) {
    const req = w.posted[index];
    expect(req).toBeDefined();
    if (!req) throw new Error("Missing posted request");
    w.reply({ kind: "reply", id: req.id, result: storedReceipt });
    expect(await pending).toEqual(storedReceipt);
  }
  expect(queue.status().queued_bytes).toBe(0);

  // Byte bound overflow: tiny queueBytes rejects the first call synchronously without enqueueing.
  const tight = setupQueue({ queueBytes: 512 });
  tight.currentWorker().reply({ kind: "ready" });
  expect(await tight.queue.submit(cmd(1))).toEqual({ kind: "queue_full" });
  expect(tight.queue.status()).toMatchObject({
    queued_bytes: 0,
    dropped_batches: 1,
    dropped_events: 1,
  });

  await queue.close();
  await tight.queue.close();
});

it("keeps timedOutActive byte charge and slot reservation until late reply arrives without double-counting", async () => {
  const { queue, currentWorker, advance } = setupQueue({ pendingBatches: 2 });
  const w = currentWorker();
  w.reply({ kind: "ready" });

  const cmd: RecorderCommand = { kind: "ingest", batch: makeBatch(1) as never };

  // Queue a read blocker first, queue ingest at +100ms (deadline = +5100ms),
  // settle the read at +3100ms so ingest dispatches late (only 2000ms left before deadline).
  const blocker = queue.submit({ kind: "runs", offset: 0 });
  const blockerReq = w.posted[0];
  if (!blockerReq) throw new Error("Expected blocker request");
  const bytesWithBlocker = queue.status().queued_bytes;

  advance(100);
  const activeTimedOut = queue.submit(cmd);
  const bytesWithOne = queue.status().queued_bytes - bytesWithBlocker;
  expect(bytesWithOne).toBeGreaterThan(0);

  advance(3_000);
  w.reply({
    kind: "reply",
    id: blockerReq.id,
    result: {
      kind: "runs",
      runs: [],
      items: [],
      next: null,
      loss: storedReceipt.status.loss,
      status: storedReceipt.status,
    },
  });
  await blocker;
  expect(queue.status().queued_bytes).toBe(bytesWithOne);

  // At +2000ms after ingest dispatch, deadline fires while elapsed active time is only 2000ms (< 5000ms).
  advance(2_000);
  expect(await activeTimedOut).toEqual({ kind: "deadline" });
  expect(queue.status().queued_bytes).toBe(bytesWithOne);
  expect(queue.status()).toMatchObject({
    dropped_batches: 1,
    dropped_events: 1,
  });

  // 1 timedOutActive + 1 queued ingest fills pendingBatches = 2; third overflows strictly on slot count.
  const second = queue.submit(cmd);
  expect(await queue.submit(cmd)).toEqual({ kind: "queue_full" });
  expect(queue.status()).toMatchObject({
    dropped_batches: 2,
    dropped_events: 2,
  });

  // Late reply for timedOutActive frees its byte reservation and dispatches second without double subtract.
  const firstIngestReq = w.posted[1];
  if (!firstIngestReq) throw new Error("Expected active request");
  w.reply({ kind: "reply", id: firstIngestReq.id, result: storedReceipt });
  expect(queue.status().queued_bytes).toBe(bytesWithOne);

  const secondReq = w.posted[2];
  if (!secondReq) throw new Error("Expected dispatched second request");
  w.reply({ kind: "reply", id: secondReq.id, result: storedReceipt });
  expect(await second).toEqual(storedReceipt);
  expect(queue.status().queued_bytes).toBe(0);

  await queue.close();
});

it("gates predicted work at 5000ms and expires stale service-time samples at 60s without restamping", async () => {
  const { queue, currentWorker, advance } = setupQueue();
  const w = currentWorker();
  w.reply({ kind: "ready" });

  const cmd: RecorderCommand = { kind: "ingest", batch: makeBatch(1) as never };
  const slowCall = queue.submit(cmd);
  advance(3_400); // 1.5 * 3400 = 5100ms estimate -> next ingest predicts > 5000ms!
  const req1 = w.posted[0];
  if (!req1) throw new Error("Expected req1");
  w.reply({ kind: "reply", id: req1.id, result: storedReceipt });
  expect(await slowCall).toEqual(storedReceipt);

  // Predicted > 5000ms immediately returns queue_full.
  expect(await queue.submit(cmd)).toEqual({ kind: "queue_full" });
  expect(queue.status().dropped_batches).toBe(1);

  // Run fast reads at +30s: must NOT restamp the 3400ms ingest sample!
  advance(30_000);
  const runsCall = queue.submit({ kind: "runs", offset: 0 });
  const runsReq = w.posted[1];
  if (!runsReq) throw new Error("Expected runs request");
  w.reply({
    kind: "reply",
    id: runsReq.id,
    result: {
      kind: "runs",
      runs: [],
      items: [],
      next: null,
      loss: storedReceipt.status.loss,
      status: storedReceipt.status,
    },
  });
  await runsCall;
  // At +30s (< 60s from original completion), ingest is still gated.
  expect(await queue.submit(cmd)).toEqual({ kind: "queue_full" });

  // Advance past 60s from slowCall completion (total +31s -> 61s): sample expires and ingest succeeds.
  advance(31_000);
  const recovered = queue.submit(cmd);
  const req2 = w.posted[2];
  if (!req2) throw new Error("Expected req2");
  w.reply({ kind: "reply", id: req2.id, result: storedReceipt });
  expect(await recovered).toEqual(storedReceipt);

  await queue.close();
});

it("does not count dryRun ingests or read commands as dropped data", async () => {
  const { queue, currentWorker } = setupQueue({ queueBytes: 300 });
  currentWorker().reply({ kind: "ready" });

  expect(
    await queue.submit({
      kind: "ingest",
      dryRun: true,
      batch: makeBatch(3) as never,
    }),
  ).toEqual({ kind: "queue_full" });
  expect(await queue.submit({ kind: "runs", offset: 0 })).toEqual({
    kind: "queue_full",
  });
  expect(queue.status()).toMatchObject({
    dropped_batches: 0,
    dropped_events: 0,
  });

  await queue.close();
});

it("retires worker on 10s inactivity watchdog or error and respawns after 60s backoff", async () => {
  const { queue, workers, currentWorker, advance } = setupQueue();
  const w1 = currentWorker();
  w1.reply({ kind: "ready" });

  // Stall active call past 10s (deadline fires at 5s, inactivity retires worker at 10s).
  const p = queue.submit({ kind: "ingest", batch: makeBatch(1) as never });
  advance(5_000);
  expect(await p).toEqual({ kind: "deadline" });
  advance(5_000);
  expect(w1.terminated).toBe(true);
  expect(queue.status()).toMatchObject({
    condition: "unavailable",
    reason: "open_failed",
    failures: 1,
    queued_bytes: 0,
  });

  // New ingest while unavailable fails immediately and records drop.
  expect(
    await queue.submit({ kind: "ingest", batch: makeBatch(2) as never }),
  ).toEqual({ kind: "unavailable" });
  expect(queue.status()).toMatchObject({
    dropped_batches: 2,
    dropped_events: 3,
  });

  // After 60s backoff a fresh worker spawns and recovers on "ready".
  advance(60_000);
  expect(workers).toHaveLength(2);
  const w2 = currentWorker();
  expect(queue.status().condition).toBe("starting");
  w2.reply({ kind: "ready" });
  expect(queue.status()).toMatchObject({ condition: "ready", reason: null });

  // Unexpected worker exit triggers unavailable and retry; close cancels cleanly.
  w2.emit("exit");
  expect(queue.status().failures).toBe(2);
  await queue.close();
  expect(queue.status().condition).toBe("closed");
});

it("propagates worker held_reader, capacity, and unavailable faults into status().reason and clears on real stored write only (Q4)", async () => {
  const { queue, currentWorker } = setupQueue();
  const w = currentWorker();
  w.reply({ kind: "ready" });

  const writeCmd = (): RecorderCommand => ({
    kind: "ingest",
    batch: makeBatch(2) as never,
  });
  const dryCmd = (): RecorderCommand => ({
    kind: "ingest",
    dryRun: true,
    batch: makeBatch(1) as never,
  });

  const posted = (index: number) => {
    const req = w.posted[index];
    if (!req) throw new Error(`Missing request ${index}`);
    return req;
  };

  // 1. Worker reports held_reader -> status().reason reflects "held_reader" with zero queue drop double-count.
  const pHeld = queue.submit(writeCmd());
  w.reply({ kind: "reply", id: posted(0).id, result: { kind: "held_reader" } });
  expect(await pHeld).toEqual({ kind: "held_reader" });
  expect(queue.status()).toEqual({
    condition: "ready",
    reason: "held_reader",
    queued_bytes: 0,
    failures: 0,
    dropped_batches: 0,
    dropped_events: 0,
  });

  // 2. dryRun "validated" does NOT falsely clear worker fault.
  const pDry = queue.submit(dryCmd());
  w.reply({
    kind: "reply",
    id: posted(1).id,
    result: { ...storedReceipt, kind: "validated" },
  });
  expect((await pDry).kind).toBe("validated");
  expect(queue.status().reason).toBe("held_reader");

  // 3. Capacity fault overwrites reason to "capacity".
  const pCap = queue.submit(writeCmd());
  w.reply({ kind: "reply", id: posted(2).id, result: { kind: "capacity" } });
  expect(await pCap).toEqual({ kind: "capacity" });
  expect(queue.status().reason).toBe("capacity");

  // 4. Clean recovery: subsequent real "stored" write resets reason back to null!
  const pOk = queue.submit(writeCmd());
  w.reply({ kind: "reply", id: posted(3).id, result: storedReceipt });
  expect(await pOk).toEqual(storedReceipt);
  expect(queue.status().reason).toBeNull();

  await queue.close();
});
