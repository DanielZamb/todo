import {
  decodeConflictBody,
  decodeHasDependenciesRefusal,
  decodeInvalidTaskMessage,
  decodePurgeRequiresDelete,
  decodePurgeStoppedBySnapshot,
  type IntentOutcome,
} from "@todo/client-core";
import type { TaskWrite } from "@todo/contract";
import type { ProfileRequestResult } from "../session/session-requests.ts";
import { commitLayout, type ShellInteraction } from "../shell/interaction.ts";
import type { Task } from "./commands.ts";

export type DeleteDialogPhase =
  | "review"
  | "deleted"
  | "purge_preview"
  | "purged";

export type RemovedEdgeSummary = {
  readonly key: string;
  readonly dependent: string;
  readonly blocker: string;
};

export type AffectedVersionSummary = {
  readonly id: Task["id"];
  readonly title: string;
  readonly fromVersion: number;
  readonly toVersion: number;
};

export type DeletePreviewSummary = {
  readonly confirmFromVersion: Task["version"];
  readonly dependencyFingerprint: string | undefined;
  readonly removedDependencies: readonly RemovedEdgeSummary[];
  readonly affectedVersions: readonly AffectedVersionSummary[];
  readonly hasDependencies: boolean;
};

export type DeleteFailureView =
  | {
      readonly kind: "conflict";
      readonly message: string;
      readonly latest: Task | null;
    }
  | {
      readonly kind: "dependencies_changed";
      readonly message: string;
      readonly dependencies: readonly RemovedEdgeSummary[];
    }
  | {
      readonly kind: "requires_delete";
      readonly message: string;
      readonly latest: Task;
    }
  | {
      readonly kind: "snapshot_stopped";
      readonly message: string;
      readonly snapshotId?: string;
    }
  | { readonly kind: "message"; readonly message: string };

export function summarizeDeletePreview(
  drawnVersion: Task["version"],
  reply: TaskWrite,
  titleOf: (id: Task["id"]) => string,
): DeletePreviewSummary {
  const removedDependencies = (reply.removed_dependencies ?? []).map(
    (edge) => ({
      key: `${edge.dependent_id}:${edge.blocker_id}`,
      dependent: titleOf(edge.dependent_id),
      blocker: titleOf(edge.blocker_id),
    }),
  );
  const affectedVersions = (reply.affected_versions ?? []).map((change) => ({
    id: change.id,
    title: titleOf(change.id),
    fromVersion: change.from_version,
    toVersion: change.to_version,
  }));
  return {
    confirmFromVersion: reply.confirm_from_version ?? drawnVersion,
    dependencyFingerprint: reply.dependency_fingerprint,
    removedDependencies,
    affectedVersions,
    hasDependencies: removedDependencies.length > 0,
  };
}

export function nextDeletedVersion(
  fromVersion: Task["version"],
): Task["version"] {
  return (fromVersion + 1) as Task["version"];
}

export function hasDeleteDrift(
  drawnVersion: Task["version"],
  liveTask: Task | undefined,
): boolean {
  return liveTask !== undefined && liveTask.version !== drawnVersion;
}

export type DeleteFailureInput =
  | {
      readonly kind: "outcome";
      readonly outcome: Exclude<
        IntentOutcome,
        { kind: "settled" | "unchanged" }
      >;
    }
  | {
      readonly kind: "request";
      readonly result: Exclude<
        ProfileRequestResult<unknown>,
        { readonly kind: "ok" | "aborted" }
      >;
    };

function refusalStatusMessage(status: number, fallback: string): string {
  if (status === 401) return "Sign in again before managing Tasks.";
  if (status === 403)
    return "You do not have permission to delete or purge Tasks.";
  if (status === 404) return "That Task no longer exists.";
  return fallback;
}

export function formatDeleteFailure(
  input: DeleteFailureInput,
  titleOf: (id: Task["id"]) => string,
): DeleteFailureView {
  if (input.kind === "request") {
    const { result } = input;
    if (result.kind === "offline")
      return { kind: "message", message: result.message };
    if (result.kind === "stale_scope") {
      return {
        kind: "message",
        message: "The active session changed before this review finished.",
      };
    }
    if (result.kind === "failed") {
      return { kind: "message", message: result.message };
    }
    return inspectDeleteRefusal(
      result.refusal.status,
      result.refusal.body,
      result.reason,
      result.current,
      titleOf,
    );
  }
  const { outcome } = input;
  switch (outcome.kind) {
    case "refused":
      return inspectDeleteRefusal(
        outcome.refusal.status,
        outcome.refusal.body,
        outcome.reason,
        outcome.current,
        titleOf,
      );
    case "failed":
      return { kind: "message", message: outcome.error.message };
    case "unknown":
      return { kind: "message", message: outcome.reason };
    case "stale_scope":
      return {
        kind: "message",
        message:
          "The authorized scope changed. Check History before trying again.",
      };
  }
}

