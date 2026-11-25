import type { ProfileSnapshot } from "@todo/client-core";
import { type RefObject, useLayoutEffect } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { WorkspaceSettings } from "../shell/workspace-settings.tsx";
import type { ProfileId, Task } from "./commands.ts";
import { DeleteTaskDialog } from "./delete-task-dialog.tsx";
import type { HistoryContext } from "./history-record.tsx";
import { HistoryView } from "./history-view.tsx";
import {
  TransferDialog,
  type TransferDialogTarget,
} from "./transfer-dialog.tsx";
import type {
  OpenProfileTask,
  ProfileView,
} from "./use-desktop-menu-actions.ts";
import type { HistoryRevertControl } from "./use-history-revert.ts";
import type { useTaskHistory } from "./use-task-history.ts";

type ProfileCatalogItem = {
  readonly id: ProfileId;
  readonly name: string;
};

type LifecycleHandle = {
  readonly transferTarget: TransferDialogTarget | undefined;
  readonly closeTransfer: () => void;
  readonly deleteTarget: Task | undefined;
  readonly closeDelete: () => void;
};

export function WorkspaceLifecycleDialogs({
  lifecycle,
  snapshot,
  profiles,
  session,
  profiler,
  canWrite,
  onDeletedTask,
  onPurgedTask,
  onOpenHistory,
  onOpenTransferredTask,
}: {
  readonly lifecycle: LifecycleHandle;
  readonly snapshot: ProfileSnapshot;
  readonly profiles: readonly ProfileCatalogItem[];
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler;
  readonly canWrite: boolean;
  readonly onDeletedTask: (taskId: Task["id"]) => void;
  readonly onPurgedTask: () => void;
  readonly onOpenHistory: (event: Event, button: HTMLElement) => void;
  readonly onOpenTransferredTask?: (
    destinationId: Task["profile_id"],
    taskId: Task["id"],
    event: Event | undefined,
  ) => void;
}) {
  return (
    <>
      <TransferDialog
        target={lifecycle.transferTarget}
        liveTask={
          lifecycle.transferTarget
            ? snapshot.tasks.get(lifecycle.transferTarget.task.id)
            : undefined
        }
        snapshot={snapshot}
        profiles={profiles}
        session={session}
        profiler={profiler}
        canWrite={canWrite}
        onClose={lifecycle.closeTransfer}
        onOpenTransferredTask={(destinationId, taskId, event) => {
          onOpenTransferredTask?.(destinationId, taskId, event);
        }}
      />
      <DeleteTaskDialog
        target={lifecycle.deleteTarget}
        liveTask={
          lifecycle.deleteTarget
            ? snapshot.tasks.get(lifecycle.deleteTarget.id)
            : undefined
        }
        snapshot={snapshot}
        session={session}
        profiler={profiler}
        canWrite={canWrite}
        onDeleted={onDeletedTask}
        onPurged={onPurgedTask}
        onOpenHistory={(_taskId, event, button) => {
          lifecycle.closeDelete();
          onOpenHistory(event, button);
        }}
        onClose={lifecycle.closeDelete}
      />
    </>
  );
}

/** Renders the History view when active in Side-by-side pane or Compact takeover. */
export function WorkspaceHistoryPanel({
  history,
  task,
  state,
  historyContext,
  compact,
  hasSelectedTask,
  historyTask,
  bridge,
  profiler,
  revertControl,
}: {
  readonly history: ReturnType<typeof useTaskHistory>;
  readonly task: Task | false | undefined;
  readonly state: ProfileView;
  readonly historyContext: HistoryContext;
  readonly compact: boolean;
  readonly hasSelectedTask: boolean;
  readonly historyTask: Task["id"] | undefined;
  readonly bridge: DesktopBridge;
  readonly profiler?: ShellProfiler | undefined;
  readonly revertControl: HistoryRevertControl | undefined;
}) {
  if (!history.history) return null;
  const { snapshot, recovery } = state;
  const recoveryTask = recovery?.recovery.task;
  return (
    <HistoryView
      history={history.history}
      task={task || snapshot.tasks.get(history.history.task)}
      context={{ ...historyContext, task: history.history.task }}
      compact={compact}
      intoEditor={hasSelectedTask}
      result={history.result}
      recovery={historyTask === recoveryTask ? recovery?.reason : undefined}
      back={history.back}
      onRetry={history.retry}
      copyText={bridge.clipboard?.copyTaskId ?? bridge.copyText}
      profiler={profiler}
      revert={revertControl}
    />
  );
}

