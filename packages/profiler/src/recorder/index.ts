import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import { profilerWindowMs, recentSpanLimit } from "../diagnostic-summary.ts";
import { decodeSpanSample, type SpanSample } from "../span.ts";
import type { readTraceJoins } from "../trace-joins.ts";
import { DiagnosticRunId, DiagnosticRunIdentity } from "../vocabulary.ts";
import {
  decodeIdentity,
  decodeRunId,
  prepareBatch,
  recordingLimits,
} from "./metadata.ts";
import {
  type Failure,
  type OpenRecorder,
  type ReadReply,
  type Receipt,
  type RecentReply,
  type RunList,
  type SummaryReply,
  workerKind,
} from "./protocol.ts";
import { RecorderQueue } from "./queue.ts";

export { recordingLimits } from "./metadata.ts";
export type {
  ReadReply,
  Receipt,
  RecentReply,
  RecordedRun,
  RunList,
  SummaryReply,
} from "./protocol.ts";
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

export function startRecorder(options: RecorderOptions) {
  const engine = decodeIdentity(options.engine);
  const run = {
    run_id: randomUUID(),
    app: "server",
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
  let sequence = 0;

  const unavailable = { kind: "unavailable" } as const;
  const denied = { kind: "denied" } as const;
  const ingest = async (
    text: string,
    trusted: boolean,
    permit?: () => boolean,
  ): Promise<Receipt> => {
    const batch = prepareBatch(text, engine, limits, trusted);
    if (!batch) return { kind: "invalid_batch" };
    const result = await queue.submit({ kind: "ingest", batch }, permit);
    if (
      result.kind === "runs" ||
      result.kind === "page" ||
      result.kind === "missing" ||
      result.kind === "summary" ||
      result.kind === "recent" ||
      result.kind === "closed"
    )
      return unavailable;
    return result;
  };

  return {
    async observe(
      input: SpanSample,
      joins: ReturnType<typeof readTraceJoins> = {},
    ): Promise<Receipt> {
      try {
        const checked = decodeSpanSample(input);
        if (checked._tag === "None") return { kind: "invalid_batch" };
        const span = checked.value;
        return await ingest(
          JSON.stringify({
            schema_version: 1,
            batch_id: randomUUID(),
            run,
            events: [
              {
                ...span,
                name: "span.finished",
                schema_version: 1,
                run_id: run.run_id,
                process_role: "server",
                build_id: run.build_id,
                contract_id: run.contract_id,
                mode: "headless",
                input_kind: "background",
                workload: span.stage === "engine_load" ? "cold" : "unknown",
                category: { inventory_id: "unknown", subtype: "unknown" },
                sequence: ++sequence,
                monotonic_ms: performance.now(),
                clock_unit: "ms",
                trace_id: joins.trace_id ?? randomUUID(),
                ...(joins.request_id && { request_id: joins.request_id }),
                ...(joins.action_id && { action_id: joins.action_id }),
                span_id: randomUUID(),
                engine,
              },
            ],
          }),
          true,
        );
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
          const result = await ingest(text, false, permit);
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
          const result = await queue.submit({ kind: "runs", offset }, permit);
          if (!permit()) return denied;
          if (result.kind === "runs") {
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
          const result = await queue.submit(
            { kind: "read", run: id.value, after },
            permit,
          );
          if (!permit()) return denied;
          return result.kind === "page" ||
            result.kind === "missing" ||
            result.kind === "expired_cursor" ||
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
          const result = await queue.submit(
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
          const result = await queue.submit(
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
    close: () => queue.close(),
  };
}
