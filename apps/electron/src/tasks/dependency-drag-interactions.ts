import type { InteractionCategory } from "@todo/profiler";

export const dependencyDragInteraction = {
  drag: { inventory_id: "I22", subtype: "dependencyDrag" },
  drop: { inventory_id: "I22", subtype: "dependencyDrop" },
} as const satisfies Record<string, InteractionCategory>;
