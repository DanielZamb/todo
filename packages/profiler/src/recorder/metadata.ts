import { Schema } from "effect";
import { DiagnosticEvent } from "../diagnostic-event.ts";
import {
  DiagnosticCount,
  DiagnosticRunId,
  DiagnosticRunIdentity,
  EngineMetadata,
} from "../vocabulary.ts";

export const recordingLimits = {
  batchBytes: 128 * 1024,
  batchEvents: 128,
  queueBytes: 1024 * 1024,
  pendingBatches: 1024,
  knownRuns: 5120,
  appBytes: 32 * 1024 * 1024,
  totalBytes: 256 * 1024 * 1024,
  retentionMs: 7 * 86_400_000,
  batches: 4096,
};

export type RecordingLimits = typeof recordingLimits;

export const RecordingApp = Schema.Literals([
  "server",
  "cli",
  "electron",
  "macos",
]);
const runFields = {
  run_id: DiagnosticRunId,
  app: RecordingApp,
  build_id: DiagnosticRunIdentity.fields.build_id,
  contract_id: DiagnosticRunIdentity.fields.contract_id,
};
const IncomingRun = Schema.Struct(runFields);
export const RecordingRun = Schema.Struct({
  ...runFields,
  engine: EngineMetadata,
});
export type RecordingRun = typeof RecordingRun.Type;
export const RecordingAdmission = Schema.Struct({
  schema_version: Schema.Literal(1),
  policy: Schema.Literal("whole_batch"),
  refused_batches: Schema.NullOr(DiagnosticCount),
  unadmitted_events: Schema.NullOr(DiagnosticCount),
  incomplete: Schema.Boolean,
});
export type RecordingAdmission = typeof RecordingAdmission.Type;
export const emptyAdmission: RecordingAdmission = {
  schema_version: 1,
  policy: "whole_batch",
  refused_batches: 0,
  unadmitted_events: 0,
  incomplete: false,
};
const batchFields = {
  schema_version: Schema.Literal(1),
  batch_id: DiagnosticRunId,
  events: Schema.Array(DiagnosticEvent).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(recordingLimits.batchEvents),
  ),
};
const IncomingBatch = Schema.Struct({ ...batchFields, run: IncomingRun });
export const RecordingBatch = Schema.Struct({
  ...batchFields,
  run: RecordingRun,
});
export type RecordingBatch = typeof RecordingBatch.Type;

export const strict = { onExcessProperty: "error" } as const;
export const decodeRun = Schema.decodeUnknownSync(RecordingRun, strict);
export const decodeAdmission = Schema.decodeUnknownSync(
  RecordingAdmission,
  strict,
);
export const decodeIdentity = Schema.decodeUnknownSync(EngineMetadata, strict);
export const decodeStoredEvent = Schema.decodeUnknownSync(
  DiagnosticEvent,
  strict,
);
export const decodeRunId = Schema.decodeUnknownOption(DiagnosticRunId);

export function sameEngine(
  a: typeof EngineMetadata.Type,
  b: typeof EngineMetadata.Type,
) {
  return a.version === b.version && a.sourceId === b.sourceId;
}

const roles: Record<typeof RecordingApp.Type, readonly string[]> = {
  server: ["server", "scheduler"],
  cli: ["cli"],
  electron: ["electron.main", "electron.renderer"],
  macos: ["macos"],
};

const decodeIncoming = Schema.decodeUnknownSync(IncomingBatch, strict);

export function prepareBatch(
  input: string,
  engine: typeof EngineMetadata.Type,
  limits: RecordingLimits,
  trusted: boolean,
): RecordingBatch | null {
  if (Buffer.byteLength(input) > limits.batchBytes) return null;
  try {
    const batch = decodeIncoming(JSON.parse(input));
    const { run, events } = batch;
    if (
      events.length > limits.batchEvents ||
      (!trusted && run.app === "server")
    )
      return null;
    const sequences = new Set<string>();
    for (const event of events) {
      const sequence = `${event.process_role}:${event.sequence}`;
      if (
        sequences.has(sequence) ||
        event.sequence > 4_294_967_295 ||
        event.run_id !== run.run_id ||
        event.build_id !== run.build_id ||
        event.contract_id !== run.contract_id ||
        !roles[run.app].includes(event.process_role) ||
        (event.engine && !sameEngine(event.engine, engine)) ||
        (event.name === "span.finished" &&
          event.stage === "engine_load" &&
          (!trusted || !sameEngine(event.metadata, engine))) ||
        (event.name === "recording.loss" &&
          (event.dropped_events > 1_000_000_000 ||
            event.lost_starts > 1_000_000_000))
      )
        return null;
      sequences.add(sequence);
    }
    return {
      ...batch,
      run: { ...run, engine },
    };
  } catch {
    return null;
  }
}
