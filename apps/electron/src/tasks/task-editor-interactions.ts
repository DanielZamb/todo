import type { InteractionCategory } from "@todo/profiler";
import type { TaskDraft } from "./commands.ts";

// Every Interaction the editor starts, in one place. The Compact field drill
// has its own I08 subtypes, so Diagnostics and the Budget rows tell opening a
// field from the rest of direct manipulation.
export const drillInteraction = {
  open: { inventory_id: "I08", subtype: "openField" },
  back: { inventory_id: "I08", subtype: "fieldBack" },
} as const satisfies Record<string, InteractionCategory>;

export const editInteraction = {
  title: { inventory_id: "I09", subtype: "editTitle" },
  description: { inventory_id: "I09", subtype: "editDescription" },
  priority: { inventory_id: "I09", subtype: "editPriority" },
  energy: { inventory_id: "I09", subtype: "editEnergy" },
} as const satisfies Record<keyof TaskDraft, InteractionCategory>;
