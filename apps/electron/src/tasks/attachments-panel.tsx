import type { IntentOutcome } from "@todo/client-core";
import type { AttachmentImage } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { useEffect, useRef, useState } from "react";
import { AttachManyDialog } from "./attach-many-dialog.tsx";
import {
  attachToTask,
  detachFromTask,
  labelTaskAttachment,
  uploadTaskImage,
} from "./attachment-commands.ts";
import { AttachmentCompose } from "./attachment-compose.tsx";
import { useAttachmentNativeHandlers } from "./attachment-native-hooks.ts";
import { attachmentInteraction } from "./attachment-interactions.ts";
import { AttachmentRow } from "./attachment-row.tsx";
import {
  type AttachmentDraftItem,
  type AttachmentDrawn,
  type AttachmentKind,
  attachmentCardTitle,
  bytesToBase64,
  captureAttachmentDrawn,
  draftFromAttachment,
  formatAttachmentSize,
  formatAttachmentWriteError,
  hasAttachmentSnapshotDrifted,
  imageDataUrl,
  type TaskAttachment,
  validateAttachmentDraft,
  validateAttachmentLabel,
  validateImageUpload,
} from "./attachment-state.ts";
import { AttachmentsIcon } from "./attachments-icons.tsx";
import {
  AttachmentsPreviewDialog,
  useAttachmentPreviews,
} from "./attachments-preview-dialog.tsx";
import type { Task } from "./commands.ts";
import type { DependencyEditing } from "./dependency-dialog.tsx";
import { useTaskWrite } from "./task-write.ts";
import { useAttachmentDesktop } from "./use-attachment-desktop.ts";
import "./attachments.css";

export type AttachmentEditing = DependencyEditing;

export type AttachmentsPanelInitialState = {
  readonly previews?: Readonly<Record<string, AttachmentImage>>;
  readonly previewErrors?: Readonly<Record<string, string>>;
  readonly editingLabelId?: string;
  readonly labelDraft?: string;
  readonly kind?: AttachmentKind;
  readonly targetText?: string;
  readonly nameText?: string;
  readonly labelText?: string;
  readonly validationError?: string;
  readonly writeState?: IntentOutcome;
  readonly batchOpen?: boolean;
};

type PendingResync = {
  readonly taskId: Task["id"];
  readonly fromVersion: number;
  readonly fromSeq: number;
};

