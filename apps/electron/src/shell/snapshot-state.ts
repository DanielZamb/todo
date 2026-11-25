import type {
  SnapshotList,
  SnapshotManifest,
  SnapshotOpResult,
  SnapshotPruneReport,
  SnapshotRestoreReport,
} from "../session/session-snapshots.ts";
import { commitLayout, type ShellInteraction } from "./interaction.ts";

export const MAX_SNAPSHOT_REASON = 1_000;
export const DEFAULT_SNAPSHOT_REASON = "manual";

export type SnapshotReasonKind = "pre-change" | "daily" | "manual";

export function normalizeSnapshotReason(
  raw: string,
):
  | { readonly ok: true; readonly reason: string }
  | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim();
  const reason = trimmed.length === 0 ? DEFAULT_SNAPSHOT_REASON : trimmed;
  if (reason.length > MAX_SNAPSHOT_REASON) {
    return {
      ok: false,
      error: `Reason must be at most ${MAX_SNAPSHOT_REASON} characters.`,
    };
  }
  return { ok: true, reason };
}

export function snapshotReasonKind(reason: string): SnapshotReasonKind {
  if (
    reason.startsWith("pre-") ||
    reason.startsWith("before Profile delete ") ||
    reason.startsWith("before import ")
  ) {
    return "pre-change";
  }
  if (reason === "daily") return "daily";
  return "manual";
}

export function formatByteSize(bytes: number): string {
  const safe = Math.max(0, bytes);
  if (safe < 1024) return `${safe} B`;
  const kb = safe / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatSnapshotTimestamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ms));
}

export function totalSnapshotTasks(
  counts: SnapshotManifest["task_counts"],
): number {
  let total = 0;
  for (const row of counts) total += row.count;
  return total;
}

export function sortSnapshotsNewestFirst(
  snapshots: SnapshotList["snapshots"],
): readonly SnapshotManifest[] {
  return [...snapshots].sort(
    (a, b) =>
      b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
  );
}

export function formatRestoreImpact(report: SnapshotRestoreReport): string {
  const beforeTasks = report.task_counts.reduce(
    (sum, row) => sum + row.before,
    0,
  );
  const afterTasks = report.task_counts.reduce(
    (sum, row) => sum + row.after,
    0,
  );
  const deltaSign = report.seq_delta >= 0 ? "+" : "";
  if (report.dry_run) {
    return `Preview: op log seq ${report.seq_before} -> ${report.seq_after} (${deltaSign}${report.seq_delta}), ${beforeTasks} -> ${afterTasks} Tasks. A "pre-restore" Snapshot is taken automatically before applying; Purged Task ids and credentials survive.`;
  }
  const safety = report.safety_snapshot
    ? ` Safety copy: ${report.safety_snapshot.id}.`
    : "";
  return `Restored database to generation ${report.generation} (seq ${report.seq_before} -> ${report.seq_after}, ${beforeTasks} -> ${afterTasks} Tasks).${safety}`;
}

export function formatPruneSummary(report: SnapshotPruneReport): string {
  const count = report.removed.length;
  const noun = count === 1 ? "Snapshot" : "Snapshots";
  if (report.dry_run) {
    return count === 0
      ? `No Snapshots to prune (${report.retained} retained).`
      : `Preview: would remove ${count} ${noun} and retain ${report.retained}.`;
  }
  return `Pruned ${count} ${noun}; ${report.retained} retained.`;
}

export function snapshotErrorMessage<T>(
  result: Exclude<SnapshotOpResult<T>, { readonly kind: "ok" | "aborted" }>,
): string {
  switch (result.kind) {
    case "forbidden":
      return "Snapshots require the Owner's passphrase session. Access Tokens cannot list, create, restore, or prune Snapshots.";
    case "not_found":
      return result.message || "That Snapshot no longer exists.";
    case "offline":
      return result.message;
    case "stale_scope":
      return "The active session changed before this Snapshot operation finished.";
    case "refused":
    case "failed":
      return result.message;
  }
}

export type SnapshotSettingsInitialState = {
  readonly status?: "loading" | "ready" | "error";
  readonly snapshots?: readonly SnapshotManifest[];
  readonly lastSnapshotAt?: string | null;
  readonly error?: string;
  readonly forbidden?: boolean;
  readonly reasonDraft?: string;
  readonly reasonError?: string;
  readonly detail?: SnapshotManifest;
  readonly restoreTarget?: SnapshotManifest;
  readonly restorePreview?: SnapshotRestoreReport;
  readonly restoreResult?: SnapshotRestoreReport;
  readonly restoreBusy?: boolean;
  readonly restoreError?: string;
  readonly pruneOpen?: boolean;
  readonly prunePreview?: SnapshotPruneReport;
  readonly pruneResult?: SnapshotPruneReport;
  readonly pruneBusy?: boolean;
  readonly pruneError?: string;
  readonly notice?: string;
};

export function dismissRestoreDialog(params: {
  readonly busy: boolean;
  readonly hasTarget: boolean;
  readonly hasResult: boolean;
  readonly event: Event | undefined;
  readonly startCancel: (
    event: Event | undefined,
  ) => ShellInteraction | undefined;
  readonly abortInFlight: () => void;
  readonly resetDialog: () => void;
}) {
  if (params.busy) return;
  const cancelling = params.hasTarget && !params.hasResult;
  const interaction = cancelling ? params.startCancel(params.event) : undefined;
  if (cancelling) {
    params.abortInFlight();
  }
  params.resetDialog();
  if (interaction) {
    commitLayout(interaction, "completed");
  }
}
