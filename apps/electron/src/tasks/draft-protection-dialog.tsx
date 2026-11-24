import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import {
  type DraftProtectionPrompt,
  draftProtectionSaveState,
} from "./draft-protection-state.ts";
import "./task-editor-controls.css";

export function DraftProtectionDialog({
  prompt,
  canWrite,
  onSave,
  onDiscard,
  onCancel,
}: {
  readonly prompt: DraftProtectionPrompt | undefined;
  readonly canWrite: boolean;
  readonly onSave: (event: Event) => void;
  readonly onDiscard: (event: Event) => void;
  readonly onCancel: (event: Event | undefined) => void;
}) {
  if (!prompt) return null;

  const saveState = draftProtectionSaveState({
    draft: prompt.draft,
    canWrite,
    saving: prompt.saving,
  });
  const destination =
    prompt.target.kind === "profile"
      ? `profile "${prompt.target.label}"`
      : `"${prompt.target.label}"`;

  return (
    <Dialog
      open={true}
      onOpenChange={(next, details) => {
        if (!next && !prompt.saving) onCancel(details.event);
      }}
    >
      <DialogBackdrop />
      <DialogContent
        className="dialog-card"
        data-testid="draft-protection-dialog"
      >
        <DialogTitle>Unsaved changes</DialogTitle>
        <DialogDescription>
          You have unsaved edits on &ldquo;{prompt.draft.base.title}&rdquo;.
          Save changes before opening {destination}?
        </DialogDescription>
        {(prompt.error || saveState.reason) && (
          <p className="draft-protection-error" role="alert">
            {prompt.error ?? saveState.reason}
          </p>
        )}
        <div className="draft-protection-actions">
          <Button
            type="button"
            className="task-edit-btn"
            data-testid="draft-protection-cancel"
            disabled={prompt.saving}
            onClick={(event) => onCancel(event.nativeEvent)}
          >
            Keep editing
          </Button>
          <Button
            type="button"
            className="task-edit-btn"
            data-testid="draft-protection-discard"
            disabled={prompt.saving}
            onClick={(event) => onDiscard(event.nativeEvent)}
          >
            Discard and leave
          </Button>
          <Button
            type="button"
            className="task-edit-btn"
            data-variant="solid"
            data-testid="draft-protection-save"
            disabled={!saveState.canSave}
            onClick={(event) => onSave(event.nativeEvent)}
          >
            {prompt.saving ? "Saving…" : "Save and continue"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
