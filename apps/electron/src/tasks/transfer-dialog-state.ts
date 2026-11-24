import {
  decodeConflictBody,
  decodeExternalIdConflict,
  decodeInvalidTaskMessage,
  type IntentOutcome,
  type ProfileSnapshot,
} from "@todo/client-core";
import type { TaskWrite } from "@todo/contract";
import type { ProfileRequestResult } from "../session/session-requests.ts";
import { commitLayout, type ShellInteraction } from "../shell/interaction.ts";
import type { ProfileId, Task } from "./commands.ts";

export type TransferMode = "move" | "copy";

export type TransferDestination = Pick<
  ProfileSnapshot["catalog"]["profile"],
  "id" | "name"
>;

export type TransferPreviewSummary = {
  readonly mode: TransferMode;
  readonly destinationName: string;
  readonly projectSummary: string;
  readonly tagSummary: string;
  readonly recurrenceDetached: boolean;
  readonly removedDependencies: readonly {
    readonly key: string;
    readonly dependent: string;
    readonly blocker: string;
  }[];
  readonly attachmentSummary: string;
  readonly externalIdSummary: string;
};

export type TransferSettled = {
  readonly mode: TransferMode;
  readonly destinationId: ProfileId;
  readonly destinationName: string;
  readonly taskId: Task["id"];
  readonly title: string;
};

export type TransferFailureView =
  | {
      readonly kind: "conflict";
      readonly message: string;
      readonly latest: Task | null;
    }
  | {
      readonly kind: "external_id_conflict";
      readonly message: string;
      readonly externalId: string;
      readonly profileId: ProfileId;
    }
  | { readonly kind: "message"; readonly message: string };

export function eligibleDestinations(
  profiles: readonly TransferDestination[],
  sourceProfileId: ProfileId,
): readonly TransferDestination[] {
  return profiles.filter((profile) => profile.id !== sourceProfileId);
}

export function hasTransferDrift(
  drawnVersion: Task["version"],
  liveTask: Task | undefined,
): boolean {
  return liveTask !== undefined && liveTask.version !== drawnVersion;
}

export function formatTransferBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function summarizeTransferPreview({
  mode,
  sourceTask,
  preview,
  sourceCatalog,
  destinationName,
  titleOf,
}: {
  readonly mode: TransferMode;
  readonly sourceTask: Task;
  readonly preview: TaskWrite;
  readonly sourceCatalog: Pick<ProfileSnapshot["catalog"], "projects" | "tags">;
  readonly destinationName: string;
  readonly titleOf: (id: Task["id"]) => string;
}): TransferPreviewSummary {
  const projectName =
    sourceTask.project_id === null
      ? undefined
      : (sourceCatalog.projects.find((p) => p.id === sourceTask.project_id)
          ?.name ?? sourceTask.project_id);
  const projectSummary = projectName
    ? `Project "${projectName}" resolved by name in ${destinationName}`
    : "No Project";

  const tagNames = sourceTask.tags.map(
    (tagId) => sourceCatalog.tags.find((t) => t.id === tagId)?.name ?? tagId,
  );
  const tagSummary =
    tagNames.length > 0
      ? `Tags (${tagNames.join(", ")}) resolved by name in ${destinationName}`
      : "No Tags";

  const removedDependencies = (preview.removed_dependencies ?? []).map(
    (edge) => ({
      key: `${edge.dependent_id}:${edge.blocker_id}`,
      dependent: titleOf(edge.dependent_id),
      blocker: titleOf(edge.blocker_id),
    }),
  );

  const attachmentCount = sourceTask.attachments?.length ?? 0;
  let attachmentSummary = "None";
  if (attachmentCount > 0) {
    if (
      mode === "copy" &&
      preview.managed_image_count !== undefined &&
      preview.managed_image_bytes !== undefined
    ) {
      attachmentSummary =
        preview.managed_image_count > 0
          ? `${attachmentCount} attachment(s) (${preview.managed_image_count} managed image(s), ${formatTransferBytes(preview.managed_image_bytes)} duplicated)`
          : `${attachmentCount} attachment(s) (references kept)`;
    } else {
      attachmentSummary = `${attachmentCount} attachment(s) carried over`;
    }
  }

  const hasExternalId = sourceTask.external_id != null;
  const externalIdSummary = !hasExternalId
    ? "None"
    : mode === "copy"
      ? "Cleared on Copy (original Task keeps its External id)"
      : "Kept on Move (must be unique in destination Profile)";

  return {
    mode,
    destinationName,
    projectSummary,
    tagSummary,
    recurrenceDetached: sourceTask.occurrence !== null,
    removedDependencies,
    attachmentSummary,
    externalIdSummary,
  };
}

export type TransferFailureInput =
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

function inspectTransferRefusal(
  mode: TransferMode,
  status: number,
  body: unknown,
  reason: string,
  current: Task | null,
): TransferFailureView {
  const conflict = decodeConflictBody(body);
  if (status === 409 || conflict) {
    return {
      kind: "conflict",
      message: `This Task changed on the server. Reload the latest Version before trying ${mode === "move" ? "Move" : "Copy"} again.`,
      latest: conflict?.latest ?? current,
    };
  }
  const externalCollision = decodeExternalIdConflict(body);
  if (externalCollision) {
    return {
      kind: "external_id_conflict",
      message: externalCollision.message,
      externalId: externalCollision.details.external_id,
      profileId: externalCollision.details.profile_id,
    };
  }
  const invalidMsg = decodeInvalidTaskMessage(body);
  if (status === 403) {
    return {
      kind: "message",
      message:
        "You need access to both the source and destination Profiles to transfer this Task.",
    };
  }
  if (status === 404) {
    return {
      kind: "message",
      message: "The Task or destination Profile is no longer available.",
    };
  }
  return { kind: "message", message: invalidMsg ?? reason };
}

export function formatTransferFailure(
  mode: TransferMode,
  input: TransferFailureInput,
): TransferFailureView {
  if (input.kind === "request") {
    const { result } = input;
    if (result.kind === "offline")
      return { kind: "message", message: result.message };
    if (result.kind === "stale_scope") {
      return {
        kind: "message",
        message: "The active session changed before the transfer finished.",
      };
    }
    if (result.kind === "failed")
      return { kind: "message", message: result.message };
    return inspectTransferRefusal(
      mode,
      result.refusal.status,
      result.refusal.body,
      result.reason,
      result.current,
    );
  }
  const { outcome } = input;
  switch (outcome.kind) {
    case "refused":
      return inspectTransferRefusal(
        mode,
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
          "The authorized scope changed. Check History before transferring again.",
      };
  }
}

export function dismissTransferDialog(params: {
  readonly busy: boolean;
  readonly event: Event | undefined;
  readonly startDismiss: (
    event: Event | undefined,
  ) => ShellInteraction | undefined;
  readonly abortInFlight: () => void;
  readonly closeDialog: () => void;
}) {
  if (params.busy) return;
  const interaction = params.startDismiss(params.event);
  params.abortInFlight();
  params.closeDialog();
  if (interaction) {
    commitLayout(interaction, "completed");
  }
}
