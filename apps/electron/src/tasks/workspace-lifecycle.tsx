import type { ProfileSnapshot } from "@todo/client-core";
import type { DesktopSession } from "../App.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { ProfileId, Task } from "./commands.ts";
import { DeleteTaskDialog } from "./delete-task-dialog.tsx";
import {
  TransferDialog,
  type TransferDialogTarget,
} from "./transfer-dialog.tsx";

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
