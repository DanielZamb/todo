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

type State =
  | { kind: "starting" | "ready"; worker: Worker }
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

  constructor(
    private readonly entry: URL,
    private readonly boot: WorkerBoot,
    private readonly now: () => number,
  ) {
    this.spawn();
  }

  status() {
    return {
      condition: this.state.kind,
      reason: this.state.kind === "unavailable" ? this.state.reason : null,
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
      const worker = new Worker(this.entry, { workerData: this.boot });
      this.state = { kind: "starting", worker };
      worker.on("message", (message: WorkerReply) => {
        if (worker !== this.worker) return;
        switch (message.kind) {
          case "open_failed":
            this.unavailable(message.reason);
            return;
          case "ready":
            this.state = { kind: "ready", worker };
            break;
          case "reply": {
            const current = this.active;
            if (!current || current.call.request.id !== message.id) {
              this.unavailable("open_failed");
              return;
            }
            this.settle(current.call, message.result);
            this.active = undefined;
            this.bytes -= current.call.cost;
            const at = performance.now();
            const kind = current.call.request.command.kind;
            const samples = this.liveSamples(kind, at);
            this.samples.set(kind, [
              ...samples.slice(-7),
              { at, ms: at - current.sent },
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
      if (performance.now() >= call.deadline) {
        this.settle(call, { kind: "deadline" });
        continue;
      }
      if (!call.permit()) {
        this.settle(call, { kind: "denied" });
        continue;
      }
      this.active = { call, sent: performance.now() };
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
    const clock = performance.now();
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
    for (const call of this.waiting.values()) {
      if (call !== active?.call)
        predicted += this.estimate(call.request.command.kind, clock);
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