function inspectDeleteRefusal(
  status: number,
  body: unknown,
  reason: string,
  current: Task | null,
  titleOf: (id: Task["id"]) => string,
): DeleteFailureView {
  const conflict = decodeConflictBody(body);
  if (status === 409 || conflict) {
    return {
      kind: "conflict",
      message:
        "This Task changed on the server. Reload the latest Version before deleting.",
      latest: conflict?.latest ?? current,
    };
  }
  const hasDeps = decodeHasDependenciesRefusal(body);
  if (hasDeps) {
    return {
      kind: "dependencies_changed",
      message: hasDeps.message,
      dependencies: hasDeps.details.dependencies.map((edge) => ({
        key: `${edge.dependent_id}:${edge.blocker_id}`,
        dependent: titleOf(edge.dependent_id),
        blocker: titleOf(edge.blocker_id),
      })),
    };
  }
  const invalidMsg = decodeInvalidTaskMessage(body);
  if (invalidMsg === "stale_generation") {
    return {
      kind: "message",
      message: "The database generation changed. Review this Task again.",
    };
  }
  return {
    kind: "message",
    message: refusalStatusMessage(status, invalidMsg ?? reason),
  };
}

export function formatPurgeFailure(
  input: DeleteFailureInput,
): DeleteFailureView {
  if (input.kind === "request") {
    const { result } = input;
    if (result.kind === "offline")
      return { kind: "message", message: result.message };
    if (result.kind === "stale_scope") {
      return {
        kind: "message",
        message: "The active session changed before Purge finished.",
      };
    }
    if (result.kind === "failed") {
      return { kind: "message", message: result.message };
    }
    return inspectPurgeRefusal(
      result.refusal.status,
      result.refusal.body,
      result.reason,
      result.current,
    );
  }
  const { outcome } = input;
  switch (outcome.kind) {
    case "refused":
      return inspectPurgeRefusal(
        outcome.refusal.status,
        outcome.refusal.body,
        outcome.reason,
        outcome.current,
      );
    case "failed":
      return { kind: "message", message: outcome.error.message };
    case "unknown":
      return { kind: "message", message: outcome.reason };
    case "stale_scope":
      return {
        kind: "message",
        message:
          "The authorized scope changed. Check History before purging again.",
      };
  }
}

function inspectPurgeRefusal(
  status: number,
  body: unknown,
  reason: string,
  current: Task | null,
): DeleteFailureView {
  const conflict = decodeConflictBody(body);
  if (status === 409 || conflict) {
    return {
      kind: "conflict",
      message:
        "This Task changed on the server. Reload the latest Version before purging.",
      latest: conflict?.latest ?? current,
    };
  }
  // PurgeStoppedBySnapshot also matches InvalidTaskInput, so check it first.
  const snapshot = decodePurgeStoppedBySnapshot(body);
  if (snapshot) {
    const snapshotId = snapshot.details.snapshot_id;
    return {
      kind: "snapshot_stopped",
      message: snapshotId
        ? `Purge stopped because Snapshot ${snapshotId} failed integrity verification.`
        : `Purge stopped because the Snapshots folder failed integrity verification: ${snapshot.message}`,
      ...(snapshotId === undefined ? {} : { snapshotId }),
    };
  }
  const requiresDelete = decodePurgeRequiresDelete(body);
  if (requiresDelete) {
    return {
      kind: "requires_delete",
      message:
        "This Task is still active. Delete it before purging permanently.",
      latest: requiresDelete.latest,
    };
  }
  const invalidMsg = decodeInvalidTaskMessage(body);
  if (invalidMsg === "stale_generation") {
    return {
      kind: "message",
      message: "The database generation changed. Preview Purge again.",
    };
  }
  return {
    kind: "message",
    message: refusalStatusMessage(status, invalidMsg ?? reason),
  };
}

export function dismissDeleteDialog(params: {
  readonly busy: boolean;
  readonly phase: DeleteDialogPhase;
  readonly event: Event | undefined;
  readonly startCancel: (
    event: Event | undefined,
  ) => ShellInteraction | undefined;
  readonly abortInFlight: () => void;
  readonly closeDialog: () => void;
}) {
  if (params.busy) return;
  const completed = params.phase === "deleted" || params.phase === "purged";
  const interaction = completed ? undefined : params.startCancel(params.event);
  if (!completed) {
    params.abortInFlight();
  }
  params.closeDialog();
  if (interaction) {
    commitLayout(interaction, "completed");
  }
}

export function reloadDeleteDialog(params: {
  readonly phase: DeleteDialogPhase;
  readonly failure: DeleteFailureView | undefined;
  readonly liveTask: Task | undefined;
  readonly event: Event | undefined;
  readonly setDrawnTask: (task: Task) => void;
  readonly setDeletedVersion: (version: Task["version"]) => void;
  readonly clearFailure: () => void;
  readonly resetToReview: () => void;
  readonly loadPurgePreview: (
    taskId: Task["id"],
    version: Task["version"],
  ) => void;
  readonly loadDeletePreview: (task: Task, event: Event | undefined) => void;
}) {
  const candidate =
    (params.failure?.kind === "conflict" ||
      params.failure?.kind === "requires_delete") &&
    params.failure.latest
      ? params.failure.latest
      : params.liveTask;
  if (!candidate) return;
  params.setDrawnTask(candidate);
  params.setDeletedVersion(candidate.version);
  params.clearFailure();
  if (
    params.phase === "purge_preview" &&
    params.failure?.kind !== "requires_delete" &&
    candidate.deleted_at != null
  ) {
    params.loadPurgePreview(candidate.id, candidate.version);
  } else {
    params.resetToReview();
    params.loadDeletePreview(candidate, params.event);
  }
}
