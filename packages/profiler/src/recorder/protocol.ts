import type { DiagnosticEvent } from "../diagnostic-event.ts";
import type { RecentSpans, WindowSummary } from "../diagnostic-summary.ts";
import type { RecordingComparisonRefusalReason } from "../recording-refusals.ts";
import type {
  RecordingAdmission,
  RecordingRunItem,
  RecordingStatus,
  RecordingSummaryRow,
  RecordedRun as SchemaRecordedRun,
} from "../recording-schemas.ts";
import type { DiagnosticRunId, EngineMetadata } from "../vocabulary.ts";
import type { RecordingBatch, RecordingLimits } from "./metadata.ts";

export interface OpenRecorder {
  readonly taskDatabase: string;
  readonly engine: EngineMetadata;
  readonly limits?: Partial<RecordingLimits>;
  readonly now?: () => number;
}

export const workerKind = "todo-recordings/v1";
export type WorkerBoot = {
  readonly kind: typeof workerKind;
  readonly taskDatabase: string;
  readonly engine: EngineMetadata;
  readonly limits: RecordingLimits;
};

type RunId = typeof DiagnosticRunId.Type;

export type RecorderCommand =
  | {
      readonly kind: "ingest";
      readonly batch: RecordingBatch;
      readonly dryRun?: boolean;
    }
  | { readonly kind: "runs"; readonly offset: number }
  | { readonly kind: "read"; readonly run: RunId; readonly after: number }
  | { readonly kind: "show"; readonly run: RunId }
  | { readonly kind: "compare"; readonly before: RunId; readonly after: RunId }
  | { readonly kind: "summary"; readonly run: RunId; readonly since: number }
  | {
      readonly kind: "recent";
      readonly run: RunId;
      readonly since: number;
      readonly limit: number;
    }
  | { readonly kind: "close" };

export type RecorderRequest = {
  readonly id: number;
  readonly now: number;
  readonly command: RecorderCommand;
};

export type Conflict =
  | "batch_conflict"
  | "sequence_conflict"
  | "run_conflict"
  | "action_conflict";
type FailureReason =
  | "denied"
  | "invalid_batch"
  | "invalid_read"
  | "expired_cursor"
  | "capacity"
  | "held_reader"
  | "unavailable"
  | "deadline"
  | "queue_full";
export type Failure = { readonly kind: FailureReason };

export const refusalRecovery =
  "The whole batch was refused. Retry its non-conflicting events unchanged with a new batch id.";
export type Receipt =
  | {
      readonly kind: "stored";
      readonly duplicate: boolean;
      readonly events: number;
      readonly admission: RecordingAdmission;
      readonly status: RecordingStatus;
    }
  | {
      readonly kind: "validated";
      readonly duplicate: boolean;
      readonly events: number;
      readonly admission: RecordingAdmission;
      readonly status: RecordingStatus;
    }
  | {
      readonly kind: Conflict;
      readonly recovery: typeof refusalRecovery;
    }
  | Failure;

export type ObserveReceipt =
  | {
      readonly kind: "stored";
      readonly duplicate: boolean;
      readonly events: number;
    }
  | {
      readonly kind: Conflict;
      readonly recovery: typeof refusalRecovery;
    }
  | Failure;

export type RecordedRun = SchemaRecordedRun;
export type RunList = {
  readonly kind: "runs";
  readonly runs: readonly RecordedRun[];
  readonly items: readonly RecordingRunItem[];
  readonly next: number | null;
  readonly loss: RecordingLoss;
  readonly status: RecordingStatus;
};
export type RunPage = {
  readonly kind: "page";
  readonly run: RecordedRun;
  readonly batch_id: RunId;
  readonly events: readonly DiagnosticEvent[];
  readonly next: number | null;
  readonly status: RecordingStatus;
};
export type ReadReply = RunPage | { readonly kind: "missing" } | Failure;
export type ShowPage = {
  readonly kind: "show";
  readonly run: RecordedRun;
  readonly summary: readonly RecordingSummaryRow[];
  readonly omitted_groups: number;
  readonly clock_discontinuities: number;
  readonly sequence_gaps: number;
  readonly recovery_uncertain: boolean;
  readonly unattributed_lost_starts: number;
  readonly status: RecordingStatus;
};
export type ShowReply =
  | ShowPage
  | { readonly kind: "missing" }
  | { readonly kind: "recording_changed" }
  | Failure;
export type CompareReply =
  | {
      readonly kind: "compare";
      readonly before: ShowPage;
      readonly after: ShowPage;
      readonly comparable: true;
    }
  | { readonly kind: "missing" }
  | {
      readonly kind: "incomparable";
      readonly reason: RecordingComparisonRefusalReason;
    }
  | { readonly kind: "recording_changed" }
  | Failure;
/** One run's Spans counted over a window, with the recorder's loss counters. */
export type SummaryReply = WindowSummary & { readonly kind: "summary" };
/** The Spans of one run in a window that matter most. */
export type RecentReply = RecentSpans & { readonly kind: "recent" };

export type RecordingLoss = {
  dropped_batches: number;
  dropped_events: number;
  expired_events: number;
  capacity_events: number;
  storage_failures: number;
  duplicate_batches: number;
  admission_bytes: number;
};

export type OpenFailure =
  | "engine_mismatch"
  | "unsafe_files"
  | "foreign_database"
  | "open_failed";
export type WorkerReply =
  | { readonly kind: "ready" }
  | { readonly kind: "open_failed"; readonly reason: OpenFailure }
  | {
      readonly kind: "reply";
      readonly id: number;
      readonly result:
        | Receipt
        | RunList
        | ReadReply
        | ShowReply
        | CompareReply
        | SummaryReply
        | RecentReply
        | { readonly kind: "closed" };
    };
export type CommandResult = Extract<WorkerReply, { kind: "reply" }>["result"];
