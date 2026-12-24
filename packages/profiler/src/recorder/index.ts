import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import { profilerWindowMs, recentSpanLimit } from "../diagnostic-summary.ts";
import type { RecordingStatus } from "../recording-schemas.ts";
import { decodeSpanSample, type SpanSample } from "../span.ts";
import type { readTraceJoins } from "../trace-joins.ts";
import {
  DiagnosticRunId,
  DiagnosticRunIdentity,
  type EngineMetadata,
} from "../vocabulary.ts";
import {
  decodeIdentity,
  decodeRunId,
  prepareBatch,
  recordingLimits,
} from "./metadata.ts";
import {
  type CommandResult,
  type CompareReply,
  type Failure,
  type ObserveReceipt,
  type OpenRecorder,
  type ReadReply,
  type Receipt,
  type RecentReply,
  type RunList,
  type ShowReply,
  type SummaryReply,
  workerKind,
} from "./protocol.ts";
import { RecorderQueue } from "./queue.ts";
import { spanBatches } from "./span-batches.ts";

export { recordingLimits } from "./metadata.ts";
export type {
  CompareReply,
  ObserveReceipt,
  ReadReply,
  Receipt,
  RecentReply,
  RecordedRun,
  RunList,
  ShowPage,
  ShowReply,
  SummaryReply,
} from "./protocol.ts";
export {
  RecorderQueue,
  type RecorderQueueRuntime,
  type RecorderWorkerLike,
  type WorkerReportCondition,
} from "./queue.ts";
export { type ServerRunSummaryReply, serverRunSummary } from "./read.ts";
export { runRecorderWorker } from "./worker.ts";

type OwnerSessionCheck<Credential> = (
  credential: Credential,
) => "current-owner-session" | "denied";
type RecorderOptions = OpenRecorder & {
  readonly entry: URL;
  readonly build: string;
  readonly contractId: string;
};
const position = (input: unknown): input is number =>
  typeof input === "number" && Number.isSafeInteger(input) && input >= 0;
// A window is whole milliseconds, from a second up to what the recorder keeps.
const windowOf = (input: unknown, retention: number): input is number =>
  typeof input === "number" &&
  Number.isSafeInteger(input) &&
  input >= 1000 &&
  input <= retention;

export type ServerProcessRole = "server" | "scheduler";

export type StreamDeliveryEvent = {
  readonly name: "stream.delivery";
  readonly stream_id: string;
  readonly frame_id: string;
  readonly commit_receipt: string;
  readonly stage: "commit_seen" | "transport_handoff";
  readonly bytes: number | null;
};

/**
 * Builds trusted server/scheduler event batches while tracking monotonic
 * sequence numbers per `process_role` so `recordingSequenceGaps` never sees
 * cross-role numbering holes.
 */
export function createServerEventBuilder(
  run: {
    readonly run_id: string;
    readonly app: "server";
    readonly build_id: string;
    readonly contract_id: string;
  },
  engine: typeof EngineMetadata.Type,
) {
  const sequences: Record<ServerProcessRole, number> = {
    server: 0,
    scheduler: 0,
  };

  const envelopeFields = (
    joins: ReturnType<typeof readTraceJoins>,
    role: ServerProcessRole,
    workload: "cold" | "unknown",
  ) => ({
    schema_version: 1 as const,
    run_id: run.run_id,
    process_role: role,
    build_id: run.build_id,
    contract_id: run.contract_id,
    mode: "headless" as const,
    input_kind: "background" as const,
    workload,
    category: {
      inventory_id: "unknown" as const,
      subtype: "unknown" as const,
    },
    sequence: ++sequences[role],
    monotonic_ms: performance.now(),
    clock_unit: "ms" as const,
    trace_id: joins.trace_id ?? randomUUID(),
    ...(joins.request_id && { request_id: joins.request_id }),
    ...(joins.action_id && { action_id: joins.action_id }),
    span_id: randomUUID(),
    engine,
  });

  const batchJson = (events: readonly unknown[]) =>
    JSON.stringify({
      schema_version: 1,
      batch_id: randomUUID(),
      run,
      events,
    });

  return {
    spanBatch(
      input: SpanSample,
      joins: ReturnType<typeof readTraceJoins> = {},
      role: ServerProcessRole = "server",
    ): string | null {
      const checked = decodeSpanSample(input);
      if (checked._tag === "None") return null;
      const span = checked.value;
      return batchJson([
        {
          ...span,
          name: "span.finished",
          ...envelopeFields(
            joins,
            role,
            span.stage === "engine_load" ? "cold" : "unknown",
          ),
        },
      ]);
    },
    eventBatch(
      input: StreamDeliveryEvent,
      joins: ReturnType<typeof readTraceJoins> = {},
      role: ServerProcessRole = "server",
    ): string {
      return batchJson([
        {
          ...input,
          ...envelopeFields(joins, role, "unknown"),
        },
      ]);
    },
  };
}

