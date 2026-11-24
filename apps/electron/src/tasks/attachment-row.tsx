import type { AttachmentImage } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { HiddenValue } from "../shell/hidden-value.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import {
  attachmentDisplayName,
  attachmentTarget,
  imageDataUrl,
  type TaskAttachment,
} from "./attachment-state.ts";
import {
  type AttachmentDesktopRowState,
  attachmentMarkedMissing,
} from "./use-attachment-desktop.ts";

export function AttachmentRow({
  attachment,
  index,
  reveal,
  profiler,
  canInteract,
  busy,
  preview,
  isLoadingPreview,
  previewError,
  isEditingLabel,
  labelDraft,
  onLabelDraftChange,
  onTogglePreview,
  onToggleEditLabel,
  onSaveLabel,
  onCancelEditLabel,
  onDetach,
  desktop,
}: {
  readonly attachment: TaskAttachment;
  readonly index: number;
  readonly reveal: boolean;
  readonly profiler?: ShellProfiler;
  readonly canInteract: boolean;
  readonly busy: boolean;
  readonly preview?: AttachmentImage;
  readonly isLoadingPreview: boolean;
  readonly previewError?: string;
  readonly isEditingLabel: boolean;
  readonly labelDraft: string;
  readonly onLabelDraftChange: (next: string) => void;
  readonly onTogglePreview: (event: Event | undefined) => void;
  readonly onToggleEditLabel: () => void;
  readonly onSaveLabel: (event: Event | undefined) => void;
  readonly onCancelEditLabel: () => void;
  readonly onDetach: (event: Event | undefined) => void;
  readonly desktop?: AttachmentDesktopRowState;
}) {
  const name = attachmentDisplayName(attachment, index);
  const target = attachmentTarget(attachment);
  const previewUrl = preview ? imageDataUrl(preview) : undefined;
  const missingFile =
    attachmentMarkedMissing(attachment) || Boolean(desktop?.missing);

  return (
    <div data-attachment-id={attachment.id}>
      <dt>{name}</dt>
      <dd>
        {reveal ? (
          <HiddenValue
            label={name}
            value={target}
            profiler={profiler}
            showLabel={false}
          />
        ) : (
          target
        )}
        {missingFile && (
          <span
            className="attachments-status"
            data-testid={`missing-attachment-${attachment.id}`}
          >
            {" "}
            Missing file
          </span>
        )}

        <div className="attachments-row-actions">
          {desktop && (
            <>
              <Button
                type="button"
                data-testid={`open-attachment-${attachment.id}`}
                aria-label={`Open ${name}`}
                disabled={!desktop.canOpen || desktop.busyAction !== undefined}
                onClick={(event) => desktop.onOpen(event.nativeEvent)}
              >
                {desktop.busyAction === "open" ? "Opening…" : "Open"}
              </Button>
              {attachment.kind !== "link" && (
                <Button
                  type="button"
                  data-testid={`reveal-attachment-${attachment.id}`}
                  aria-label={`Reveal ${name} in Finder`}
                  disabled={
                    !desktop.canReveal || desktop.busyAction !== undefined
                  }
                  onClick={(event) => desktop.onReveal(event.nativeEvent)}
                >
                  {desktop.busyAction === "reveal" ? "Revealing…" : "Reveal"}
                </Button>
              )}
            </>
          )}
          {attachment.kind === "image" && (
            <Button
              type="button"
              data-testid={`preview-image-${attachment.id}`}
              disabled={isLoadingPreview}
              onClick={(event) => onTogglePreview(event.nativeEvent)}
            >
              {previewUrl ? "Hide preview" : "Preview image"}
            </Button>
          )}
          <Button
            type="button"
            disabled={!canInteract}
            onClick={onToggleEditLabel}
          >
            {isEditingLabel ? "Close label" : "Edit label"}
          </Button>
          <Button
            type="button"
            disabled={!canInteract}
            onClick={(event) => onDetach(event.nativeEvent)}
          >
            Detach
          </Button>
        </div>

        {isEditingLabel && (
          <div className="attachments-label-form">
            <Input
              aria-label={`Label for ${name}`}
              value={labelDraft}
              readOnly={!canInteract}
              placeholder="Leave empty to clear label"
              onValueChange={onLabelDraftChange}
            />
            <div className="attachments-row-actions">
              <Button
                type="button"
                disabled={!canInteract}
                onClick={(event) => onSaveLabel(event.nativeEvent)}
              >
                Save label
              </Button>
              <Button type="button" disabled={busy} onClick={onCancelEditLabel}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {isLoadingPreview && (
          <p className="attachments-status" role="status">
            Loading preview…
          </p>
        )}
        {previewError && (
          <p className="attachments-error" role="alert">
            {previewError}
          </p>
        )}
        {desktop?.error && (
          <p className="attachments-error" role="alert">
            {desktop.error}
          </p>
        )}
        {previewUrl && (
          <div className="attachments-preview-frame">
            <img
              className="attachments-preview-img"
              src={previewUrl}
              alt={name}
            />
          </div>
        )}
      </dd>
    </div>
  );
}
