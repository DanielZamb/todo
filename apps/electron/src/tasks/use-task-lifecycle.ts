import { useState } from "react";
import { commitLayout, type ShellProfiler } from "../shell/interaction.ts";
import type { Task } from "./commands.ts";
import {
  deleteInteraction,
  transferInteraction,
} from "./lifecycle-interactions.ts";
import type { TaskLifecycleTriggers } from "./task-editor-menu.tsx";
import { taskInteraction } from "./task-write.ts";
import type { TransferDialogTarget } from "./transfer-dialog.tsx";

export function useTaskLifecycle({
  profiler,
}: {
  readonly profiler?: ShellProfiler;
}) {
  const [transferTarget, setTransferTarget] = useState<TransferDialogTarget>();
  const [deleteTarget, setDeleteTarget] = useState<Task>();

  function triggersFor(task: Task): TaskLifecycleTriggers {
    return {
      onMove(event) {
        commitLayout(
          taskInteraction(profiler, transferInteraction.openMove, event),
          "completed",
        );
        setTransferTarget({ mode: "move", task });
      },
      onCopy(event) {
        commitLayout(
          taskInteraction(profiler, transferInteraction.openCopy, event),
          "completed",
        );
        setTransferTarget({ mode: "copy", task });
      },
      onDelete(event) {
        commitLayout(
          taskInteraction(profiler, deleteInteraction.openDelete, event),
          "completed",
        );
        setDeleteTarget(task);
      },
    };
  }

  return {
    transferTarget,
    closeTransfer: () => setTransferTarget(undefined),
    deleteTarget,
    closeDelete: () => setDeleteTarget(undefined),
    triggersFor,
  };
}