export function startRecorder(options: RecorderOptions) {
  const engine = decodeIdentity(options.engine);
  const run = {
    run_id: randomUUID(),
    app: "server" as const,
    build_id: Schema.decodeUnknownSync(DiagnosticRunIdentity.fields.build_id)(
      options.build,
    ),
    contract_id: Schema.decodeUnknownSync(
      DiagnosticRunIdentity.fields.contract_id,
    )(options.contractId),
  };
  const runId = Schema.decodeUnknownSync(DiagnosticRunId)(run.run_id);
  const limits = { ...recordingLimits, ...options.limits };
  const queue = new RecorderQueue(
    options.entry,
    {
      kind: workerKind,
      taskDatabase: options.taskDatabase,
      engine,
      limits,
    },
    options.now ?? Date.now,
  );
  const builder = createServerEventBuilder(run, engine);

  const unavailable = { kind: "unavailable" } as const;
  const denied = { kind: "denied" } as const;

  const mergeQueueStatus = (status: RecordingStatus): RecordingStatus => {
    const queueStatus = queue.status();
    return {
      ...status,
      queued_bytes: status.queued_bytes + queueStatus.queued_bytes,
      loss: {
        ...status.loss,
        dropped_batches:
          status.loss.dropped_batches + queueStatus.dropped_batches,
        dropped_events: status.loss.dropped_events + queueStatus.dropped_events,
        storage_failures: status.loss.storage_failures + queueStatus.failures,
      },
    };
  };

  const ingested = (result: CommandResult): Receipt => {
    if (
      result.kind !== "stored" &&
      result.kind !== "validated" &&
      result.kind !== "batch_conflict" &&
      result.kind !== "sequence_conflict" &&
      result.kind !== "run_conflict" &&
      result.kind !== "action_conflict" &&
      result.kind !== "denied" &&
      result.kind !== "invalid_batch" &&
      result.kind !== "capacity" &&
      result.kind !== "held_reader" &&
      result.kind !== "unavailable" &&
      result.kind !== "deadline" &&
      result.kind !== "queue_full"
    )
      return unavailable;
    return result.kind === "stored" || result.kind === "validated"
      ? { ...result, status: mergeQueueStatus(result.status) }
      : result;
  };

  const ingest = async (
    text: string,
    permit: () => boolean,
    dryRun: boolean,
  ): Promise<Receipt> => {
    const batch = prepareBatch(text, engine, limits, false);
    if (!batch) return { kind: "invalid_batch" };
    return ingested(
      await submit(
        { kind: "ingest", batch, ...(dryRun ? { dryRun: true } : {}) },
        permit,
      ),
    );
  };

  const spans = spanBatches(limits, (batch) =>
    queue.submit({ kind: "ingest", batch }),
  );

  const submitTrusted = async (text: string): Promise<ObserveReceipt> => {
    const batch = prepareBatch(text, engine, limits, true);
    if (!batch) return { kind: "invalid_batch" };
    const result = ingested(await spans.add(batch, Buffer.byteLength(text)));
    if (result.kind === "stored")
      return {
        kind: "stored",
        duplicate: result.duplicate,
        events: batch.events.length,
      };
    if (result.kind === "validated") return unavailable;
    return result;
  };

  /** Submits a command after the Spans observed before it. */
  const submit: RecorderQueue["submit"] = (command, permit) => {
    spans.flush();
    return queue.submit(command, permit);
  };

  return {
    async observe(
      input: SpanSample,
      joins: ReturnType<typeof readTraceJoins> = {},
      role: ServerProcessRole = "server",
    ): Promise<ObserveReceipt> {
      try {
        const text = builder.spanBatch(input, joins, role);
        if (text === null) return { kind: "invalid_batch" };
        return await submitTrusted(text);
      } catch {
        return unavailable;
      }
    },
    async observeEvent(
      input: StreamDeliveryEvent,
      joins: ReturnType<typeof readTraceJoins> = {},
      role: ServerProcessRole = "server",
    ): Promise<ObserveReceipt> {
      try {
        return await submitTrusted(builder.eventBatch(input, joins, role));
      } catch {
        return unavailable;
      }
    },
    owner<Credential>(check: OwnerSessionCheck<Credential>) {
      const authorize = (credential: Credential) => () => {
        try {
          return check(credential) === "current-owner-session";
        } catch {
          return false;
        }
      };
      return {
        async ingest(
          credential: Credential,
          body: () => string | Promise<string>,
          ingestOptions: { readonly dryRun?: boolean } = {},
        ): Promise<Receipt> {
          const permit = authorize(credential);
          if (!permit()) return denied;
          let text: string;
          try {
            text = await body();
          } catch {
            return permit() ? { kind: "invalid_batch" } : denied;
          }
          if (!permit()) return denied;
          const result = await ingest(
            text,
            permit,
            Boolean(ingestOptions.dryRun),
          );
          return permit() ? result : denied;
        },
        async runs(
          credential: Credential,
          offset: unknown = 0,
        ): Promise<RunList | Failure> {
          const permit = authorize(credential);
          if (!permit()) return denied;
          if (!position(offset) || offset > limits.knownRuns)
            return { kind: "invalid_read" };
          const result = await submit({ kind: "runs", offset }, permit);
          if (!permit()) return denied;
          if (result.kind === "runs") {
            const status = mergeQueueStatus(result.status);
            return { ...result, status, loss: status.loss };
          }
          return result.kind === "denied" ||
            result.kind === "deadline" ||
            result.kind === "queue_full"
            ? result
            : unavailable;
        },
        async read(
          credential: Credential,
          runId: unknown,
          after: unknown = 0,
        ): Promise<ReadReply> {
          const permit = authorize(credential);
          if (!permit()) return denied;
          const id = decodeRunId(runId);
          if (id._tag === "None" || !position(after))
            return { kind: "invalid_read" };
          const result = await submit(
            { kind: "read", run: id.value, after },
            permit,
          );
          if (!permit()) return denied;
          if (result.kind === "page")
            return { ...result, status: mergeQueueStatus(result.status) };
          return result.kind === "missing" ||
            result.kind === "expired_cursor" ||
            result.kind === "denied" ||
            result.kind === "deadline" ||
            result.kind === "queue_full"
            ? result
            : unavailable;
        },
        /**
         * Summarizes one visible run in the worker's SQLite WAL database under
         * `PRAGMA data_version` consistency and `cli.diagnostics.legacy-terminal-markers`.
         */
        async show(
          credential: Credential,
          requestedRunId: unknown,
        ): Promise<ShowReply> {
          const permit = authorize(credential);
          if (!permit()) return denied;
          const id = decodeRunId(requestedRunId);
          if (id._tag === "None") return { kind: "invalid_read" };
          const result = await submit({ kind: "show", run: id.value }, permit);
          if (!permit()) return denied;
          if (result.kind === "show")
            return { ...result, status: mergeQueueStatus(result.status) };
          return result.kind === "missing" ||
            result.kind === "recording_changed" ||
            result.kind === "denied" ||
            result.kind === "deadline" ||
            result.kind === "queue_full"
            ? result
            : unavailable;
        },
        /**
         * Compares two visible runs after validating comparability preconditions on
         * run definitions before reading `events`.
         */
        async compare(
          credential: Credential,
          beforeRunId: unknown,
          afterRunId: unknown,
        ): Promise<CompareReply> {
          const permit = authorize(credential);
          if (!permit()) return denied;
          const before = decodeRunId(beforeRunId);
          const after = decodeRunId(afterRunId);
          if (before._tag === "None" || after._tag === "None")
            return { kind: "invalid_read" };
          const result = await submit(
            { kind: "compare", before: before.value, after: after.value },
            permit,
          );
          if (!permit()) return denied;
          if (result.kind === "compare") {
            return {
              ...result,
              before: {
                ...result.before,
                status: mergeQueueStatus(result.before.status),
              },
              after: {
                ...result.after,
                status: mergeQueueStatus(result.after.status),
              },
            };
          }
          return result.kind === "missing" ||
            result.kind === "incomparable" ||
            result.kind === "recording_changed" ||
            result.kind === "denied" ||
            result.kind === "deadline" ||
            result.kind === "queue_full"
            ? result
            : unavailable;
        },
        /**
         * The server's own run counted over the last `windowMs` (five minutes
         * by default): every finished Span in a histogram, by stage, by
         * category and by outcome, the newest slow ones, and what the recorder
         * lost. The recorder counts in SQL, so a poll reads no Span out.
         */
        async summary(
          credential: Credential,
          windowMs: unknown = profilerWindowMs,
        ): Promise<SummaryReply | Failure> {
          const permit = authorize(credential);
          if (!permit()) return denied;
          if (!windowOf(windowMs, limits.retentionMs))
            return { kind: "invalid_read" };
          const result = await submit(
            {
              kind: "summary",
              run: runId,
              since: (options.now ?? Date.now)() - windowMs,
            },
            permit,
          );
          if (!permit()) return denied;
          if (result.kind === "summary") {
            const status = queue.status();
            result.loss.dropped_batches += status.dropped_batches;
            result.loss.dropped_events += status.dropped_events;
            result.loss.storage_failures += status.failures;
            return result;
          }
          return result.kind === "denied" ||
            result.kind === "deadline" ||
            result.kind === "queue_full"
            ? result
            : unavailable;
        },
        /**
         * Up to `limit` (at most 32) of the server's own finished Spans in the
         * last `windowMs` that matter most, the slow or not completed ones
         * first and then the newest, listed newest first, with how many the
         * window holds.
         */
        async recent(
          credential: Credential,
          limit: unknown = recentSpanLimit,
          windowMs: unknown = profilerWindowMs,
        ): Promise<RecentReply | Failure> {
          const permit = authorize(credential);
          if (!permit()) return denied;
          if (
            !windowOf(windowMs, limits.retentionMs) ||
            !position(limit) ||
            limit < 1 ||
            limit > recentSpanLimit
          )
            return { kind: "invalid_read" };
          const result = await submit(
            {
              kind: "recent",
              run: runId,
              since: (options.now ?? Date.now)() - windowMs,
              limit,
            },
            permit,
          );
          if (!permit()) return denied;
          return result.kind === "recent" ||
            result.kind === "denied" ||
            result.kind === "deadline" ||
            result.kind === "queue_full"
            ? result
            : unavailable;
        },
      };
    },
    /** The run this server's own Spans are recorded under. */
    runId,
    status: () => queue.status(),
    close() {
      spans.flush();
      return queue.close();
    },
  };
}
