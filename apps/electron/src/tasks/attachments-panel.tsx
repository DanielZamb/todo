import type { IntentOutcome } from "@todo/client-core";
import type { AttachmentImage } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { useEffect, useRef, useState } from "react";
import { commitLayout } from "../shell/interaction.ts";
import { AttachManyDialog } from "./attach-many-dialog.tsx";
import {
  attachToTask,
  detachFromTask,
  labelTaskAttachment,
  uploadTaskImage,
} from "./attachment-commands.ts";
import { AttachmentCompose } from "./attachment-compose.tsx";
import { attachmentInteraction } from "./attachment-interactions.ts";
import { AttachmentRow } from "./attachment-row.tsx";
import {
  type AttachmentDrawn,
  type AttachmentKind,
  bytesToBase64,
  captureAttachmentDrawn,
  hasAttachmentSnapshotDrifted,
  imageDataUrl,
  type TaskAttachment,
  validateAttachmentDraft,
  validateAttachmentLabel,
  validateImageUpload,
} from "./attachment-state.ts";
import type { Task } from "./commands.ts";
import type { DependencyEditing } from "./dependency-dialog.tsx";
import { taskInteraction, useTaskWrite } from "./task-write.ts";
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

function abortControllers(controllers: Map<string, AbortController>) {
  for (const controller of controllers.values()) controller.abort();
  controllers.clear();
}

