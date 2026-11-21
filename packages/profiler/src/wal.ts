import { Schema } from "effect";
import { DiagnosticCount, DiagnosticMetric } from "./vocabulary.ts";

export const WalPhase = Schema.Literals([
  "wal.queue",
  "wal.begin",
  "wal.body",
  "wal.commit",
  "wal.rollback",
]);
export type WalPhase = typeof WalPhase.Type;

export const WalPhaseMetadata = Schema.Struct({
  busy_count: Schema.NullOr(DiagnosticCount),
});
export type WalPhaseMetadata = typeof WalPhaseMetadata.Type;

export const WalCheckpointMetadata = Schema.Struct({
  mode: Schema.Literals(["PASSIVE", "FULL", "RESTART", "TRUNCATE"]),
  result: Schema.Literals(["ok", "busy", "failed"]),
  log_frames: Schema.NullOr(DiagnosticCount),
  checkpointed_frames: Schema.NullOr(DiagnosticCount),
  backlog_frames: Schema.NullOr(DiagnosticCount),
  wal_bytes: Schema.NullOr(DiagnosticCount),
  oldest_read_lease_ms: Schema.NullOr(DiagnosticMetric),
  page_size: Schema.optionalKey(
    Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0))),
  ),
});
export type WalCheckpointMetadata = typeof WalCheckpointMetadata.Type;

export function walFramesWritten(
  previous: number | null,
  current: number | null,
  cycle: "same_cycle" | "reset" | "unknown",
): number | null {
  if (cycle !== "same_cycle" || previous === null || current === null) {
    return null;
  }
  const difference = current - previous;
  return Number.isSafeInteger(previous) &&
    Number.isSafeInteger(current) &&
    previous >= 0 &&
    difference >= 0
    ? difference
    : null;
}
