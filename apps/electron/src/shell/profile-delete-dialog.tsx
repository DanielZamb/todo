import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { Button } from "@ui-sdk/react/button";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import type {
  Profile,
  ProfileDeletionReport,
  ProfileId,
  ProfileOpResult,
} from "../session/session-profiles.ts";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "./interaction.ts";
import { profileDeleteInteraction } from "./profile-lifecycle-interactions.ts";
import {
  dismissDeleteProfileDialog,
  formatDeleteProfileError,
} from "./profile-lifecycle-state.ts";
import "./profile-lifecycle.css";

export type ProfileDeleteDialogInitialState = {
  readonly status?: "loading" | "ready" | "error";
  readonly preview?: ProfileDeletionReport;
  readonly deletedReport?: ProfileDeletionReport;
  readonly withTasksChecked?: boolean;
  readonly requiresTasks?: boolean;
  readonly error?: string;
  readonly retryable?: boolean;
  readonly busy?: boolean;
};

export function settleProfileDeleteOutcome(params: {
  readonly result: ProfileOpResult<ProfileDeletionReport>;
  readonly aborted: boolean;
  readonly mounted: boolean;
  readonly interaction: ShellInteraction | undefined;
  readonly markDeleted: () => void;
  readonly setBusy: (busy: boolean) => void;
  readonly setDeletedReport: (report: ProfileDeletionReport) => void;
  readonly applyError: (
    err: Exclude<ProfileOpResult<unknown>, { readonly kind: "ok" | "aborted" }>,
  ) => void;
}): void {
  if (params.result.kind === "ok") {
    params.markDeleted();
    commitLayout(params.interaction, "completed");
    if (!params.mounted) return;
    params.setBusy(false);
    params.setDeletedReport(params.result.value);
    return;
  }
  if (params.aborted || !params.mounted) {
    params.interaction?.end("superseded");
    return;
  }
  params.setBusy(false);
  if (params.result.kind === "aborted") {
    params.interaction?.end("superseded");
    return;
  }
  params.applyError(params.result);
  commitLayout(params.interaction, "failed");
}

export function canRetryProfileDelete(params: {
  readonly canWrite: boolean;
  readonly busy: boolean;
  readonly requiresTasks: boolean;
  readonly withTasksChecked: boolean;
}): boolean {
  return (
    params.canWrite &&
    !params.busy &&
    (!params.requiresTasks || params.withTasksChecked)
  );
}

export function dispatchProfileDeleteRetry(params: {
  readonly hasTarget: boolean;
  readonly canWrite: boolean;
  readonly busy: boolean;
  readonly previewLoaded: boolean;
  readonly requiresTasks: boolean;
  readonly withTasksChecked: boolean;
  readonly recordRetry: () => void;
  readonly reloadPreview: () => void;
  readonly retryConfirmDelete: () => void;
}): "ignored" | "preview" | "confirm" {
  if (!params.hasTarget || !canRetryProfileDelete(params)) return "ignored";
  params.recordRetry();
  if (!params.previewLoaded && !params.requiresTasks) {
    params.reloadPreview();
    return "preview";
  }
  params.retryConfirmDelete();
  return "confirm";
}

export function runProfileDeletePreviewEffect(params: {
  readonly open: boolean;
  readonly hasInitial: boolean;
  readonly canWrite: boolean;
  readonly loadPreview: (signal: AbortSignal) => void;
  readonly clearLoading: () => void;
}): () => void {
  const controller = new AbortController();
  if (params.open && !params.hasInitial) {
    if (params.canWrite) {
      params.loadPreview(controller.signal);
    } else {
      params.clearLoading();
    }
  }
  return () => {
    controller.abort();
  };
}