export function AttachmentsPanel({
  editing,
  reveal,
  initial,
}: {
  editing: AttachmentEditing;
  reveal: boolean;
  initial?: AttachmentsPanelInitialState;
}) {
  const write = useTaskWrite(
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
  const [previews, setPreviews] = useState<
    Readonly<Record<string, AttachmentImage>>
  >(() => initial?.previews ?? {});
  const [previewLoading, setPreviewLoading] = useState<
    Readonly<Record<string, boolean>>
  >({});
  const [previewErrors, setPreviewErrors] = useState<
    Readonly<Record<string, string>>
  >(() => initial?.previewErrors ?? {});
  const [uploadingFile, setUploadingFile] = useState(false);
  const [batchOpen, setBatchOpen] = useState(() => initial?.batchOpen ?? false);

  const resyncRef = useRef<PendingResync | null>(null);
  const previewControllers = useRef<Map<string, AbortController>>(new Map());
  const mountedRef = useRef(true);

  const effectiveWrite =
    write.state.kind === "idle" && seedWriteState
      ? seedWriteState
      : write.state;
  const busy =
    editing.busy || effectiveWrite.kind === "pending" || uploadingFile;
  const unknown =
    effectiveWrite.kind === "unknown" || effectiveWrite.kind === "stale_scope";
  const canInteract = editing.canWrite && !busy && !unknown;
  const drifted = hasAttachmentSnapshotDrifted(
    drawn,
    editing.snapshot,
    editing.task,
  );

  useEffect(() => {
    mountedRef.current = true;
    const controllers = previewControllers.current;
    return () => {
      mountedRef.current = false;
      abortControllers(controllers);
    };
  }, []);

  useEffect(() => {
    if (drawn.task.id !== editing.task.id) {
      resyncRef.current = null;
      abortControllers(previewControllers.current);
      setPreviews({});
      setPreviewLoading({});
      setPreviewErrors({});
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
  }, [drawn.task.id, editing.snapshot, editing.task, write]);

  function clearErrors() {
    setLocalError(undefined);
    setSeedWriteState(undefined);
    if (!unknown && write.state.kind !== "idle") write.reset();
  }

  function reloadDrawn() {
    if (busy) return;
    resyncRef.current = null;
    abortControllers(previewControllers.current);
    setPreviewLoading({});
    setPreviewErrors({});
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
      attachToTask(drawn.task.id, drawn.task.version, check.location, {
        name: check.name,
        label: check.label,
      }),
      drawn.task.id,
      category,
      event,
      () => {
        markResyncPending();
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
    clearErrors();
    write.submit(
      labelTaskAttachment(
        drawn.task.id,
        drawn.task.version,
        attachmentId,
        check.label,
      ),
      drawn.task.id,
      attachmentInteraction.labelAttachment,
      event,
      () => {
        markResyncPending();
        setEditingLabelId(undefined);
        setLabelDraft("");
      },
    );
  }

  function detachAttachment(
    attachmentId: TaskAttachment["id"],
    event: Event | undefined,
  ) {
    if (!canInteract) return;
    clearErrors();
    write.submit(
      detachFromTask(drawn.task.id, drawn.task.version, attachmentId),
      drawn.task.id,
      attachmentInteraction.detach,
      event,
      () => {
        markResyncPending();
        previewControllers.current.get(attachmentId)?.abort();
        previewControllers.current.delete(attachmentId);
        if (editingLabelId === attachmentId) setEditingLabelId(undefined);
        setPreviews((prev) => {
          const next = { ...prev };
          delete next[attachmentId];
          return next;
        });
      },
    );
  }

  function toggleImagePreview(
    attachmentId: TaskAttachment["id"],
    event: Event | undefined,
  ) {
    if (previews[attachmentId]) {
      previewControllers.current.get(attachmentId)?.abort();
      previewControllers.current.delete(attachmentId);
      setPreviews((prev) => {
        const next = { ...prev };
        delete next[attachmentId];
        return next;
      });
      return;
    }
    const readImage = editing.session.readAttachmentImage;
    if (!readImage) return;

    previewControllers.current.get(attachmentId)?.abort();
    const controller = new AbortController();
    previewControllers.current.set(attachmentId, controller);
    const interaction = taskInteraction(
      editing.profiler,
      attachmentInteraction.previewImage,
      event,
    );
    const targetProfile = editing.snapshot.profile_id;
    const targetTask = drawn.task.id;

    setPreviewLoading((prev) => ({ ...prev, [attachmentId]: true }));
    setPreviewErrors((prev) => {
      const next = { ...prev };
      delete next[attachmentId];
      return next;
    });

    void readImage(targetProfile, targetTask, attachmentId, {
      signal: controller.signal,
    }).then(
      (image) => {
        if (controller.signal.aborted || !mountedRef.current) {
          interaction?.end("superseded");
          return;
        }
        setPreviewLoading((prev) => ({ ...prev, [attachmentId]: false }));
        const url = image ? imageDataUrl(image) : undefined;
        if (!image || !url) {
          commitLayout(interaction, "failed");
          setPreviewErrors((prev) => ({
            ...prev,
            [attachmentId]: "Preview unavailable after scope or Task changed.",
          }));
          return;
        }
        setPreviews((prev) => ({ ...prev, [attachmentId]: image }));
        commitLayout(interaction, "completed");
      },
      (error) => {
        if (controller.signal.aborted || !mountedRef.current) {
          interaction?.end("superseded");
          return;
        }
        setPreviewLoading((prev) => ({ ...prev, [attachmentId]: false }));
        commitLayout(interaction, "failed");
        setPreviewErrors((prev) => ({
          ...prev,
          [attachmentId]:
            error instanceof Error
              ? error.message
              : "Could not load image preview.",
        }));
      },
    );
  }

  const writeError =
    effectiveWrite.kind === "refused"
      ? effectiveWrite.reason
      : effectiveWrite.kind === "failed"
        ? effectiveWrite.error.message
        : effectiveWrite.kind === "unknown"
          ? effectiveWrite.reason
          : effectiveWrite.kind === "stale_scope"
            ? "The authorized scope changed. Open History or Reload before trying again."
            : undefined;
  const attachments = drawn.task.attachments ?? [];

  return (
    <section
      className="attachments-panel"
      ref={write.surface}
      aria-label="Attachments workspace"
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

      {attachments.length === 0 ? (
        <p className="attachments-status">None</p>
      ) : (
        <dl>
          {attachments.map((attachment, index) => (
            <AttachmentRow
              key={attachment.id}
              attachment={attachment}
              index={index}
              reveal={reveal}
              profiler={editing.profiler}
              canInteract={canInteract}
              busy={busy}
              preview={previews[attachment.id]}
              isLoadingPreview={previewLoading[attachment.id] === true}
              previewError={previewErrors[attachment.id]}
              isEditingLabel={editingLabelId === attachment.id}
              labelDraft={labelDraft}
              onLabelDraftChange={setLabelDraft}
              onTogglePreview={(event) =>
                toggleImagePreview(attachment.id, event)
              }
              onToggleEditLabel={() => {
                setEditingLabelId(
                  editingLabelId === attachment.id ? undefined : attachment.id,
                );
                setLabelDraft(attachment.label ?? "");
                clearErrors();
              }}
              onSaveLabel={(event) => saveLabel(attachment.id, event)}
              onCancelEditLabel={() => setEditingLabelId(undefined)}
              onDetach={(event) => detachAttachment(attachment.id, event)}
              desktop={desktop.rowProps(attachment)}
            />
          ))}
        </dl>
      )}

      <AttachmentCompose
        kind={kind}
        targetText={targetText}
        nameText={nameText}
        labelText={labelText}
        canInteract={canInteract}
        busy={busy}
        unknown={unknown}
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
        onOpenBatch={() => setBatchOpen(true)}
        onPickImage={(file, source, event) => {
          void submitImageFile(file, source, event);
        }}
      />

      {busy && (
        <p className="attachments-status" role="status">
          Pending…
        </p>
      )}
      {localError && (
        <p className="attachments-error" role="alert">
          {localError}
        </p>
      )}
      {writeError && (
        <div className="attachments-banner" role="alert">
          <p className="attachments-error">{writeError}</p>
          {unknown && (
            <Button type="button" disabled={busy} onClick={reloadDrawn}>
              Reload
            </Button>
          )}
        </div>
      )}

      <AttachManyDialog
        open={batchOpen}
        snapshot={editing.snapshot}
        priorityTaskIds={[drawn.task.id]}
        session={editing.session}
        profiler={editing.profiler}
        canWrite={editing.canWrite}
        pending={editing.busy}
        onClose={() => setBatchOpen(false)}
      />
    </section>
  );
}
