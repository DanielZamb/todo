import type { ProfileSnapshot } from "@todo/client-core";
import type {
  PurgeReport as PurgeReportSchema,
  TaskWrite,
} from "@todo/contract";

type PurgeReport = typeof PurgeReportSchema.Type;

import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { Button } from "@ui-sdk/react/button";
import { useEffect, useRef, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import { commitLayout, type ShellProfiler } from "../shell/interaction.ts";
import {
  deleteTaskCommit,
  deleteTaskPreview,
  purgeTaskCommit,
  purgeTaskPreview,
  type Task,
} from "./commands.ts";
import {
  type DeleteDialogPhase,
  type DeleteFailureView,
  type DeletePreviewSummary,
  dismissDeleteDialog,
  formatDeleteFailure,
  formatPurgeFailure,
  hasDeleteDrift,
  nextDeletedVersion,
  reloadDeleteDialog,
  summarizeDeletePreview,
} from "./delete-dialog-state.ts";
import { deleteInteraction } from "./lifecycle-interactions.ts";
import { taskInteraction } from "./task-write.ts";
import "./lifecycle-dialogs.css";

export type DeleteTaskDialogInitialState = {
  readonly phase?: DeleteDialogPhase;
  readonly preview?: DeletePreviewSummary;
  readonly deletedVersion?: Task["version"];
  readonly purgeReady?: boolean;
  readonly busy?: boolean;
  readonly failure?: DeleteFailureView;
};

export function DeleteTaskDialog({
  target,
  liveTask,
  snapshot,
  session,
  profiler,
  canWrite,
  onClose,
  onDeleted,
  onPurged,
  onOpenHistory,
  initial,
}: {
  readonly target: Task | undefined;
  readonly liveTask: Task | undefined;
  readonly snapshot: ProfileSnapshot;
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler;
  readonly canWrite: boolean;
  readonly onClose: () => void;
  readonly onDeleted?: (taskId: Task["id"]) => void;
  readonly onPurged?: () => void;
  readonly onOpenHistory?: (
    taskId: Task["id"],
    event: Event,
    button: HTMLElement,
  ) => void;
  readonly initial?: DeleteTaskDialogInitialState;
}) {
  const [drawnTask, setDrawnTask] = useState<Task | undefined>(target);
  const [phase, setPhase] = useState<DeleteDialogPhase>(
    () =>
      initial?.phase ??
      (target?.deleted_at != null ? "purge_preview" : "review"),
  );
  const [preview, setPreview] = useState<DeletePreviewSummary | undefined>(
    () => initial?.preview,
  );
  const [deletedVersion, setDeletedVersion] = useState<
    Task["version"] | undefined
  >(() => initial?.deletedVersion ?? target?.version);
  const [purgeReady, setPurgeReady] = useState(
    () => initial?.purgeReady ?? false,
  );
  const [busy, setBusy] = useState(() => initial?.busy ?? false);
  const [failure, setFailure] = useState<DeleteFailureView | undefined>(
    () => initial?.failure,
  );

  const mountedRef = useRef(true);
  const controllerRef = useRef<AbortController | null>(null);
  const seededRef = useRef(initial !== undefined);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  const titleOf = (id: Task["id"]) =>
    snapshot.tasks.get(id)?.title ??
    (drawnTask?.id === id ? drawnTask.title : id);

  async function loadDeletePreview(subject: Task, event: Event | undefined) {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const interaction = taskInteraction(
      profiler,
      deleteInteraction.reviewDelete,
      event,
    );
    setBusy(true);
    setFailure(undefined);

    const res = await session.runProfileRequest<TaskWrite>(
      snapshot.profile_id,
      deleteTaskPreview(subject.id, subject.version),
      { signal: controller.signal },
    );
    if (controller.signal.aborted || !mountedRef.current) {
      interaction?.end("superseded");
      return;
    }
    setBusy(false);
    if (res.kind === "aborted") {
      interaction?.end("superseded");
      return;
    }
    if (res.kind !== "ok") {
      setFailure(
        formatDeleteFailure({ kind: "request", result: res }, titleOf),
      );
      interaction?.resultCommitted({
        render_stage: "layout_complete",
        correct: true,
        outcome: "failed",
      });
      interaction?.end("failed");
      return;
    }
    setPreview(summarizeDeletePreview(subject.version, res.value, titleOf));
    interaction?.resultCommitted({
      render_stage: "layout_complete",
      correct: true,
      outcome: "completed",
    });
    interaction?.end("completed");
  }

  async function loadPurgePreview(
    taskId: Task["id"],
    version: Task["version"],
  ) {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setPhase("purge_preview");
    setPurgeReady(false);
    setBusy(true);
    setFailure(undefined);

    const res = await session.runProfileRequest<PurgeReport>(
      snapshot.profile_id,
      purgeTaskPreview(taskId, version),
      { signal: controller.signal },
    );
    if (controller.signal.aborted || !mountedRef.current) return;
    setBusy(false);
    if (res.kind === "aborted") return;
    if (res.kind !== "ok") {
      setFailure(formatPurgeFailure({ kind: "request", result: res }));
      return;
    }
    setPurgeReady(true);
  }

  const startOpenRef = useRef<(subject: Task) => void>(() => {});
  startOpenRef.current = (subject) => {
    setDrawnTask(subject);
    setPreview(undefined);
    setFailure(undefined);
    setDeletedVersion(subject.version);
    if (subject.deleted_at != null) {
      void loadPurgePreview(subject.id, subject.version);
    } else {
      setPhase("review");
      void loadDeletePreview(subject, undefined);
    }
  };

  useEffect(() => {
    if (!target) {
      controllerRef.current?.abort();
      setDrawnTask(undefined);
      setPreview(undefined);
      setFailure(undefined);
      setBusy(false);
      setPurgeReady(false);
      return;
    }
    if (seededRef.current) {
      seededRef.current = false;
      setDrawnTask(target);
      return;
    }
    startOpenRef.current(target);
  }, [target]);

  function handleDismiss(event: Event | undefined) {
    dismissDeleteDialog({
      busy,
      phase,
      event,
      startCancel: (ev) =>
        taskInteraction(profiler, deleteInteraction.cancelDelete, ev),
      abortInFlight: () => controllerRef.current?.abort(),
      closeDialog: onClose,
    });
  }

  function handleReload(event: Event | undefined) {
    reloadDeleteDialog({
      phase,
      failure,
      liveTask,
      event,
      setDrawnTask,
      setDeletedVersion,
      clearFailure: () => setFailure(undefined),
      resetToReview: () => {
        setPurgeReady(false);
        setPhase("review");
        setPreview(undefined);
      },
      loadPurgePreview: (taskId, version) =>
        void loadPurgePreview(taskId, version),
      loadDeletePreview: (candidate, ev) =>
        void loadDeletePreview(candidate, ev),
    });
  }

  async function handleConfirmDelete(event: Event | undefined) {
    if (!drawnTask || !preview || !canWrite || busy) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const interaction = taskInteraction(
      profiler,
      deleteInteraction.delete,
      event,
    );
    const intent = session.submitTaskIntent(
      snapshot.profile_id,
      deleteTaskCommit(drawnTask.id, preview.confirmFromVersion, {
        withDependencies: preview.hasDependencies,
        dependencyFingerprint: preview.dependencyFingerprint,
      }),
      {
        task: drawnTask.id,
        ...interaction?.request(),
        signal: controller.signal,
      },
    );
    if (!intent) {
      commitLayout(interaction, "failed");
      setFailure({
        kind: "message",
        message: "Offline (read only): reconnect to delete this Task.",
      });
      return;
    }
    setBusy(true);
    setFailure(undefined);
    const outcome = await intent.result;
    if (controller.signal.aborted || !mountedRef.current) {
      interaction?.end("superseded");
      return;
    }
    setBusy(false);
    if (outcome.kind !== "settled") {
      commitLayout(interaction, "failed");
      setFailure(
        formatDeleteFailure(
          {
            kind: "outcome",
            outcome: outcome as Exclude<
              typeof outcome,
              { kind: "settled" | "unchanged" }
            >,
          },
          titleOf,
        ),
      );
      return;
    }
    commitLayout(interaction, "completed");
    setDeletedVersion(nextDeletedVersion(preview.confirmFromVersion));
    onDeleted?.(drawnTask.id);
    setPhase("deleted");
  }

  async function handleConfirmPurge(event: Event | undefined) {
    if (!drawnTask || deletedVersion === undefined || !canWrite || busy) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const interaction = taskInteraction(
      profiler,
      deleteInteraction.purge,
      event,
    );
    const intent = session.submitProfileIntent(
      snapshot.profile_id,
      purgeTaskCommit(drawnTask.id, deletedVersion),
      {
        task: drawnTask.id,
        ...interaction?.request(),
        signal: controller.signal,
      },
    );
    if (!intent) {
      commitLayout(interaction, "failed");
      setFailure({
        kind: "message",
        message: "Offline (read only): reconnect to purge this Task.",
      });
      return;
    }
    setBusy(true);
    setFailure(undefined);
    const outcome = await intent.result;
    if (controller.signal.aborted || !mountedRef.current) {
      interaction?.end("superseded");
      return;
    }
    setBusy(false);
    if (outcome.kind !== "settled") {
      commitLayout(interaction, "failed");
      setFailure(
        formatPurgeFailure({
          kind: "outcome",
          outcome: outcome as Exclude<
            typeof outcome,
            { kind: "settled" | "unchanged" }
          >,
        }),
      );
      return;
    }
    commitLayout(interaction, "completed");
    onPurged?.();
    setPhase("purged");
  }

  const subject = drawnTask ?? target;
  const drifted =
    phase === "review" &&
    subject !== undefined &&
    hasDeleteDrift(subject.version, liveTask);

  return (
    <AlertDialog
      open={subject !== undefined}
      dismissible={!busy}
      onOpenChange={(next, details) => {
        if (!next) handleDismiss(details.event);
      }}
    >
      <AlertDialogBackdrop className="lifecycle-backdrop" />
      <AlertDialogContent
        className="lifecycle-dialog"
        data-testid="delete-task-dialog"
      >
        <AlertDialogTitle>
          {phase === "purged"
            ? "Task purged"
            : phase === "deleted"
              ? "Task deleted"
              : phase === "purge_preview"
                ? "Purge task permanently?"
                : "Delete task?"}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {phase === "purged"
            ? `"${subject?.title ?? "Task"}" was permanently erased after a pre-purge Snapshot.`
            : phase === "deleted"
              ? `"${subject?.title ?? "Task"}" was deleted cleanly. You can restore it from History or purge it permanently.`
              : phase === "purge_preview"
                ? "Purge erases Task history content and attachments permanently while keeping this Task id reserved."
                : `Review "${subject?.title ?? "Task"}" (Version ${subject?.version ?? 1}) before deleting.`}
        </AlertDialogDescription>

        {drifted && (
          <div className="lifecycle-banner" role="status">
            <p>
              This Task changed on the server (Version {liveTask?.version}).
            </p>
            <Button
              type="button"
              data-testid="delete-reload"
              disabled={busy}
              onClick={(event) => handleReload(event.nativeEvent)}
            >
              Reload
            </Button>
          </div>
        )}

        {phase === "review" && preview && (
          <div className="lifecycle-impact" data-testid="delete-preview-impact">
            {preview.hasDependencies ? (
              <>
                <p>
                  Deleting removes {preview.removedDependencies.length} incident
                  Dependency edge(s):
                </p>
                <ul className="lifecycle-edges">
                  {preview.removedDependencies.map((edge) => (
                    <li key={edge.key}>
                      {edge.dependent} depends on {edge.blocker}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p>No Dependency edges are attached to this Task.</p>
            )}
          </div>
        )}

        {failure && (
          <div className="lifecycle-alert" role="alert">
            <p>{failure.message}</p>
            {failure.kind === "dependencies_changed" && (
              <ul className="lifecycle-edges">
                {failure.dependencies.map((edge) => (
                  <li key={edge.key}>
                    {edge.dependent} depends on {edge.blocker}
                  </li>
                ))}
              </ul>
            )}
            <div className="lifecycle-alert-actions">
              {(failure.kind === "conflict" ||
                failure.kind === "requires_delete") && (
                <Button
                  type="button"
                  data-testid="delete-reload"
                  disabled={busy}
                  onClick={(event) => handleReload(event.nativeEvent)}
                >
                  Reload
                </Button>
              )}
              {failure.kind === "dependencies_changed" && drawnTask && (
                <Button
                  type="button"
                  disabled={busy}
                  onClick={(event) =>
                    void loadDeletePreview(drawnTask, event.nativeEvent)
                  }
                >
                  Review again
                </Button>
              )}
              {onOpenHistory && subject && (
                <Button
                  type="button"
                  disabled={busy}
                  onClick={(event) =>
                    onOpenHistory(
                      subject.id,
                      event.nativeEvent,
                      event.currentTarget,
                    )
                  }
                >
                  Open History
                </Button>
              )}
            </div>
          </div>
        )}

        <footer className="lifecycle-footer">
          {phase === "deleted" && (
            <>
              {onOpenHistory && subject && (
                <Button
                  type="button"
                  data-testid="delete-open-history"
                  disabled={busy}
                  onClick={(event) =>
                    onOpenHistory(
                      subject.id,
                      event.nativeEvent,
                      event.currentTarget,
                    )
                  }
                >
                  Open History
                </Button>
              )}
              <Button
                type="button"
                data-testid="delete-purge-start"
                disabled={!canWrite || busy || deletedVersion === undefined}
                onClick={() => {
                  if (subject && deletedVersion !== undefined) {
                    void loadPurgePreview(subject.id, deletedVersion);
                  }
                }}
              >
                Purge permanently…
              </Button>
              <Button
                type="button"
                data-variant="solid"
                data-testid="delete-done"
                disabled={busy}
                onClick={() => onClose()}
              >
                Done
              </Button>
            </>
          )}
          {phase === "purged" && (
            <Button
              type="button"
              data-variant="solid"
              data-testid="delete-done"
              disabled={busy}
              onClick={() => onClose()}
            >
              Done
            </Button>
          )}
          {phase === "review" && (
            <>
              <AlertDialogClose disabled={busy}>Cancel</AlertDialogClose>
              <Button
                type="button"
                data-destructive=""
                data-testid="delete-confirm"
                disabled={!canWrite || busy || !preview || drifted}
                onClick={(event) => void handleConfirmDelete(event.nativeEvent)}
              >
                {busy ? "Deleting…" : "Delete task"}
              </Button>
            </>
          )}
          {phase === "purge_preview" && (
            <>
              <AlertDialogClose disabled={busy}>Cancel</AlertDialogClose>
              <Button
                type="button"
                data-destructive=""
                data-testid="purge-confirm"
                disabled={!canWrite || busy || !purgeReady || drifted}
                onClick={(event) => void handleConfirmPurge(event.nativeEvent)}
              >
                {busy ? "Purging…" : "Purge permanently"}
              </Button>
            </>
          )}
        </footer>
      </AlertDialogContent>
    </AlertDialog>
  );
}