export function AttachmentsPanel({
  editing,
  reveal,
  initial,
}: {
  editing: AttachmentEditing;
  reveal: boolean;
  initial?: AttachmentsPanelInitialState;
}) {
  const write = useTaskWrite<HTMLDivElement>(
    editing.session,
    editing.snapshot.profile_id,
    editing.profiler,
  );
  const desktop = useAttachmentDesktop({
    desktop: editing.desktop,
    profiler: editing.profiler,
    scopeKey: `${editing.snapshot.profile_id}:${editing.task.id}`,
    surfaceRef: write.surface,
  });
  const [drawn, setDrawn] = useState<AttachmentDrawn>(() =>
    captureAttachmentDrawn(editing.snapshot, editing.task),
  );
  const [seedWriteState, setSeedWriteState] = useState<
    IntentOutcome | undefined
  >(() => initial?.writeState);
  const [addOpen, setAddOpen] = useState(() =>
    Boolean(
      initial?.targetText ||
        initial?.nameText ||
        initial?.labelText ||
        (initial?.kind && initial.kind !== "link"),
    ),
  );
  const [kind, setKind] = useState<AttachmentKind>(
    () => initial?.kind ?? "link",
  );
  const [targetText, setTargetText] = useState(() => initial?.targetText ?? "");
  const [nameText, setNameText] = useState(() => initial?.nameText ?? "");
  const [labelText, setLabelText] = useState(() => initial?.labelText ?? "");
  const [localError, setLocalError] = useState<string | undefined>(
    () => initial?.validationError,
  );
  const [editingLabelId, setEditingLabelId] = useState<
    TaskAttachment["id"] | undefined
  >(() => initial?.editingLabelId as TaskAttachment["id"] | undefined);
  const [labelDraft, setLabelDraft] = useState(() => initial?.labelDraft ?? "");
  const [uploadingFile, setUploadingFile] = useState(false);
  const [batchOpen, setBatchOpen] = useState(() => initial?.batchOpen ?? false);
  const [batchSeedItems, setBatchSeedItems] = useState<
    readonly AttachmentDraftItem[] | undefined
  >();

  const resyncRef = useRef<PendingResync | null>(null);
  const mountedRef = useRef(true);
  const attachments = drawn.task.attachments ?? [];

  const previewState = useAttachmentPreviews({
    profileId: editing.snapshot.profile_id,
    taskId: drawn.task.id,
    attachments,
    readAttachmentImage: editing.session.readAttachmentImage,
    profiler: editing.profiler,
    initialPreviews: initial?.previews,
    initialPreviewErrors: initial?.previewErrors,
  });

  const effectiveWrite =
    write.state.kind === "idle" && seedWriteState
      ? seedWriteState
      : write.state;
  const busy =
    editing.busy || effectiveWrite.kind === "pending" || uploadingFile;
  const unknown =
    effectiveWrite.kind === "unknown" || effectiveWrite.kind === "stale_scope";
  const canInteract = editing.canWrite && !busy && !unknown;
  const nativeAttachments = useAttachmentNativeHandlers({
    fileChooser: editing.fileChooser,
    clipboard: editing.clipboard,
    canInteract,
    task: drawn.task,
    clearErrors,
    submitAttach: write.submit,
    markResyncPending,
    onOpenBatchItems: (items) => {
      setBatchSeedItems(items);
      setBatchOpen(true);
    },
    onSubmitImageFile: (file, source, ev) => {
      void submitImageFile(file, source, ev);
    },
    onLocalError: setLocalError,
  });
  const drifted = hasAttachmentSnapshotDrifted(
    drawn,
    editing.snapshot,
    editing.task,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (drawn.task.id !== editing.task.id) {
      resyncRef.current = null;
      previewState.resetAll(true);
      setEditingLabelId(undefined);
      setLocalError(undefined);
      setSeedWriteState(undefined);
      write.reset();
      setDrawn(captureAttachmentDrawn(editing.snapshot, editing.task));
      return;
    }
    const pending = resyncRef.current;
    if (!pending || pending.taskId !== editing.task.id) return;
    const seq = editing.snapshot.through?.seq ?? 0;
    if (
      editing.task.version !== pending.fromVersion ||
      seq !== pending.fromSeq
    ) {
      resyncRef.current = null;
      setDrawn(captureAttachmentDrawn(editing.snapshot, editing.task));
    }
  }, [drawn.task.id, editing.snapshot, editing.task, previewState, write]);

  function clearErrors() {
    setLocalError(undefined);
    setSeedWriteState(undefined);
    if (!unknown && write.state.kind !== "idle") write.reset();
  }

  function reloadDrawn() {
    if (busy) return;
    resyncRef.current = null;
    previewState.resetAll(false);
    setEditingLabelId(undefined);
    setLocalError(undefined);
    setSeedWriteState(undefined);
    write.reset();
    setDrawn(captureAttachmentDrawn(editing.snapshot, editing.task));
  }

  function markResyncPending() {
    resyncRef.current = {
      taskId: drawn.task.id,
      fromVersion: drawn.task.version,
      fromSeq: drawn.through?.seq ?? 0,
    };
  }

  function handleAttach(event: Event | undefined) {
    if (!canInteract) return;
    const check = validateAttachmentDraft(
      kind,
      targetText,
      nameText,
      labelText,
    );
    if (!check.ok) {
      setLocalError(check.error);
      return;
    }
    clearErrors();
    const category =
      kind === "link"
        ? attachmentInteraction.attachLink
        : attachmentInteraction.attachFile;
    write.submit(
      // Always carry the drawn View Version, never the live Version at click.
      attachToTask(drawn.task.id, drawn.task.version, check.location, {
        name: check.name,
        label: check.label,
      }),
      drawn.task.id,
      category,
      event,
      () => {
        markResyncPending();
        setAddOpen(false);
        setTargetText("");
        setNameText("");
        setLabelText("");
      },
    );
  }

  async function submitImageFile(
    file: File,
    source: "picker" | "drop" | "paste",
    event: Event | undefined,
  ) {
    if (!canInteract) return;
    const precheck = validateImageUpload(
      file.type,
      file.size,
      nameText,
      labelText,
    );
    if (!precheck.ok) {
      setLocalError(precheck.error);
      return;
    }
    clearErrors();
    setUploadingFile(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!mountedRef.current) return;
      const check = validateImageUpload(
        file.type,
        bytes.byteLength,
        nameText,
        labelText,
      );
      if (!check.ok) {
        setLocalError(check.error);
        return;
      }
      const category =
        source === "paste"
          ? attachmentInteraction.pasteImage
          : source === "drop"
            ? attachmentInteraction.dropImage
            : attachmentInteraction.attachFile;
      const fileName = check.name ?? (file.name.trim() || undefined);
      write.submit(
        // Always carry the drawn View Version, never the live Version at click.
        uploadTaskImage(drawn.task.id, drawn.task.version, {
          mime_type: check.mimeType,
          data: bytesToBase64(bytes),
          ...(fileName === undefined ? {} : { name: fileName }),
          ...(check.label === undefined ? {} : { label: check.label }),
        }),
        drawn.task.id,
        category,
        event,
        () => {
          markResyncPending();
          setNameText("");
          setLabelText("");
        },
      );
    } catch (error) {
      if (mountedRef.current) {
        setLocalError(
          error instanceof Error ? error.message : "Could not read image file.",
        );
      }
    } finally {
      if (mountedRef.current) setUploadingFile(false);
    }
  }

  function submitLabelUpdate(
    attachmentId: TaskAttachment["id"],
    nextLabel: string | null,
    event: Event | undefined,
    onDone?: () => void,
  ) {
    if (!canInteract) return;
    clearErrors();
    write.submit(
      // Always carry the drawn View Version, never the live Version at click.
      labelTaskAttachment(
        drawn.task.id,
        drawn.task.version,
        attachmentId,
        nextLabel,
      ),
      drawn.task.id,
      attachmentInteraction.labelAttachment,
      event,
      () => {
        markResyncPending();
        onDone?.();
      },
    );
  }

  function saveLabel(
    attachmentId: TaskAttachment["id"],
    event: Event | undefined,
  ) {
    if (!canInteract) return;
    const check = validateAttachmentLabel(labelDraft);
    if (!check.ok) {
      setLocalError(check.error);
      return;
    }
    submitLabelUpdate(attachmentId, check.label, event, () => {
      setEditingLabelId(undefined);
      setLabelDraft("");
    });
  }

  function detachAttachment(
    attachmentId: TaskAttachment["id"],
    event: Event | undefined,
  ) {
    if (!canInteract) return;
    clearErrors();
    write.submit(
      // Always carry the drawn View Version, never the live Version at click.
      detachFromTask(drawn.task.id, drawn.task.version, attachmentId),
      drawn.task.id,
      attachmentInteraction.detach,
      event,
      () => {
        markResyncPending();
        previewState.removeOne(attachmentId);
        if (editingLabelId === attachmentId) setEditingLabelId(undefined);
      },
    );
  }

  const writeError = formatAttachmentWriteError(effectiveWrite);
  const canReloadError =
    unknown ||
    (effectiveWrite.kind === "refused" &&
      effectiveWrite.refusal.status === 409);
  const lightboxIndex = previewState.lightboxId
    ? attachments.findIndex((item) => item.id === previewState.lightboxId)
    : -1;
  const lightboxAttachment =
    lightboxIndex >= 0 ? attachments[lightboxIndex] : undefined;
  const lightboxImage = previewState.lightboxId
    ? previewState.previews[previewState.lightboxId]
    : undefined;
  const lightboxSrc = lightboxImage ? imageDataUrl(lightboxImage) : undefined;
  const lightboxSize =
    lightboxAttachment?.kind === "image"
      ? (lightboxAttachment as { readonly byte_size?: number }).byte_size
      : undefined;

  return (
    // biome-ignore lint/a11y/useSemanticElements: compact field view hides descendant <section> without [data-active]
    <div
      className="attachments-panel"
      role="region"
      ref={write.surface}
      aria-label="Attachments workspace"
      onPaste={nativeAttachments.handlePaste}
    >
      {!editing.canWrite && (
        <div className="attachments-banner" role="status">
          <p>
            {editing.reason ??
              "Attachments are read-only while offline or writes are unavailable."}
          </p>
        </div>
      )}

      {drifted && (
        <div
          className="attachments-banner"
          role="status"
          data-testid="attachments-drift-banner"
        >
          <p>
            New changes arrived (drawn v{drawn.task.version}, live v
            {editing.task.version}). Reload to refresh before writing.
          </p>
          <Button type="button" disabled={busy} onClick={reloadDrawn}>
            Reload
          </Button>
        </div>
      )}

      <AttachmentCompose
        kind={kind}
        targetText={targetText}
        nameText={nameText}
        labelText={labelText}
        addOpen={addOpen}
        canInteract={canInteract}
        busy={busy}
        unknown={unknown}
        validationError={addOpen ? localError : undefined}
        onAddOpenChange={(open) => {
          setAddOpen(open);
          if (open) clearErrors();
        }}
        onKindChange={(next) => {
          setKind(next);
          clearErrors();
        }}
        onTargetChange={(next) => {
          setTargetText(next);
          if (localError) setLocalError(undefined);
        }}
        onNameChange={setNameText}
        onLabelChange={setLabelText}
        onAttach={handleAttach}
        onOpenBatch={() => {
          setBatchSeedItems(undefined);
          setBatchOpen(true);
        }}
        onChooseFiles={
          nativeAttachments.canChooseFiles
            ? nativeAttachments.chooseFiles
            : undefined
        }
        onPickImage={(file, source, event) => {
          void submitImageFile(file, source, event);
        }}
        onRejectImage={(message) => setLocalError(message)}
      />

      {attachments.length === 0 ? (
        <div className="attachments-empty">
          <AttachmentsIcon name="paperclip" />
          <p className="attachments-empty-title">No Attachments yet.</p>
          <p className="attachments-empty-hint">
            Add a link or file path, or drop a screenshot above.
          </p>
        </div>
      ) : (
        <ul className="attachment-list" aria-label="Attachments">
          {attachments.map((attachment, index) => (
            <li key={attachment.id} className="attachment-list-item">
              <AttachmentRow
                attachment={attachment}
                index={index}
                reveal={reveal}
                profiler={editing.profiler}
                canInteract={canInteract}
                busy={busy}
                preview={previewState.previews[attachment.id]}
                isLoadingPreview={previewState.loading[attachment.id] === true}
                previewError={previewState.errors[attachment.id]}
                isEditingLabel={editingLabelId === attachment.id}
                labelDraft={labelDraft}
                onLabelDraftChange={setLabelDraft}
                onTogglePreview={(event) =>
                  previewState.toggle(attachment.id, event)
                }
                onToggleEditLabel={() => {
                  setEditingLabelId(
                    editingLabelId === attachment.id
                      ? undefined
                      : attachment.id,
                  );
                  setLabelDraft(attachment.label ?? "");
                  clearErrors();
                }}
                onSaveLabel={(event) => saveLabel(attachment.id, event)}
                onCancelEditLabel={() => setEditingLabelId(undefined)}
                onDetach={(event) => detachAttachment(attachment.id, event)}
                desktop={desktop.rowProps(attachment)}
                onQuickLabel={(nextLabel, event) =>
                  submitLabelUpdate(attachment.id, nextLabel, event)
                }
                onAttachToTasks={
                  attachment.kind === "image"
                    ? undefined
                    : () => {
                        setBatchSeedItems([draftFromAttachment(attachment)]);
                        setBatchOpen(true);
                      }
                }
                onOpenLightbox={() => previewState.setLightboxId(attachment.id)}
              />
            </li>
          ))}
        </ul>
      )}

      {busy && (
        <p className="attachments-status" role="status">
          Pending…
        </p>
      )}
      {localError && !addOpen && (
        <p
          className="attachments-error attachments-inline-error"
          role="alert"
          data-testid="attachment-validation-error"
        >
          {localError}
        </p>
      )}
      {writeError && (
        <div className="attachments-banner" role="alert">
          <p className="attachments-error">{writeError}</p>
          {canReloadError && (
            <Button type="button" disabled={busy} onClick={reloadDrawn}>
              Reload
            </Button>
          )}
        </div>
      )}

      <AttachmentsPreviewDialog
        open={Boolean(lightboxAttachment && lightboxSrc)}
        title={
          lightboxAttachment
            ? attachmentCardTitle(lightboxAttachment, lightboxIndex)
            : "Image preview"
        }
        src={lightboxSrc}
        caption={
          lightboxSize !== undefined
            ? `Copied image · ${formatAttachmentSize(lightboxSize)}`
            : lightboxAttachment?.kind === "image"
              ? lightboxAttachment.path
              : undefined
        }
        onOpenChange={(open) => {
          if (!open) previewState.setLightboxId(undefined);
        }}
      />

      <AttachManyDialog
        open={batchOpen}
        snapshot={editing.snapshot}
        priorityTaskIds={[drawn.task.id]}
        seedItems={batchSeedItems}
        initialSelectedIds={batchSeedItems ? [drawn.task.id] : undefined}
        session={editing.session}
        profiler={editing.profiler}
        canWrite={editing.canWrite}
        pending={editing.busy}
        onClose={() => {
          setBatchOpen(false);
          setBatchSeedItems(undefined);
        }}
      />
    </div>
  );
}
