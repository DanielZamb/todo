import type { ClipboardEvent as ReactClipboardEvent } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import { attachToTask } from "./attachment-commands.ts";
import { attachmentInteraction } from "./attachment-interactions.ts";
import {
  ALLOWED_IMAGE_MIMES,
  type AttachmentDraftItem,
} from "./attachment-state.ts";
import type { Task, TaskCall } from "./commands.ts";

function findClipboardImageFile(
  clipboardData: DataTransfer | null | undefined,
): File | undefined {
  if (!clipboardData) return undefined;
  for (const file of Array.from(clipboardData.files ?? [])) {
    if (ALLOWED_IMAGE_MIMES.has(file.type.trim().toLowerCase())) return file;
  }
  for (const item of Array.from(clipboardData.items ?? [])) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file && ALLOWED_IMAGE_MIMES.has(file.type.trim().toLowerCase())) {
      return file;
    }
  }
  return undefined;
}

/** Wires OS multi-file selection and clipboard image paste for task Attachments. */
export function useAttachmentNativeHandlers({
  fileChooser,
  clipboard,
  canInteract,
  task,
  clearErrors,
  submitAttach,
  markResyncPending,
  onOpenBatchItems,
  onSubmitImageFile,
  onLocalError,
}: {
  readonly fileChooser?: DesktopBridge["fileChooser"];
  readonly clipboard?: DesktopBridge["clipboard"];
  readonly canInteract: boolean;
  readonly task: Pick<Task, "id" | "version">;
  readonly clearErrors: () => void;
  readonly submitAttach: (
    call: TaskCall,
    taskId: Task["id"],
    category: (typeof attachmentInteraction)["attachFile"],
    event: Event | undefined,
    onDone: () => void,
  ) => void;
  readonly markResyncPending: () => void;
  readonly onOpenBatchItems: (items: readonly AttachmentDraftItem[]) => void;
  readonly onSubmitImageFile: (
    file: File,
    source: "paste",
    event: Event | undefined,
  ) => void;
  readonly onLocalError: (message: string) => void;
}) {
  async function chooseFiles() {
    if (!fileChooser || !canInteract) return;
    try {
      const picked = await fileChooser.chooseFiles({
        title: "Attach files",
        buttonLabel: "Attach",
      });
      const first = picked[0];
      if (!first) return;
      if (picked.length === 1) {
        clearErrors();
        submitAttach(
          attachToTask(task.id, task.version, { kind: "file", path: first }),
          task.id,
          attachmentInteraction.attachFile,
          undefined,
          markResyncPending,
        );
        return;
      }
      onOpenBatchItems(picked.map((path) => ({ kind: "file" as const, path })));
    } catch {
      onLocalError("Could not open the file chooser.");
    }
  }

  function handlePaste(event: ReactClipboardEvent<HTMLElement>) {
    if (!canInteract) return;
    const directImage = findClipboardImageFile(event.clipboardData);
    if (directImage) {
      event.preventDefault();
      onSubmitImageFile(directImage, "paste", event.nativeEvent);
      return;
    }
    const target = event.target as HTMLElement | null;
    const plainText = event.clipboardData?.getData("text/plain") ?? "";
    const inTextField =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      Boolean(target?.isContentEditable);
    if ((inTextField && plainText.length > 0) || !clipboard?.readImage) return;
    const nativeEvent = event.nativeEvent;
    void clipboard
      .readImage()
      .then((payload) => {
        if (!payload) return;
        const file = new File([payload.bytes], payload.fileName, {
          type: payload.mimeType,
        });
        onSubmitImageFile(file, "paste", nativeEvent);
      })
      .catch(() => {});
  }

  return {
    canChooseFiles: Boolean(fileChooser),
    chooseFiles: () => {
      void chooseFiles();
    },
    handlePaste,
  };
}
