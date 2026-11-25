import type { ProfileSnapshot } from "@todo/client-core";
import type { AttachmentImage } from "@todo/contract";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { type MutableRefObject, useEffect, useRef, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import { commitLayout, type ShellProfiler } from "../shell/interaction.ts";
import { attachmentInteraction } from "./attachment-interactions.ts";
import { imageDataUrl, type TaskAttachment } from "./attachment-state.ts";
import { AttachmentsIcon } from "./attachments-icons.tsx";
import type { Task } from "./commands.ts";
import { taskInteraction } from "./task-write.ts";

function abortControllers(controllers: Map<string, AbortController>) {
  for (const controller of controllers.values()) controller.abort();
  controllers.clear();
}

export function useAttachmentPreviews({
  profileId,
  taskId,
  attachments,
  readAttachmentImage,
  profiler,
  initialPreviews,
  initialPreviewErrors,
}: {
  readonly profileId: ProfileSnapshot["profile_id"];
  readonly taskId: Task["id"];
  readonly attachments: readonly TaskAttachment[];
  readonly readAttachmentImage:
    | DesktopSession["readAttachmentImage"]
    | undefined;
  readonly profiler: ShellProfiler | undefined;
  readonly initialPreviews?: Readonly<Record<string, AttachmentImage>>;
  readonly initialPreviewErrors?: Readonly<Record<string, string>>;
}) {
  const [previews, setPreviews] = useState<
    Readonly<Record<string, AttachmentImage>>
  >(() => initialPreviews ?? {});
  const [hiddenPreviews, setHiddenPreviews] = useState<
    ReadonlySet<TaskAttachment["id"]>
  >(() => new Set());
  const [loading, setLoading] = useState<Readonly<Record<string, boolean>>>({});
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>(
    () => initialPreviewErrors ?? {},
  );
  const [lightboxId, setLightboxId] = useState<
    TaskAttachment["id"] | undefined
  >(undefined);

  const manualControllers = useRef<Map<string, AbortController>>(new Map());
  const autoControllers = useRef<Map<string, AbortController>>(new Map());
  const mountedRef: MutableRefObject<boolean> = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const manual = manualControllers.current;
    const auto = autoControllers.current;
    return () => {
      mountedRef.current = false;
      abortControllers(manual);
      abortControllers(auto);
    };
  }, []);

  useEffect(() => {
    if (!readAttachmentImage) return;
    for (const attachment of attachments) {
      if (attachment.kind !== "image") continue;
      if (
        previews[attachment.id] ||
        loading[attachment.id] ||
        errors[attachment.id] ||
        hiddenPreviews.has(attachment.id) ||
        autoControllers.current.has(attachment.id)
      ) {
        continue;
      }
      const controller = new AbortController();
      autoControllers.current.set(attachment.id, controller);
      void readAttachmentImage(profileId, taskId, attachment.id, {
        signal: controller.signal,
      }).then(
        (image) => {
          autoControllers.current.delete(attachment.id);
          if (controller.signal.aborted || !mountedRef.current) return;
          const url = image ? imageDataUrl(image) : undefined;
          if (!image || !url) return;
          setPreviews((prev) => ({ ...prev, [attachment.id]: image }));
        },
        () => {
          autoControllers.current.delete(attachment.id);
        },
      );
    }
  }, [
    attachments,
    errors,
    hiddenPreviews,
    loading,
    previews,
    profileId,
    readAttachmentImage,
    taskId,
  ]);

  function resetAll(clearLoaded: boolean) {
    abortControllers(manualControllers.current);
    abortControllers(autoControllers.current);
    setLoading({});
    setErrors({});
    setLightboxId(undefined);
    if (clearLoaded) {
      setPreviews({});
      setHiddenPreviews(new Set());
    }
  }

  function removeOne(attachmentId: TaskAttachment["id"]) {
    manualControllers.current.get(attachmentId)?.abort();
    manualControllers.current.delete(attachmentId);
    autoControllers.current.get(attachmentId)?.abort();
    autoControllers.current.delete(attachmentId);
    if (lightboxId === attachmentId) setLightboxId(undefined);
    setPreviews((prev) => {
      const next = { ...prev };
      delete next[attachmentId];
      return next;
    });
  }

  function toggle(
    attachmentId: TaskAttachment["id"],
    event: Event | undefined,
  ) {
    if (previews[attachmentId]) {
      setHiddenPreviews((prev) => new Set(prev).add(attachmentId));
      removeOne(attachmentId);
      return;
    }
    if (!readAttachmentImage) return;
    setHiddenPreviews((prev) => {
      if (!prev.has(attachmentId)) return prev;
      const next = new Set(prev);
      next.delete(attachmentId);
      return next;
    });
    manualControllers.current.get(attachmentId)?.abort();
    const controller = new AbortController();
    manualControllers.current.set(attachmentId, controller);
    const interaction = taskInteraction(
      profiler,
      attachmentInteraction.previewImage,
      event,
    );

    setLoading((prev) => ({ ...prev, [attachmentId]: true }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next[attachmentId];
      return next;
    });

    void readAttachmentImage(profileId, taskId, attachmentId, {
      signal: controller.signal,
    }).then(
      (image) => {
        if (controller.signal.aborted || !mountedRef.current) {
          interaction?.end("superseded");
          return;
        }
        setLoading((prev) => ({ ...prev, [attachmentId]: false }));
        const url = image ? imageDataUrl(image) : undefined;
        if (!image || !url) {
          commitLayout(interaction, "failed");
          setErrors((prev) => ({
            ...prev,
            [attachmentId]: "Preview unavailable after scope or Task changed.",
          }));
          return;
        }
        setPreviews((prev) => ({ ...prev, [attachmentId]: image }));
        commitLayout(interaction, "completed");
      },
      () => {
        if (controller.signal.aborted || !mountedRef.current) {
          interaction?.end("superseded");
          return;
        }
        setLoading((prev) => ({ ...prev, [attachmentId]: false }));
        commitLayout(interaction, "failed");
        setErrors((prev) => ({
          ...prev,
          [attachmentId]: "Could not load image preview.",
        }));
      },
    );
  }

  return {
    previews,
    loading,
    errors,
    lightboxId,
    setLightboxId,
    resetAll,
    removeOne,
    toggle,
  };
}

export function AttachmentsPreviewDialog({
  open,
  title,
  src,
  caption,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly src?: string;
  readonly caption?: string;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open && Boolean(src)} onOpenChange={onOpenChange}>
      <DialogBackdrop className="attachments-dialog-backdrop" />
      <DialogContent
        className="attachments-lightbox-dialog"
        data-testid="attachment-lightbox-dialog"
      >
        <header className="attachments-dialog-head">
          <div className="attachments-dialog-title-group">
            <DialogTitle>{title}</DialogTitle>
            {caption && (
              <DialogDescription className="attachments-status">
                {caption}
              </DialogDescription>
            )}
          </div>
          <DialogClose
            className="attachments-icon-btn"
            aria-label={`Close preview for ${title}`}
          >
            <AttachmentsIcon name="close" />
          </DialogClose>
        </header>
        {src && (
          <div className="attachments-lightbox-frame">
            <img className="attachments-lightbox-img" src={src} alt={title} />
          </div>
        )}
        <footer className="attachments-dialog-footer">
          <DialogClose>Close</DialogClose>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
