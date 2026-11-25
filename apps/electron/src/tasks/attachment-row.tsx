import type { AttachmentImage } from "@todo/contract";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog";
import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useState } from "react";
import { HiddenValue } from "../shell/hidden-value.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import {
  attachmentBadgeText,
  attachmentCardTitle,
  attachmentDisplayName,
  attachmentTarget,
  formatAttachmentSize,
  imageDataUrl,
  isJiraLabel,
  sanitizeErrorCopy,
  splitLocationPath,
  type TaskAttachment,
} from "./attachment-state.ts";
import { AttachmentsIcon } from "./attachments-icons.tsx";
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
  onQuickLabel,
  onAttachToTasks,
  onOpenLightbox,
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
  readonly onQuickLabel?: (
    nextLabel: string | null,
    event: Event | undefined,
  ) => void;
  readonly onAttachToTasks?: () => void;
  readonly onOpenLightbox?: () => void;
}) {
  const displayName = attachmentDisplayName(attachment, index);
  const cardTitle = attachmentCardTitle(attachment, index);
  const badge = attachmentBadgeText(attachment);
  const jira = isJiraLabel(attachment.label);
  const target = attachmentTarget(attachment);
  const previewUrl = preview ? imageDataUrl(preview) : undefined;
  const [failedPreviewUrl, setFailedPreviewUrl] = useState<string>();
  const previewFailed = Boolean(previewUrl && failedPreviewUrl === previewUrl);
  const showPreviewImage = Boolean(previewUrl && !previewFailed);
  const missingFile =
    attachmentMarkedMissing(attachment) || Boolean(desktop?.missing);
  const byteSize =
    attachment.kind === "image"
      ? (attachment as { readonly byte_size?: number }).byte_size
      : undefined;
  const pathParts = splitLocationPath(target);
  const safePreviewError = previewError
    ? sanitizeErrorCopy(previewError)
    : undefined;
  const safeDesktopError = desktop?.error
    ? sanitizeErrorCopy(desktop.error)
    : undefined;

  return (
    <div
      className="attachment-row"
      data-attachment-id={attachment.id}
      data-kind={attachment.kind}
      data-missing={missingFile || undefined}
    >
      <div className="attachment-preview">
        {showPreviewImage ? (
          onOpenLightbox ? (
            <button
              type="button"
              className="attachment-preview-button"
              aria-label={`Expand preview for ${cardTitle}`}
              onClick={onOpenLightbox}
            >
              <img
                className="attachment-thumb-img"
                src={previewUrl}
                alt={cardTitle}
                onError={() => setFailedPreviewUrl(previewUrl)}
              />
            </button>
          ) : (
            <img
              className="attachment-thumb-img"
              src={previewUrl}
              alt={cardTitle}
              onError={() => setFailedPreviewUrl(previewUrl)}
            />
          )
        ) : (
          <AttachmentsIcon
            name={
              attachment.kind === "link"
                ? "link"
                : attachment.kind === "image"
                  ? "image"
                  : "file"
            }
          />
        )}
      </div>

      <div className="attachment-main">
        <div className="attachment-title-line">
          {desktop ? (
            <button
              type="button"
              className="attachment-name"
              disabled={!desktop.canOpen || desktop.busyAction !== undefined}
              title={target}
              onClick={(event) => desktop.onOpen(event.nativeEvent)}
            >
              {cardTitle}
            </button>
          ) : (
            <span className="attachment-name" title={target}>
              {cardTitle}
            </span>
          )}
          {badge && (
            <span
              className="attachment-badge"
              data-jira={badge.jira || undefined}
              title={attachment.label}
            >
              {badge.text}
            </span>
          )}
        </div>

        <div className="attachment-meta-line">
          {attachment.kind === "image" && byteSize !== undefined ? (
            <span
              className="attachment-path attachment-copied-meta"
              title={target}
            >
              Copied image · {formatAttachmentSize(byteSize)}
            </span>
          ) : reveal ? (
            <HiddenValue
              label={displayName}
              value={target}
              profiler={profiler}
              showLabel={false}
            />
          ) : (
            <span className="attachment-path" title={target}>
              {pathParts.dir && (
                <span className="attachment-path-prefix">{pathParts.dir}</span>
              )}
              <span className="attachment-path-name">
                {pathParts.stem && (
                  <span className="attachment-filename-prefix">
                    {pathParts.stem}
                  </span>
                )}
                <span className="attachment-filename-tail">
                  {pathParts.tail}
                </span>
              </span>
            </span>
          )}
        </div>

        {missingFile && (
          <span
            className="attachment-missing"
            data-testid={`missing-attachment-${attachment.id}`}
          >
            Missing file
          </span>
        )}

        {attachment.kind === "image" && (
          <div className="attachment-preview-bar">
            <Button
              type="button"
              className="attachment-preview-toggle"
              data-testid={`preview-image-${attachment.id}`}
              disabled={isLoadingPreview}
              onClick={(event) => onTogglePreview(event.nativeEvent)}
            >
              {previewUrl ? "Hide preview" : "Preview image"}
            </Button>
            {previewUrl && onOpenLightbox && (
              <Button
                type="button"
                className="attachment-preview-toggle"
                onClick={onOpenLightbox}
              >
                <AttachmentsIcon name="expand" />
                View full size
              </Button>
            )}
          </div>
        )}

        {attachment.kind === "image" && previewUrl && (
          <div
            className="attachments-preview-frame"
            data-testid={`preview-frame-${attachment.id}`}
          >
            {previewFailed ? (
              <p className="attachment-preview-error" role="status">
                Couldn’t display image preview.
              </p>
            ) : onOpenLightbox ? (
              <button
                type="button"
                className="attachments-preview-frame-btn"
                aria-label={`Open full preview for ${cardTitle}`}
                onClick={onOpenLightbox}
              >
                <img
                  className="attachments-preview-img"
                  src={previewUrl}
                  alt={`Preview of ${cardTitle}`}
                  onError={() => setFailedPreviewUrl(previewUrl)}
                />
              </button>
            ) : (
              <img
                className="attachments-preview-img"
                src={previewUrl}
                alt={`Preview of ${cardTitle}`}
                onError={() => setFailedPreviewUrl(previewUrl)}
              />
            )}
          </div>
        )}

        {isEditingLabel && (
          <div className="attachments-label-form">
            <Input
              aria-label={`Label for ${displayName}`}
              value={labelDraft}
              readOnly={!canInteract}
              placeholder="Leave empty to clear label"
              onKeyDown={(event) => {
                if (event.key === "Enter" && canInteract) {
                  event.preventDefault();
                  onSaveLabel(event.nativeEvent);
                }
              }}
              onValueChange={onLabelDraftChange}
            />
            <div className="attachments-popover-actions">
              <Button type="button" disabled={busy} onClick={onCancelEditLabel}>
                Cancel
              </Button>
              <Button
                type="button"
                data-variant="solid"
                disabled={!canInteract}
                onClick={(event) => onSaveLabel(event.nativeEvent)}
              >
                Save label
              </Button>
            </div>
          </div>
        )}

        {isLoadingPreview && (
          <p className="attachments-status" role="status">
            Loading preview…
          </p>
        )}
        {safePreviewError && (
          <p className="attachments-error" role="alert">
            {safePreviewError}
          </p>
        )}
        {safeDesktopError && (
          <p className="attachments-error" role="alert">
            {safeDesktopError}
          </p>
        )}
      </div>

      <div className="attachment-row-actions">
        {desktop && (
          <>
            <Tooltip>
              <TooltipTrigger
                type="button"
                className="attachment-icon-btn"
                data-testid={`open-attachment-${attachment.id}`}
                aria-label={`Open ${displayName}`}
                disabled={!desktop.canOpen || desktop.busyAction !== undefined}
                onClick={(event) => desktop.onOpen(event.nativeEvent)}
              >
                <AttachmentsIcon name="externalLink" />
              </TooltipTrigger>
              <TooltipContent>
                {desktop.busyAction === "open"
                  ? "Opening…"
                  : `Open ${cardTitle}`}
              </TooltipContent>
            </Tooltip>
            {attachment.kind !== "link" && (
              <Tooltip>
                <TooltipTrigger
                  type="button"
                  className="attachment-icon-btn"
                  data-testid={`reveal-attachment-${attachment.id}`}
                  aria-label={`Reveal ${displayName} in Finder`}
                  disabled={
                    !desktop.canReveal || desktop.busyAction !== undefined
                  }
                  onClick={(event) => desktop.onReveal(event.nativeEvent)}
                >
                  <AttachmentsIcon name="folderOpen" />
                </TooltipTrigger>
                <TooltipContent>
                  {desktop.busyAction === "reveal"
                    ? "Revealing…"
                    : `Reveal ${cardTitle} in Finder`}
                </TooltipContent>
              </Tooltip>
            )}
          </>
        )}

        <Menu
          onAction={(value, details) => {
            if (value === "attach-many") onAttachToTasks?.();
            if (value === "mark-jira") onQuickLabel?.("jira", details.event);
            if (value === "edit-label") onToggleEditLabel();
            if (value === "clear-label") onQuickLabel?.(null, details.event);
          }}
        >
          <MenuTrigger
            type="button"
            className="attachment-icon-btn"
            aria-label={`Attachment actions for ${displayName}`}
            disabled={!canInteract}
          >
            <AttachmentsIcon name="more" />
          </MenuTrigger>
          <MenuContent align="end" className="attachment-menu">
            {attachment.kind !== "image" && onAttachToTasks && (
              <MenuItem value="attach-many">Attach to Tasks…</MenuItem>
            )}
            {!jira && onQuickLabel && (
              <MenuItem value="mark-jira">Mark as Jira draft</MenuItem>
            )}
            <MenuItem value="edit-label">
              {isEditingLabel ? "Close label" : "Edit label…"}
            </MenuItem>
            {attachment.label && onQuickLabel && (
              <MenuItem value="clear-label">Clear label</MenuItem>
            )}
          </MenuContent>
        </Menu>

        <AlertDialog>
          <AlertDialogTrigger
            type="button"
            className="attachment-icon-btn attachment-remove-btn"
            aria-label={`Remove ${displayName}`}
            disabled={!canInteract}
          >
            <AttachmentsIcon name="close" />
          </AlertDialogTrigger>
          <AlertDialogBackdrop className="attachments-dialog-backdrop" />
          <AlertDialogContent className="attachments-confirm-dialog">
            <div className="attachments-dialog-title-group">
              <AlertDialogTitle>Remove attachment?</AlertDialogTitle>
              <AlertDialogDescription>
                Remove “{cardTitle}” from this Task? Any file on disk stays
                intact.
              </AlertDialogDescription>
            </div>
            <div className="attachments-dialog-footer">
              <AlertDialogClose type="button">Cancel</AlertDialogClose>
              <AlertDialogClose
                type="button"
                value="confirm"
                data-variant="destructive"
                disabled={!canInteract}
                onClick={(event) => onDetach(event.nativeEvent)}
              >
                Remove
              </AlertDialogClose>
            </div>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
