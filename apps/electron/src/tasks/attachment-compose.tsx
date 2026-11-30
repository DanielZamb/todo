import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import {
  createFileInputController,
  FileInput,
  FileInputDropzone,
  FileInputTrigger,
  type FileInputValueChangeDetails,
} from "@ui-sdk/react/file-input";
import { Input } from "@ui-sdk/react/input";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { useState } from "react";
import {
  ATTACHMENT_IMAGE_LIMIT,
  type AttachmentKind,
  formatFileInputRejection,
  validateAttachmentDraft,
} from "./attachment-state.ts";
import { AttachmentsIcon } from "./attachments-icons.tsx";

const attachmentKinds = [
  { value: "link", label: "Link URL" },
  { value: "file", label: "File path" },
  { value: "image", label: "Image path" },
] as const;

export function AttachmentCompose({
  kind,
  targetText,
  nameText,
  labelText,
  addOpen,
  canInteract,
  busy,
  unknown,
  validationError,
  onAddOpenChange,
  onKindChange,
  onTargetChange,
  onNameChange,
  onLabelChange,
  onAttach,
  onOpenBatch,
  onChooseFiles,
  onPickImage,
  onRejectImage,
}: {
  readonly kind: AttachmentKind;
  readonly targetText: string;
  readonly nameText: string;
  readonly labelText: string;
  readonly addOpen: boolean;
  readonly canInteract: boolean;
  readonly busy: boolean;
  readonly unknown: boolean;
  readonly validationError?: string;
  readonly onAddOpenChange: (open: boolean) => void;
  readonly onKindChange: (next: AttachmentKind) => void;
  readonly onTargetChange: (next: string) => void;
  readonly onNameChange: (next: string) => void;
  readonly onLabelChange: (next: string) => void;
  readonly onAttach: (event: Event | undefined) => void;
  readonly onOpenBatch: () => void;
  readonly onChooseFiles?: () => void;
  readonly onPickImage: (
    file: File,
    source: "picker" | "drop" | "paste",
    event: Event | undefined,
  ) => void;
  readonly onRejectImage?: (message: string) => void;
}) {
  const [fileInputController] = useState(() => createFileInputController());
  const liveCheck =
    targetText.trim().length > 0 || targetText.includes("\0")
      ? validateAttachmentDraft(kind, targetText, nameText, labelText)
      : undefined;
  const displayedError =
    validationError ??
    (liveCheck && !liveCheck.ok ? liveCheck.error : undefined);

  function handleImageFiles(
    files: readonly File[],
    details: FileInputValueChangeDetails,
  ) {
    const file = files[0];
    if (!file) return;
    const source =
      details.reason === "drop"
        ? "drop"
        : details.reason === "paste"
          ? "paste"
          : "picker";
    onPickImage(file, source, details.event);
  }

  return (
    <div className="attachments-compose">
      <div className="attachments-toolbar">
        <Popover open={addOpen} onOpenChange={onAddOpenChange}>
          <PopoverTrigger
            type="button"
            className="attachments-toolbar-btn"
            data-testid="open-add-attachment"
            disabled={!canInteract}
          >
            <AttachmentsIcon name="plus" />
            Add link or file…
          </PopoverTrigger>
          <PopoverContent
            className="attachments-add-popover"
            align="start"
            sideOffset={6}
          >
            <div className="attachments-popover-head">
              <PopoverTitle>Add attachment</PopoverTitle>
              <PopoverDescription className="attachments-status">
                Attach a link URL, local file path, or image path.
              </PopoverDescription>
            </div>
            <SegmentedControl<AttachmentKind>
              className="attachments-kind-switch"
              aria-label="Attachment kind"
              value={kind}
              disabled={!canInteract}
              onValueChange={(next) => {
                if (next === "link" || next === "file" || next === "image") {
                  onKindChange(next);
                }
              }}
            >
              <SegmentedControlIndicator />
              {attachmentKinds.map((choice) => (
                <SegmentedControlItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>

            <Field name="attachment-target">
              <FieldLabel>
                {kind === "link" ? "URL" : "Absolute path"}
              </FieldLabel>
              <Input
                aria-label={
                  kind === "link" ? "Attachment URL" : "Attachment path"
                }
                aria-invalid={Boolean(displayedError) || undefined}
                value={targetText}
                readOnly={!canInteract}
                placeholder={
                  kind === "link"
                    ? "https://example.com/notes"
                    : "/path/to/file"
                }
                onValueChange={onTargetChange}
              />
            </Field>

            <div className="attachments-popover-meta">
              <Field name="attachment-name">
                <FieldLabel>Name (optional)</FieldLabel>
                <Input
                  aria-label="Attachment name"
                  value={nameText}
                  readOnly={!canInteract}
                  placeholder="Optional display name"
                  onValueChange={onNameChange}
                />
              </Field>

              <Field name="attachment-label">
                <FieldLabel>Label (optional)</FieldLabel>
                <Input
                  aria-label="Attachment label"
                  value={labelText}
                  readOnly={!canInteract}
                  placeholder="Optional label"
                  onValueChange={onLabelChange}
                />
              </Field>
            </div>

            {displayedError && (
              <p
                className="attachments-error attachments-inline-error"
                role="alert"
                data-testid="attachment-validation-error"
              >
                {displayedError}
              </p>
            )}

            <div className="attachments-popover-actions">
              <PopoverClose type="button" disabled={busy}>
                Cancel
              </PopoverClose>
              <Button
                type="button"
                data-variant="solid"
                disabled={
                  !canInteract || (liveCheck !== undefined && !liveCheck.ok)
                }
                onClick={(event) => onAttach(event.nativeEvent)}
              >
                Attach
              </Button>
            </div>
          </PopoverContent>
        </Popover>
        {onChooseFiles && (
          <Button
            type="button"
            className="attachments-toolbar-btn"
            data-testid="choose-attachment-files"
            disabled={!canInteract}
            onClick={onChooseFiles}
          >
            Choose files…
          </Button>
        )}

        <Button
          type="button"
          className="attachments-toolbar-btn"
          data-testid="open-attach-many"
          disabled={busy || unknown}
          onClick={onOpenBatch}
        >
          Batch attach…
        </Button>
      </div>

      <FileInput
        className="attachments-file-input"
        controller={fileInputController}
        accept={["image/png", "image/jpeg", "image/gif", "image/webp"]}
        maxSize={ATTACHMENT_IMAGE_LIMIT}
        minSize={1}
        maxFiles={1}
        value={[]}
        disabled={!canInteract}
        onValueChange={(files, details) => handleImageFiles(files, details)}
        onReject={(rejected) => {
          const first = rejected[0];
          if (first) onRejectImage?.(formatFileInputRejection(first.reasons));
        }}
      >
        <FileInputDropzone
          className="attachments-dropzone"
          aria-label="Upload image by choosing, dropping, or pasting"
        >
          {(state) => (
            <>
              <div className="attachments-dropzone-copy">
                <AttachmentsIcon name="upload" />
                <span>
                  {state.dragReject
                    ? "Unsupported file. Use a PNG, JPEG, GIF, or WebP image (max 20 MiB)."
                    : state.dragAccept
                      ? "Release to upload image."
                      : "Drop or paste a PNG, JPEG, GIF, or WebP image (max 20 MiB)."}
                </span>
              </div>
              <FileInputTrigger
                type="button"
                className="attachments-upload-trigger"
                aria-label="Choose image"
              >
                Choose image…
              </FileInputTrigger>
            </>
          )}
        </FileInputDropzone>
      </FileInput>
    </div>
  );
}
