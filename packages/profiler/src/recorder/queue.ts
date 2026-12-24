import { Worker } from "node:worker_threads";
import type {
  CommandResult,
  OpenFailure,
  RecorderCommand,
  RecorderRequest,
  WorkerBoot,
  WorkerReply,
} from "./protocol.ts";

const deadlineMs = 5000;
const idleMs = 10000;
const restartMs = 60000;

type Pending = {
  readonly request: RecorderRequest;
  readonly cost: number;
  readonly deadline: number;
  readonly permit: () => boolean;
  readonly resolve: (result: CommandResult) => void;
  readonly timer: ReturnType<typeof setTimeout>;
};

export type WorkerReportCondition = "capacity" | "held_reader" | "unavailable";

export interface RecorderWorkerLike {
  on(event: "message", listener: (message: WorkerReply) => void): unknown;
  on(event: "error", listener: () => void): unknown;
  on(event: "exit", listener: () => void): unknown;
  postMessage(message: RecorderRequest): void;
  ref(): void;
  unref(): void;
  terminate(): Promise<unknown>;
}

export interface RecorderQueueRuntime {
  readonly createWorker?: (
    entry: URL,
    workerData: WorkerBoot,
  ) => RecorderWorkerLike;
  readonly monotonic?: () => number;
}

type State =
  | { kind: "starting" | "ready"; worker: RecorderWorkerLike }
  | {
      kind: "unavailable";
      retry: ReturnType<typeof setTimeout>;
      reason: OpenFailure;
    }
  | { kind: "closed" };

export class RecorderQueue {
  private state: State = { kind: "closed" };
  private readonly waiting = new Map<number, Pending>();
  private active: { call: Pending; sent: number } | undefined;
  private readonly samples = new Map<
    RecorderCommand["kind"],
    { at: number; ms: number }[]
  >();
  private inactivity: ReturnType<typeof setTimeout> | undefined;
  private serial = 0;
  private bytes = 0;
  private closing: Promise<void> | undefined;
  private failures = 0;
  private droppedBatches = 0;
  private droppedEvents = 0;
  private workerCondition: WorkerReportCondition | null = null;
  private readonly createWorker: (
    entry: URL,
    workerData: WorkerBoot,
  ) => RecorderWorkerLike;
  private readonly monotonic: () => number;

  constructor(
    private readonly entry: URL,
    private readonly boot: WorkerBoot,
    private readonly now: () => number,
    runtime?: RecorderQueueRuntime,
  ) {
    this.createWorker =
      runtime?.createWorker ??
      ((file, workerData) => new Worker(file, { workerData }));
    this.monotonic = runtime?.monotonic ?? (() => performance.now());
    this.spawn();
  }

  status() {
    return {
      condition: this.state.kind,
      reason:
        this.state.kind === "unavailable"
          ? this.state.reason
          : this.workerCondition,
      queued_bytes: this.bytes,
      failures: this.failures,
      dropped_batches: this.droppedBatches,
      dropped_events: this.droppedEvents,
    };
  }

  private get worker() {
    return this.state.kind === "starting" || this.state.kind === "ready"
      ? this.state.worker
      : undefined;
  }

  private spawn() {
    try {
      const worker = this.createWorker(this.entry, this.boot);
      this.state = { kind: "starting", worker };
      worker.on("message", (message: WorkerReply) => {
        if (worker !== this.worker) return;
        switch (message.kind) {
          case "open_failed":
            this.unavailable(message.reason);
            return;
          case "ready":
            this.state = { kind: "ready", worker };
            this.workerCondition = null;
            break;
          case "reply": {
            const current = this.active;
            if (!current || current.call.request.id !== message.id) {
              this.unavailable("open_failed");
              return;
            }
            if (
              message.result.kind === "held_reader" ||
              message.result.kind === "capacity" ||
              message.result.kind === "unavailable"
            ) {
              this.workerCondition = message.result.kind;
            } else if (message.result.kind === "stored") {
              // Clean recovery clears transient worker capacity/held-reader faults;
              // dryRun "validated" bypasses persistent writes so it does not clear.
              this.workerCondition = null;
            }
            this.settle(current.call, message.result);
            this.active = undefined;
            this.bytes -= current.call.cost;
            const at = this.monotonic();
            const kind = current.call.request.command.kind;
            const samples = this.liveSamples(kind, at);
            this.samples.set(kind, [
              ...samples.slice(-7),
              { at, ms: Math.max(0, at - current.sent) },
            ]);
            break;
          }
        }
        this.dispatch();
      });
      const lost = () => {
        if (worker === this.worker) this.unavailable("open_failed");
      };
      worker.on("error", lost);
      worker.on("exit", lost);
      worker.unref();
      this.watch();
    } catch {
      this.unavailable("open_failed");
    }
  }

