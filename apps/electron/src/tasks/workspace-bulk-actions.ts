import { graphInteraction } from "../graph/graph-interactions.ts";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { ShellAction } from "../shell/navigation.tsx";
import { batchInteraction, importInteraction } from "./bulk-interactions.ts";
import { taskInteraction } from "./task-write.ts";

export function buildWorkspaceBulkActions({
  profiler,
  disabled,
  recordReceipt,
  onOpenBatch,
  onOpenImport,
  onOpenDependencies,
}: {
  readonly profiler?: ShellProfiler;
  readonly disabled: boolean;
  readonly recordReceipt: (
    interaction: ReturnType<typeof taskInteraction>,
  ) => void;
  readonly onOpenBatch: () => void;
  readonly onOpenImport: () => void;
  readonly onOpenDependencies: () => void;
}): readonly ShellAction[] {
  return [
    {
      id: "edit-tasks",
      name: "Edit Tasks…",
      disabled,
      select: (event) => {
        recordReceipt(taskInteraction(profiler, batchInteraction.open, event));
        onOpenBatch();
      },
    },
    {
      id: "import",
      name: "Import…",
      disabled,
      select: (event) => {
        recordReceipt(taskInteraction(profiler, importInteraction.open, event));
        onOpenImport();
      },
    },
    {
      id: "profile-dependencies",
      name: "Profile Dependencies…",
      disabled,
      select: (event) => {
        recordReceipt(taskInteraction(profiler, graphInteraction.show, event));
        onOpenDependencies();
      },
    },
  ];
}
