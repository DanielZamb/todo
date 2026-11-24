import { Schema } from "effect";
import { DiagnosticEvent } from "../diagnostic-event.ts";
import {
  admissionIncomplete,
  emptyRecordingAdmission,
  IncomingRecordingBatch,
  type RecordingAdmission,
  RecordingAdmission as RecordingAdmissionSchema,
  RecordingApp,
  RecordingComparison,
  type RecordingLimits,
  recordingLimits,
} from "../recording-schemas.ts";
import {
  DiagnosticRunId,
  DiagnosticRunIdentity,
  EngineMetadata,
} from "../vocabulary.ts";

export {
  admissionIncomplete,
  emptyRecordingAdmission,
  type RecordingAdmission,
  RecordingApp,
  type RecordingLimits,
  recordingLimits,
};

const storedRunFields = {
  run_id: DiagnosticRunId,
  app: RecordingApp,
  build_id: DiagnosticRunIdentity.fields.build_id,
  contract_id: DiagnosticRunIdentity.fields.contract_id,
  comparison: Schema.optionalKey(RecordingComparison),
};

export const RecordingRun = Schema.Struct({
  ...storedRunFields,
  engine: EngineMetadata,
});
export type RecordingRun = typeof RecordingRun.Type;

export const emptyAdmission: RecordingAdmission = emptyRecordingAdmission();

const batchFields = {
  schema_version: Schema.Literal(1),
  batch_id: DiagnosticRunId,
  events: Schema.Array(DiagnosticEvent).check(
    Schema.isMaxLength(recordingLimits.batchEvents),
  ),
};

const TrustedIncomingRun = Schema.Struct(storedRunFields);
const TrustedIncomingBatch = Schema.Struct({
  ...batchFields,
  events: Schema.Array(DiagnosticEvent).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(recordingLimits.batchEvents),
  ),
  run: TrustedIncomingRun,
});

export const RecordingBatch = Schema.Struct({
  ...batchFields,
  run: RecordingRun,
  admission: Schema.optionalKey(RecordingAdmissionSchema),
});
export type RecordingBatch = typeof RecordingBatch.Type;

export const strict = { onExcessProperty: "error" } as const;
export const decodeRun = Schema.decodeUnknownSync(RecordingRun, strict);
export const decodeAdmission = Schema.decodeUnknownSync(
  RecordingAdmissionSchema,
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

const decodeClientIncoming = Schema.decodeUnknownSync(
  IncomingRecordingBatch,
  strict,
);
const decodeTrustedIncoming = Schema.decodeUnknownSync(
  TrustedIncomingBatch,
  strict,
);

export function prepareBatch(
  input: string,
  engine: typeof EngineMetadata.Type,
  limits: RecordingLimits,
  trusted: boolean,
): RecordingBatch | null {
  if (Buffer.byteLength(input) > limits.batchBytes) return null;
  try {
    const parsed: unknown = JSON.parse(input);
    let schemaVersion: 1;
    let batchId: RecordingBatch["batch_id"];
    let events: RecordingBatch["events"];
    let run: {
      readonly run_id: RecordingRun["run_id"];
      readonly app: RecordingRun["app"];
      readonly build_id: RecordingRun["build_id"];
      readonly contract_id: RecordingRun["contract_id"];
      readonly comparison?: RecordingRun["comparison"] | undefined;
    };
    let incomingAdmission: RecordingAdmission | undefined;

    if (trusted) {
      const decoded = decodeTrustedIncoming(parsed);
      schemaVersion = decoded.schema_version;
      batchId = decoded.batch_id;
      events = decoded.events;
      run = decoded.run;
    } else {
      const decoded = decodeClientIncoming(parsed);
      schemaVersion = decoded.schema_version;
      batchId = decoded.batch_id;
      events = decoded.events;
      run = decoded.run;
      incomingAdmission = decoded.run.admission;
    }

    // Defense in depth matching M2-8 / M6-8a: client HTTP ingest never injects server runs.
    if (!trusted && (run.app as string) === "server") return null;
    if (events.length > limits.batchEvents) return null;
    if (!events.length && (trusted || !admissionIncomplete(incomingAdmission)))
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

    const storedRun: RecordingRun = {
      run_id: run.run_id,
      app: run.app,
      build_id: run.build_id,
      contract_id: run.contract_id,
      ...(run.comparison !== undefined ? { comparison: run.comparison } : {}),
      engine,
    };
    return {
      schema_version: schemaVersion,
      batch_id: batchId,
      events,
      run: storedRun,
      ...(incomingAdmission !== undefined
        ? { admission: incomingAdmission }
        : {}),
    };
  } catch {
    return null;
  }
}