export function ProfileDeleteDialog({
  target,
  session,
  profiler,
  canWrite,
  onClose,
  initial,
}: {
  readonly target: Profile | undefined;
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler;
  readonly canWrite: boolean;
  readonly onClose: () => void;
  readonly initial?: ProfileDeleteDialogInitialState;
}) {
  const open = target !== undefined;
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    () => initial?.status ?? (open && canWrite ? "loading" : "ready"),
  );
  const [preview, setPreview] = useState<ProfileDeletionReport | undefined>(
    () => initial?.preview,
  );
  const [deletedReport, setDeletedReport] = useState<
    ProfileDeletionReport | undefined
  >(() => initial?.deletedReport);
  const [withTasksChecked, setWithTasksChecked] = useState(
    () => initial?.withTasksChecked ?? false,
  );
  const [requiresTasks, setRequiresTasks] = useState(
    () => initial?.requiresTasks ?? false,
  );
  const [error, setError] = useState<string | undefined>(() => initial?.error);
  const [retryable, setRetryable] = useState(() => initial?.retryable ?? false);
  const [busy, setBusy] = useState(() => initial?.busy ?? false);

  const mountedRef = useRef(true);
  const controllerRef = useRef<AbortController | null>(null);
  const deletedTargetIdRef = useRef<ProfileId | undefined>(undefined);
  const checkboxId = useId();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  const loadPreview = useCallback(
    async (profile: Profile, signal: AbortSignal, withTasks = true) => {
      setStatus("loading");
      setError(undefined);
      setRetryable(false);
      const res = await session.previewDeleteProfile(profile.id, withTasks, {
        signal,
      });
      if (signal.aborted || !mountedRef.current || res.kind === "aborted") {
        return;
      }
      if (res.kind === "ok") {
        setPreview(res.value);
        setRequiresTasks(res.value.tasks_affected > 0);
        setStatus("ready");
        return;
      }
      const formatted = formatDeleteProfileError(res);
      setRequiresTasks(formatted.requiresTasks);
      setRetryable(formatted.retryable);
      setError(formatted.message);
      setStatus("error");
    },
    [session],
  );

  useEffect(() => {
    if (!target) {
      deletedTargetIdRef.current = undefined;
      setPreview(undefined);
      setDeletedReport(undefined);
      setWithTasksChecked(false);
      setRequiresTasks(false);
      setError(undefined);
      setRetryable(false);
      setBusy(false);
      setStatus("ready");
      return;
    }
    return runProfileDeletePreviewEffect({
      open: true,
      hasInitial:
        initial !== undefined || deletedTargetIdRef.current === target.id,
      canWrite,
      loadPreview: (signal) => {
        setDeletedReport(undefined);
        setWithTasksChecked(false);
        void loadPreview(target, signal, true);
      },
      clearLoading: () =>
        setStatus((prev) => (prev === "loading" ? "ready" : prev)),
    });
  }, [target, canWrite, initial, loadPreview]);

  async function handleConfirmDelete(event: Event | undefined) {
    if (!target || !canWrite || busy) return;
    if (requiresTasks && !withTasksChecked) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    const interaction = profiler?.startInteraction(
      profileDeleteInteraction.deleteProfile,
      { input_kind: inputKind(event) },
    );
    setBusy(true);
    setError(undefined);
    setRetryable(false);

    const res = await session.deleteProfile(target.id, withTasksChecked, {
      ...interaction?.request(controller.signal),
      signal: controller.signal,
    });
    settleProfileDeleteOutcome({
      result: res,
      aborted: controller.signal.aborted,
      mounted: mountedRef.current,
      interaction,
      markDeleted: () => {
        deletedTargetIdRef.current = target.id;
      },
      setBusy,
      setDeletedReport,
      applyError: (failure) => {
        const formatted = formatDeleteProfileError(failure);
        setRequiresTasks(formatted.requiresTasks);
        setRetryable(formatted.retryable);
        setError(formatted.message);
      },
    });
  }

  function handleRetry(event: Event | undefined) {
    dispatchProfileDeleteRetry({
      hasTarget: target !== undefined,
      canWrite,
      busy,
      previewLoaded: preview !== undefined,
      requiresTasks,
      withTasksChecked,
      recordRetry: () =>
        commitLayout(
          profiler?.startInteraction(
            profileDeleteInteraction.retryDeleteProfile,
            { input_kind: inputKind(event) },
          ),
          "completed",
        ),
      reloadPreview: () => {
        if (!target) return;
        controllerRef.current?.abort();
        const controller = new AbortController();
        controllerRef.current = controller;
        void loadPreview(target, controller.signal, true);
      },
      retryConfirmDelete: () => {
        void handleConfirmDelete(event);
      },
    });
  }

  function handleDismiss(event: Event | undefined) {
    dismissDeleteProfileDialog({
      busy,
      deleted: deletedReport !== undefined,
      event,
      startCancel: (ev) =>
        profiler?.startInteraction(
          profileDeleteInteraction.cancelDeleteProfile,
          { input_kind: inputKind(ev) },
        ),
      abortInFlight: () => controllerRef.current?.abort(),
      closeDialog: onClose,
    });
  }

  const blockingRefusal =
    status === "error" && !requiresTasks && !retryable && error !== undefined;
  const hasPreviewOrConfirmedTasks =
    preview !== undefined || (requiresTasks && withTasksChecked);
  const canSubmitDelete =
    canWrite &&
    !busy &&
    status !== "loading" &&
    !blockingRefusal &&
    hasPreviewOrConfirmedTasks &&
    (!requiresTasks || withTasksChecked);
  const canRetry = canRetryProfileDelete({
    canWrite,
    busy,
    requiresTasks,
    withTasksChecked,
  });

  return (
    <AlertDialog
      open={open}
      dismissible={!busy}
      onOpenChange={(next, details) => {
        if (!next) handleDismiss(details.event);
      }}
    >
      <AlertDialogBackdrop className="profile-dialog-backdrop" />
      <AlertDialogContent
        className="profile-dialog"
        data-testid="profile-delete-dialog"
      >
        <AlertDialogTitle>
          {deletedReport
            ? "Profile deleted"
            : `Delete Profile “${target?.name ?? ""}”?`}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {deletedReport
            ? `Profile “${deletedReport.profile.name}” was deleted and a pre-delete safety Snapshot was recorded.`
            : "Deleting a Profile creates a safety Snapshot first, recoverably deletes its Tasks (when confirmed), and revokes Access Tokens scoped exclusively to this Profile."}
        </AlertDialogDescription>

        {!canWrite && (
          <div className="profile-dialog-banner" role="status">
            <p>
              Offline (read only): reconnect as an Owner to delete Profiles.
            </p>
          </div>
        )}

        {status === "loading" && (
          <p className="profile-dialog-meta" role="status">
            Checking Profile deletion impact…
          </p>
        )}

        {(preview || deletedReport) && (
          <dl
            className="profile-summary-grid"
            data-testid="profile-delete-summary"
          >
            <div>
              <dt>Profile</dt>
              <dd>{(deletedReport ?? preview)?.profile.name}</dd>
            </div>
            <div>
              <dt>Visible Tasks</dt>
              <dd>{(deletedReport ?? preview)?.tasks_affected}</dd>
            </div>
            <div>
              <dt>Access Tokens revoked</dt>
              <dd>{(deletedReport ?? preview)?.access_tokens_revoked}</dd>
            </div>
          </dl>
        )}

        {error && (
          <div
            className="profile-dialog-alert"
            role="alert"
            data-testid="profile-delete-error"
          >
            <p>{error}</p>
            {retryable && (
              <Button
                type="button"
                data-testid="profile-delete-retry"
                disabled={!canRetry}
                onClick={(event) => handleRetry(event.nativeEvent)}
              >
                Retry
              </Button>
            )}
          </div>
        )}

        {!deletedReport && requiresTasks && (
          <label className="profile-checkbox-row" htmlFor={checkboxId}>
            <input
              id={checkboxId}
              type="checkbox"
              data-testid="profile-delete-with-tasks"
              checked={withTasksChecked}
              disabled={busy}
              onChange={(event) => {
                const checked = event.target.checked;
                if (checked) {
                  commitLayout(
                    profiler?.startInteraction(
                      profileDeleteInteraction.confirmDeleteProfileTasks,
                      { input_kind: inputKind(event.nativeEvent) },
                    ),
                    "completed",
                  );
                }
                setWithTasksChecked(checked);
                if (checked && error) setError(undefined);
              }}
            />
            <span>Delete Tasks too (recoverable via Snapshots)</span>
          </label>
        )}

        <footer className="profile-dialog-footer">
          {deletedReport ? (
            <Button
              type="button"
              data-variant="solid"
              data-testid="profile-delete-done"
              onClick={(event) => handleDismiss(event.nativeEvent)}
            >
              Done
            </Button>
          ) : (
            <>
              <AlertDialogClose disabled={busy}>Cancel</AlertDialogClose>
              <Button
                type="button"
                data-destructive=""
                data-testid="profile-delete-confirm"
                disabled={!canSubmitDelete}
                onClick={(event) => void handleConfirmDelete(event.nativeEvent)}
              >
                {busy ? "Deleting…" : "Delete Profile"}
              </Button>
            </>
          )}
        </footer>
      </AlertDialogContent>
    </AlertDialog>
  );
}