  private liveSamples(kind: RecorderCommand["kind"], now: number) {
    return (this.samples.get(kind) ?? []).filter(
      (sample) => now - sample.at < restartMs,
    );
  }

  private estimate(kind: RecorderCommand["kind"], now: number) {
    const cold =
      kind === "read" ||
      kind === "show" ||
      kind === "compare" ||
      kind === "summary" ||
      kind === "recent"
        ? 10
        : 1;
    const samples = this.liveSamples(kind, now);
    return samples.length
      ? 1.5 * Math.max(...samples.map((sample) => sample.ms))
      : cold;
  }

  private watch() {
    clearTimeout(this.inactivity);
    if (this.state.kind === "starting" || this.active) {
      this.inactivity = setTimeout(
        () => this.unavailable("open_failed"),
        idleMs,
      );
      this.inactivity.unref();
    }
  }

  private lose(command: RecorderCommand) {
    if (command.kind === "ingest" && !command.dryRun) {
      this.droppedBatches++;
      this.droppedEvents += command.batch.events.length;
    }
  }

  private settle(call: Pending, result: CommandResult) {
    if (!this.waiting.delete(call.request.id)) return;
    clearTimeout(call.timer);
    if (this.active?.call !== call) this.bytes -= call.cost;
    if (result.kind === "deadline" || result.kind === "unavailable")
      this.lose(call.request.command);
    call.resolve(result);
  }

  private retire() {
    clearTimeout(this.inactivity);
    if (this.state.kind === "unavailable") clearTimeout(this.state.retry);
    const worker = this.worker;
    if (worker) void worker.terminate().catch(() => {});
    for (const call of this.waiting.values())
      this.settle(call, { kind: "unavailable" });
    this.active = undefined;
    this.bytes = 0;
  }

  private unavailable(reason: OpenFailure) {
    this.retire();
    this.failures++;
    const retry = setTimeout(() => {
      if (!this.closing) this.spawn();
    }, restartMs);
    retry.unref();
    this.state = { kind: "unavailable", retry, reason };
  }

  private dispatch() {
    if (this.active || this.state.kind !== "ready") return;
    for (const call of this.waiting.values()) {
      if (this.monotonic() >= call.deadline) {
        this.settle(call, { kind: "deadline" });
        continue;
      }
      if (!call.permit()) {
        this.settle(call, { kind: "denied" });
        continue;
      }
      this.active = { call, sent: this.monotonic() };
      try {
        this.state.worker.postMessage({ ...call.request, now: this.now() });
        this.watch();
      } catch {
        this.unavailable("open_failed");
      }
      return;
    }
    this.state.worker.unref();
    this.watch();
  }

  submit(
    command: RecorderCommand,
    permit: () => boolean = () => true,
  ): Promise<CommandResult> {
    const worker = this.worker;
    if (!worker || (this.closing && command.kind !== "close")) {
      this.lose(command);
      return Promise.resolve({ kind: "unavailable" });
    }
    const clock = this.monotonic();
    const request = { id: ++this.serial, now: this.now(), command };
    const cost = Buffer.byteLength(JSON.stringify(request)) + 256;
    const active = this.active;
    const timedOutActive = active && !this.waiting.has(active.call.request.id);
    let predicted = active
      ? Math.max(
          this.estimate(active.call.request.command.kind, clock),
          clock - active.sent,
        )
      : 0;
    // A backlog holds many of one kind, which all have the same estimate.
    const estimates = new Map<RecorderCommand["kind"], number>();
    for (const call of this.waiting.values()) {
      if (call === active?.call) continue;
      const { kind } = call.request.command;
      let each = estimates.get(kind);
      if (each === undefined) {
        each = this.estimate(kind, clock);
        estimates.set(kind, each);
      }
      predicted += each;
    }
    if (
      command.kind !== "close" &&
      (this.waiting.size + Number(!!timedOutActive) >=
        this.boot.limits.pendingBatches ||
        this.bytes + cost > this.boot.limits.queueBytes ||
        predicted + this.estimate(command.kind, clock) > deadlineMs)
    ) {
      this.lose(command);
      return Promise.resolve({ kind: "queue_full" });
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.settle(call, { kind: "deadline" });
        this.dispatch();
      }, deadlineMs);
      const call = {
        request,
        cost,
        deadline: clock + deadlineMs,
        permit,
        resolve,
        timer,
      };
      this.bytes += cost;
      this.waiting.set(request.id, call);
      worker.ref();
      this.dispatch();
    });
  }

  close(): Promise<void> {
    this.closing ??= this.finish();
    return this.closing;
  }

  private async finish() {
    await this.submit({ kind: "close" });
    this.retire();
    this.state = { kind: "closed" };
  }
}
