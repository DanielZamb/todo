import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import {
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  useRef,
  useState,
} from "react";
import type { AttachmentKind } from "./attachment-state.ts";

export function AttachmentCompose({
  kind,
  targetText,
  nameText,
  labelText,
  canInteract,
  busy,
  unknown,
  onKindChange,
  onTargetChange,
  onNameChange,
  onLabelChange,
  onAttach,
  onOpenBatch,
  onPickImage,
}: {
  readonly kind: AttachmentKind;
  readonly targetText: string;
  readonly nameText: string;
  readonly labelText: string;
  readonly canInteract: boolean;
  readonly busy: boolean;
  readonly unknown: boolean;
  readonly onKindChange: (next: AttachmentKind) => void;
  readonly onTargetChange: (next: string) => void;
  readonly onNameChange: (next: string) => void;
  readonly onLabelChange: (next: string) => void;
  readonly onAttach: (event: Event | undefined) => void;
  readonly onOpenBatch: () => void;
  readonly onPickImage: (
    file: File,
    source: "picker" | "drop" | "paste",
    event: Event | undefined,
  ) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function onFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) onPickImage(file, "picker", event.nativeEvent);
  }

  function onDropzoneDrop(event: DragEvent<HTMLFieldSetElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) onPickImage(file, "drop", event.nativeEvent);
  }

  function onDropzonePaste(event: ClipboardEvent<HTMLFieldSetElement>) {
    const files = event.clipboardData?.files;
    const file = files && files.length > 0 ? files[0] : undefined;
    if (!file) return;
    event.preventDefault();
    onPickImage(file, "paste", event.nativeEvent);
  }

  return (
    <div className="attachments-compose">
      <RadioGroup<AttachmentKind>
        className="attachments-kind-row"
        aria-label="Attachment kind"
        value={kind}
        disabled={!canInteract}
        onValueChange={(next) => {
          if (next === "link" || next === "file" || next === "image") {
            onKindChange(next);
          }
        }}
      >
        {(["link", "file", "image"] as const).map((choice) => (
          <Radio key={choice} value={choice} className="attachments-chip">
            <RadioIndicator />
            {choice === "link"
              ? "Link URL"
              : choice === "file"
                ? "File path"
                : "Image path"}
          </Radio>
        ))}
      </RadioGroup>

      <Field name="attachment-target">
        <FieldLabel>{kind === "link" ? "URL" : "Absolute path"}</FieldLabel>
        <Input
          aria-label={kind === "link" ? "Attachment URL" : "Attachment path"}
          value={targetText}
          readOnly={!canInteract}
          placeholder={
            kind === "link" ? "https://example.com/notes" : "/path/to/file"
          }
          onValueChange={onTargetChange}
        />
      </Field>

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

      <div className="attachments-kind-row">
        <Button
          type="button"
          disabled={!canInteract}
          onClick={(event) => onAttach(event.nativeEvent)}
        >
          Attach
        </Button>
        <Button
          type="button"
          data-testid="open-attach-many"
          disabled={busy || unknown}
          onClick={onOpenBatch}
        >
          Batch attach…
        </Button>
      </div>

      <fieldset
        className="attachments-dropzone"
        data-dragging={dragging}
        aria-label="Upload image by choosing, dropping, or pasting"
        onDragOver={(event) => {
          if (!canInteract) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDropzoneDrop}
        onPaste={onDropzonePaste}
      >
        <span>
          Drop an image, paste here, or choose a PNG/JPEG/GIF/WebP file (max 20
          MiB).
        </span>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          className="sr-only"
          aria-label="Choose image file"
          onChange={onFileInputChange}
        />
        <div className="attachments-row-actions">
          <Button
            type="button"
            disabled={!canInteract}
            onClick={() => fileInputRef.current?.click()}
          >
            Choose image…
          </Button>
        </div>
      </fieldset>
    </div>
  );
}
