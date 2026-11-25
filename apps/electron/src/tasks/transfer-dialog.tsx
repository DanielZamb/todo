import type { ProfileSnapshot } from "@todo/client-core";
import type { TaskWrite } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { useEffect, useRef, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import { Icon } from "../shell/icons.tsx";
import { commitLayout, type ShellProfiler } from "../shell/interaction.ts";
import {
  copyTaskCommit,
  copyTaskPreview,
  moveTaskCommit,
  moveTaskPreview,
  type ProfileId,
  type Task,
} from "./commands.ts";
import { transferInteraction } from "./lifecycle-interactions.ts";
import { taskInteraction } from "./task-write.ts";
import {
  dismissTransferDialog,
  eligibleDestinations,
  formatTransferFailure,
  hasTransferDrift,
  summarizeTransferPreview,
  type TransferDestination,
  type TransferFailureView,
  type TransferMode,
  type TransferPreviewSummary,
  type TransferSettled,
} from "./transfer-dialog-state.ts";
import "./lifecycle-dialogs.css";

export type TransferDialogTarget = {
  readonly mode: TransferMode;
  readonly task: Task;
};

export type TransferDialogInitialState = {
  readonly destinationId?: ProfileId;
  readonly preview?: TransferPreviewSummary;
  readonly busy?: boolean;
  readonly failure?: TransferFailureView;
  readonly settled?: TransferSettled;
};

export function TransferDialog({
  target,
  liveTask,
  snapshot,
  profiles,
  session,
  profiler,
  canWrite,
  onClose,
  onOpenTransferredTask,
  initial,
}: {
  readonly target: TransferDialogTarget | undefined;
  readonly liveTask: Task | undefined;
  readonly snapshot: ProfileSnapshot;
  readonly profiles: readonly TransferDestination[];
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler;
  readonly canWrite: boolean;
  readonly onClose: () => void;
  readonly onOpenTransferredTask: (
    destinationId: ProfileId,
    taskId: Task["id"],
    event: Event | undefined,
  ) => void;
  readonly initial?: TransferDialogInitialState;
}) {
  const destinations = eligibleDestinations(profiles, snapshot.profile_id);
  const [drawnTask, setDrawnTask] = useState<Task | undefined>(target?.task);
  const [destinationId, setDestinationId] = useState<ProfileId | undefined>(
    () => initial?.destinationId ?? destinations[0]?.id,
  );
  const [preview, setPreview] = useState<TransferPreviewSummary | undefined>(
    () => initial?.preview,
  );
  const [busy, setBusy] = useState(() => initial?.busy ?? false);
  const [failure, setFailure] = useState<TransferFailureView | undefined>(
    () => initial?.failure,
  );
  const [settled, setSettled] = useState<TransferSettled | undefined>(
    () => initial?.settled,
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

  async function runPreview(
    mode: TransferMode,
    subject: Task,
    dest: ProfileId,
    event: Event | undefined,
  ) {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const interaction = taskInteraction(
      profiler,
      transferInteraction.previewTransfer,
      event,
    );
    const destName = destinations.find((p) => p.id === dest)?.name ?? dest;
    setBusy(true);
    setFailure(undefined);
    setPreview(undefined);

    const call =
      mode === "move"
        ? moveTaskPreview(subject.id, subject.version, dest)
        : copyTaskPreview(subject.id, subject.version, dest);
    const res = await session.runProfileRequest<TaskWrite>(
      snapshot.profile_id,
      call,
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
      commitLayout(interaction, "failed");
      setFailure(formatTransferFailure(mode, { kind: "request", result: res }));
      return;
    }
    setPreview(
      summarizeTransferPreview({
        mode,
        sourceTask: subject,
        preview: res.value,
        sourceCatalog: snapshot.catalog,
        destinationName: destName,
        titleOf,
      }),
    );
    commitLayout(interaction, "completed");
  }

  const startOpenRef = useRef<(openTarget: TransferDialogTarget) => void>(
    () => {},
  );
  startOpenRef.current = (openTarget) => {
    const nextDest = destinations[0]?.id;
    setDrawnTask(openTarget.task);
    setDestinationId(nextDest);
    setPreview(undefined);
    setFailure(undefined);
    setSettled(undefined);
    if (nextDest) {
      void runPreview(openTarget.mode, openTarget.task, nextDest, undefined);
    }
  };

  useEffect(() => {
    if (!target) {
      controllerRef.current?.abort();
      setDrawnTask(undefined);
      setPreview(undefined);
      setFailure(undefined);
      setSettled(undefined);
      setBusy(false);
      return;
    }
    if (seededRef.current) {
      seededRef.current = false;
      setDrawnTask(target.task);
      return;
    }
    startOpenRef.current(target);
  }, [target]);

  function handleDismiss(event: Event | undefined) {
    dismissTransferDialog({
      busy,
      event,
      startDismiss: (ev) =>
        taskInteraction(profiler, transferInteraction.dismissTransfer, ev),
      abortInFlight: () => controllerRef.current?.abort(),
      closeDialog: onClose,
    });
  }

  function handleDestinationChange(nextValue: string | null) {
    if (!nextValue || !target || !drawnTask) return;
    const next = nextValue as ProfileId;
    const interaction = taskInteraction(
      profiler,
      transferInteraction.transferDestination,
      undefined,
    );
    setDestinationId(next);
    commitLayout(interaction, "completed");
    void runPreview(target.mode, drawnTask, next, undefined);
  }

  function handleReload(event: Event | undefined) {
    const candidate =
      failure?.kind === "conflict" && failure.latest
        ? failure.latest
        : liveTask;
    if (!candidate || !target || !destinationId) return;
    setDrawnTask(candidate);
    setFailure(undefined);
    void runPreview(target.mode, candidate, destinationId, event);
  }

  async function handleConfirm(event: Event | undefined) {
    if (
      !target ||
      !drawnTask ||
      !destinationId ||
      !canWrite ||
      busy ||
      !preview
    ) {
      return;
    }
    const destName =
      destinations.find((p) => p.id === destinationId)?.name ?? destinationId;
    if (target.mode === "move") {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      const interaction = taskInteraction(
        profiler,
        transferInteraction.confirmMove,
        event,
      );
      const intent = session.submitTaskIntent(
        snapshot.profile_id,
        moveTaskCommit(drawnTask.id, drawnTask.version, destinationId),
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
          message: "Offline (read only): reconnect to move this Task.",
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
          formatTransferFailure("move", {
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
      setSettled({
        mode: "move",
        destinationId,
        destinationName: destName,
        taskId: drawnTask.id,
        title: drawnTask.title,
      });
      return;
    }

    // Copy writes only into destination_profile and does not advance source_profile SSE.
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const interaction = taskInteraction(
      profiler,
      transferInteraction.confirmCopy,
      event,
    );
    setBusy(true);
    setFailure(undefined);
    const res = await session.runProfileRequest<TaskWrite>(
      snapshot.profile_id,
      copyTaskCommit(drawnTask.id, drawnTask.version, destinationId),
      { signal: controller.signal, ...interaction?.request() },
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
      commitLayout(interaction, "failed");
      setFailure(
        formatTransferFailure("copy", { kind: "request", result: res }),
      );
      return;
    }
    commitLayout(interaction, "completed");
    setSettled({
      mode: "copy",
      destinationId,
      destinationName: destName,
      taskId: res.value.id,
      title: res.value.title,
    });
  }

  const subject = drawnTask ?? target?.task;
  const mode = target?.mode ?? "move";
  const drifted =
    !settled &&
    subject !== undefined &&
    hasTransferDrift(subject.version, liveTask);

  return (
    <Dialog
      open={target !== undefined}
      dismissible={!busy}
      onOpenChange={(next, details) => {
        if (!next) handleDismiss(details.event);
      }}
    >
      <DialogBackdrop className="lifecycle-backdrop" />
      <DialogContent className="lifecycle-dialog" data-testid="transfer-dialog">
        <DialogTitle>
          {settled
            ? settled.mode === "move"
              ? "Task moved"
              : "Task copied"
            : mode === "move"
              ? "Move Task to Profile"
              : "Copy Task to Profile"}
        </DialogTitle>
        <div className="lifecycle-body">
          <DialogDescription>
            {settled
              ? `"${settled.title}" is now in ${settled.destinationName}.`
              : destinations.length === 0
                ? "Create another Profile before moving or copying Tasks."
                : `Choose a destination Profile for "${subject?.title ?? "Task"}" (Version ${subject?.version ?? 1}).`}
          </DialogDescription>

          {!settled && destinations.length > 0 && (
            <Field>
              <FieldLabel>Destination Profile</FieldLabel>
              <Select
                items={destinations.map((p) => ({
                  value: p.id,
                  label: p.name,
                }))}
                value={destinationId ?? ""}
                disabled={busy}
                onValueChange={handleDestinationChange}
              >
                <SelectTrigger
                  className="lifecycle-select-trigger"
                  data-testid="transfer-destination-select"
                >
                  <SelectValue />
                  <Icon name="chevronDown" />
                </SelectTrigger>
                <SelectContent>
                  {destinations.map((profile) => (
                    <SelectItem key={profile.id} value={profile.id}>
                      {profile.name}
                      <SelectItemIndicator />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}

          {drifted && (
            <div className="lifecycle-banner" role="status">
              <p>
                This Task changed on the server (Version {liveTask?.version}).
              </p>
              <Button
                type="button"
                data-testid="transfer-reload"
                disabled={busy}
                onClick={(event) => handleReload(event.nativeEvent)}
              >
                Reload
              </Button>
            </div>
          )}

          {!settled && preview && (
            <dl
              className="lifecycle-impact"
              data-testid="transfer-preview-impact"
            >
              <div>
                <dt>Project</dt>
                <dd>{preview.projectSummary}</dd>
              </div>
              <div>
                <dt>Tags</dt>
                <dd>{preview.tagSummary}</dd>
              </div>
              <div>
                <dt>Recurrence</dt>
                <dd>
                  {preview.recurrenceDetached
                    ? "Detached from Series in source Profile"
                    : "Not recurring"}
                </dd>
              </div>
              <div>
                <dt>Dependencies</dt>
                <dd>
                  {mode === "copy"
                    ? "Not copied to the new Task"
                    : preview.removedDependencies.length > 0
                      ? `${preview.removedDependencies.length} cross-Profile edge(s) will be removed`
                      : "None"}
                </dd>
              </div>
              <div>
                <dt>Attachments</dt>
                <dd>{preview.attachmentSummary}</dd>
              </div>
              <div>
                <dt>External id</dt>
                <dd>{preview.externalIdSummary}</dd>
              </div>
            </dl>
          )}

          {failure && (
            <div className="lifecycle-alert" role="alert">
              <p>{failure.message}</p>
              {failure.kind === "conflict" && (
                <div className="lifecycle-alert-actions">
                  <Button
                    type="button"
                    data-testid="transfer-reload"
                    disabled={busy}
                    onClick={(event) => handleReload(event.nativeEvent)}
                  >
                    Reload
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="lifecycle-footer">
          {settled ? (
            <>
              <Button
                type="button"
                data-testid="transfer-done"
                disabled={busy}
                onClick={(event) => handleDismiss(event.nativeEvent)}
              >
                Done
              </Button>
              <Button
                type="button"
                data-variant="solid"
                data-testid="transfer-open-task"
                disabled={busy}
                onClick={(event) => {
                  const interaction = taskInteraction(
                    profiler,
                    transferInteraction.openTransferredTask,
                    event.nativeEvent,
                  );
                  commitLayout(interaction, "completed");
                  onClose();
                  onOpenTransferredTask(
                    settled.destinationId,
                    settled.taskId,
                    event.nativeEvent,
                  );
                }}
              >
                Open in {settled.destinationName}
              </Button>
            </>
          ) : (
            <>
              <DialogClose disabled={busy}>Cancel</DialogClose>
              {destinations.length > 0 && (
                <Button
                  type="button"
                  data-variant="solid"
                  data-testid="transfer-confirm"
                  disabled={!canWrite || busy || !preview || drifted}
                  onClick={(event) => void handleConfirm(event.nativeEvent)}
                >
                  {busy
                    ? mode === "move"
                      ? "Moving…"
                      : "Copying…"
                    : mode === "move"
                      ? "Move Task"
                      : "Copy Task"}
                </Button>
              )}
            </>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
