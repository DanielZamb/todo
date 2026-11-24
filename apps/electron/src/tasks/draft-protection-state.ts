import type { IntentOutcome } from "@todo/client-core";
import {
  type EditorDraft,
  editorDirty,
  hasFieldPart,
} from "./task-editor-state.ts";

export type PendingNavigation = {
  readonly kind: "task" | "profile";
  readonly targetId: string;
  readonly label: string;
  readonly proceed: () => void;
};

export type DraftProtectionPrompt = {
  readonly draft: EditorDraft;
  readonly target: PendingNavigation;
  readonly saving: boolean;
  readonly error?: string;
};

export function needsDraftProtection(
  draft: EditorDraft | undefined,
): draft is EditorDraft {
  return editorDirty(draft);
}

export function draftProtectionSaveState({
  draft,
  canWrite,
  saving,
  conflict,
}: {
  readonly draft: EditorDraft;
  readonly canWrite: boolean;
  readonly saving: boolean;
  readonly conflict?: boolean;
}): { readonly canSave: boolean; readonly reason?: string } {
  if (saving) return { canSave: false };
  if (!canWrite) {
    return {
      canSave: false,
      reason: "Offline: reconnect to save changes before switching.",
    };
  }
  if (conflict) {
    return {
      canSave: false,
      reason:
        "Resolve the standing conflict before leaving with these changes.",
    };
  }
  if (!hasFieldPart(draft) || draft.rule !== undefined) {
    return {
      canSave: false,
      reason:
        "This task has a parked recurrence draft. Discard it to leave or keep editing to save the series.",
    };
  }
  return { canSave: true };
}

export function draftSaveErrorMessage(outcome: IntentOutcome): string {
  switch (outcome.kind) {
    case "refused":
      return outcome.current
        ? `Version ${outcome.current.version} was accepted on the server. Keep editing to resolve the conflict.`
        : outcome.reason;
    case "failed":
      return outcome.error.message;
    case "unknown":
      return outcome.reason;
    case "stale_scope":
      return "Session or profile scope changed. Keep editing and check History.";
    case "unchanged":
    case "settled":
      return "";
  }
}