/** Renders the workspace settings panel from the current Profile view. */
export function WorkspaceProfileSettings({
  state,
  bridge,
  session,
  profiler,
  canWrite,
  compact,
  notifications,
}: {
  readonly state: ProfileView;
  readonly bridge: DesktopBridge;
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler | undefined;
  readonly canWrite: boolean;
  readonly compact: boolean;
  readonly notifications?: Parameters<
    typeof WorkspaceSettings
  >[0]["notifications"];
}) {
  return (
    <WorkspaceSettings
      session={session}
      bridge={bridge}
      profiler={profiler}
      profiles={state.profiles}
      snapshot={state.snapshot}
      canWrite={canWrite}
      compact={compact}
      reconnecting={state.reconnecting}
      signingOut={Boolean(state.signingOut)}
      connectionError={state.connectionError}
      notifications={notifications}
    />
  );
}

export type TaskWorkspaceProps = {
  bridge: DesktopBridge;
  session: DesktopSession;
  profiler?: ShellProfiler;
  state: ProfileView;
  initialSelected?: Task["id"];
  onConsumeInitialSelected?: () => void;
  onOpenTransferredTask?: OpenProfileTask;
  onOpenDiscoveredTask?: OpenProfileTask;
  notifications?: Parameters<typeof WorkspaceSettings>[0]["notifications"];
};

/** Syncs external `initialSelected` navigation and restores focus after closing the editor. */
export function useWorkspaceSelectionSync<Opener>({
  initialSelected,
  snapshot,
  selected,
  taskPresent,
  quickOpen,
  surface,
  returnTo,
  focusBack,
  addButton,
  findOpener,
  setSelected,
  setDeleted,
  setDeletedHistoryTask,
  onConsumeInitialSelected,
}: {
  readonly initialSelected: Task["id"] | undefined;
  readonly snapshot: ProfileSnapshot;
  readonly selected: Task["id"] | undefined;
  readonly taskPresent: boolean;
  readonly quickOpen: boolean;
  readonly surface: RefObject<HTMLDivElement | null>;
  readonly returnTo: RefObject<Opener | null>;
  readonly focusBack: RefObject<boolean>;
  readonly addButton: RefObject<HTMLButtonElement | null>;
  readonly findOpener: (
    root: HTMLElement | null,
    opener: Opener,
  ) => HTMLElement | null | undefined;
  readonly setSelected: (id: Task["id"] | undefined) => void;
  readonly setDeleted: (deleted: boolean) => void;
  readonly setDeletedHistoryTask: (id: Task["id"] | undefined) => void;
  readonly onConsumeInitialSelected?: (() => void) | undefined;
}) {
  useLayoutEffect(() => {
    if (!initialSelected) return;
    if (snapshot.tasks.has(initialSelected)) {
      setDeleted(false);
      setDeletedHistoryTask(undefined);
      setSelected(initialSelected);
    } else {
      setDeleted(true);
    }
    onConsumeInitialSelected?.();
  }, [
    initialSelected,
    snapshot,
    onConsumeInitialSelected,
    setDeleted,
    setDeletedHistoryTask,
    setSelected,
  ]);

  useLayoutEffect(() => {
    if (selected && !taskPresent) {
      focusBack.current = true;
      setSelected(undefined);
      setDeleted(true);
    }
    if (!selected && !quickOpen && focusBack.current) {
      focusBack.current = false;
      const opener = returnTo.current;
      returnTo.current = null;
      (
        (opener && findOpener(surface.current, opener)) ??
        addButton.current
      )?.focus();
    }
  }, [
    selected,
    taskPresent,
    quickOpen,
    surface,
    returnTo,
    focusBack,
    addButton,
    findOpener,
    setDeleted,
    setSelected,
  ]);
}
