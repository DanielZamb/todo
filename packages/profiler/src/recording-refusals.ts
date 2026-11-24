/**
 * Typed refusal reasons for the persistent profiler recording store and its
 * HTTP routes (M6-8c, L3 Q1 status mapping).
 */

import { Schema } from "effect";

export const recordingRefusalRecovery =
  "The whole batch was refused. Retry its non-conflicting events unchanged with a new batch id.";

export const recordingConflictRefusals = {
  action_conflict:
    "Recording action phases conflict; use a new action id for each interaction.",
  sequence_conflict:
    "Recording sequence conflicts; resend the original data or begin a new run.",
  batch_conflict:
    "Recording batch conflicts; resend the original batch or use a new batch id.",
  run_conflict: "Recording run metadata conflicts; begin a new run.",
  admission_action_conflict:
    "Recording action phases conflict. Whole batch refused; no events were admitted. The run is incomplete. Retry non-conflicting events unchanged with a new batch id and a new action id for each interaction.",
  admission_sequence_conflict:
    "Recording sequence conflicts. Whole batch refused; no events were admitted. The run is incomplete. Retry non-conflicting events unchanged with a new batch id.",
  admission_batch_conflict:
    "Recording batch conflicts. Whole batch refused; no events were admitted. The run is incomplete. Retry non-conflicting events unchanged with a new batch id.",
  admission_run_conflict:
    "Recording run metadata conflicts. Whole batch refused; no events were admitted. The run is incomplete. Use the original run metadata or a new run.",
  recording_changed: "Recording changed during the read; retry the request.",
} as const;

export const recordingNotFoundRefusals = {
  missing_run: "Recording unavailable: the run is missing or expired.",
} as const;

export const recordingComparisonRefusals = {
  incomplete_run:
    "Recording comparison refused: a run is incomplete because admission facts are missing.",
  missing_comparison:
    "Recording comparison refused: comparison conditions are missing.",
  unknown_build: "Recording comparison refused: build identity is unknown.",
  unknown_contract:
    "Recording comparison refused: contract identity is unknown.",
  unknown_configuration:
    "Recording comparison refused: build configuration is unknown.",
  unknown_render_stage:
    "Recording comparison refused: render capability is unknown.",
  app_mismatch: "Recording comparison refused: app differs.",
  contract_mismatch: "Recording comparison refused: contract differs.",
  fixture_mismatch: "Recording comparison refused: fixture differs.",
  script_mismatch: "Recording comparison refused: script differs.",
  environment_mismatch: "Recording comparison refused: environment differs.",
  configuration_mismatch:
    "Recording comparison refused: build configuration differs.",
  render_stage_mismatch:
    "Recording comparison refused: render capability differs.",
  concurrency_mismatch: "Recording comparison refused: concurrency differs.",
} as const;

export const recordingBadRequestRefusals = {
  ...recordingComparisonRefusals,
  expired_cursor: "Recording export cursor expired; restart the export.",
} as const;

export const recordingUnavailableRefusals = {
  unavailable: "Recording storage is unavailable; retry later.",
  deadline: "Recording worker deadline exceeded; retry later.",
  queue_full: "Recording worker request capacity reached; retry later.",
  held_reader:
    "Recording storage capacity held by an open reader; retry later.",
  capacity: "Recording storage capacity reached; retry later.",
  metadata_unavailable:
    "Recording admission metadata is unavailable; no complete summary can be shown.",
  admission_storage_failure:
    "Whole batch was not admitted and its uncertainty could not be persisted. Keep the entire batch and retry when storage is available.",
  run_capacity:
    "Recording run capacity reached. No run was admitted. Keep the entire batch and retry later.",
} as const;

export const recordingRefusals = {
  ...recordingConflictRefusals,
  ...recordingNotFoundRefusals,
  ...recordingBadRequestRefusals,
  ...recordingUnavailableRefusals,
} as const;

export const RecordingConflictReason = Schema.Literals([
  "action_conflict",
  "sequence_conflict",
  "batch_conflict",
  "run_conflict",
  "admission_action_conflict",
  "admission_sequence_conflict",
  "admission_batch_conflict",
  "admission_run_conflict",
  "recording_changed",
]).annotate({ identifier: "RecordingConflictReason" });
export type RecordingConflictReason = typeof RecordingConflictReason.Type;

export type RecordingNotFoundReason = keyof typeof recordingNotFoundRefusals;
export type RecordingComparisonRefusalReason =
  keyof typeof recordingComparisonRefusals;

export const RecordingBadRequestReason = Schema.Literals([
  "incomplete_run",
  "missing_comparison",
  "unknown_build",
  "unknown_contract",
  "unknown_configuration",
  "unknown_render_stage",
  "app_mismatch",
  "contract_mismatch",
  "fixture_mismatch",
  "script_mismatch",
  "environment_mismatch",
  "configuration_mismatch",
  "render_stage_mismatch",
  "concurrency_mismatch",
  "expired_cursor",
]).annotate({ identifier: "RecordingBadRequestReason" });
export type RecordingBadRequestReason = typeof RecordingBadRequestReason.Type;

export const RecordingUnavailableReason = Schema.Literals([
  "unavailable",
  "deadline",
  "queue_full",
  "held_reader",
  "capacity",
  "metadata_unavailable",
  "admission_storage_failure",
  "run_capacity",
]).annotate({ identifier: "RecordingUnavailableReason" });
export type RecordingUnavailableReason = typeof RecordingUnavailableReason.Type;
export type RecordingRefusalReason = keyof typeof recordingRefusals;

export class RecordingRefusal extends Error {
  constructor(readonly reason: RecordingRefusalReason) {
    super(recordingRefusals[reason]);
    this.name = "RecordingRefusal";
  }
}

export const isRecordingConflictReason = (
  reason: RecordingRefusalReason,
): reason is RecordingConflictReason =>
  Object.hasOwn(recordingConflictRefusals, reason);

export const isRecordingComparisonRefusalReason = (
  reason: RecordingRefusalReason,
): reason is RecordingComparisonRefusalReason =>
  Object.hasOwn(recordingComparisonRefusals, reason);

export const isRecordingUnavailableReason = (
  reason: RecordingRefusalReason,
): reason is RecordingUnavailableReason =>
  Object.hasOwn(recordingUnavailableRefusals, reason);
