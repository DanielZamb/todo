import type { InteractionCategory } from "@todo/profiler";
import type { TaskDraft } from "./commands.ts";

// Every Interaction the editor starts, in one place. The Compact field drill
// has its own I08 subtypes, so Diagnostics and the Budget rows tell opening a
// field from the rest of direct manipulation.
export const drillInteraction = {
  open: { inventory_id: "I08", subtype: "openField" },
  back: { inventory_id: "I08", subtype: "fieldBack" },
} as const satisfies Record<string, InteractionCategory>;

// The detail panel's tabs: choosing one is a change of view (I04), as the History view's Back is.
export const tabInteraction = {
  inventory_id: "I04",
  subtype: "viewSwitch",
} as const satisfies InteractionCategory;

export const editInteraction = {
  title: { inventory_id: "I09", subtype: "editTitle" },
  description: { inventory_id: "I09", subtype: "editDescription" },
  priority: { inventory_id: "I09", subtype: "editPriority" },
  energy: { inventory_id: "I09", subtype: "editEnergy" },
} as const satisfies Record<keyof TaskDraft, InteractionCategory>;

// The Series dialog's Interactions: opening and closing it, each rule edit, and
// its three writes. The profiler already names every subtype.
export const seriesInteraction = {
  open: { inventory_id: "I17", subtype: "openSeries" },
  close: { inventory_id: "I17", subtype: "closeSeries" },
  editRule: { inventory_id: "I17", subtype: "editRule" },
  editWeekdays: { inventory_id: "I17", subtype: "editWeekdays" },
  create: { inventory_id: "I17", subtype: "createSeries" },
  save: { inventory_id: "I17", subtype: "saveSeries" },
  skip: { inventory_id: "I17", subtype: "skipOccurrence" },
} as const satisfies Record<string, InteractionCategory>;

// The Dependency dialog's Interactions: opening and closing it, and each Dependency a choice adds or removes. The profiler
// already names every subtype.
export const dependencyInteraction = {
  open: { inventory_id: "I21", subtype: "openDependencyPicker" },
  close: { inventory_id: "I21", subtype: "closeDependencyPicker" },
  toggle: { inventory_id: "I21", subtype: "toggleDependency" },
} as const satisfies Record<string, InteractionCategory>;
