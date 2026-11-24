import type { InteractionCategory } from "@todo/profiler";
import type { Task, Transition } from "./commands.ts";

// Every Interaction the editor starts, in one place. The Compact field drill
// has its own I08 subtypes, so Diagnostics and the Budget rows tell opening a
// field from the rest of direct manipulation.
export const drillInteraction = {
  open: { inventory_id: "I08", subtype: "openField" },
  back: { inventory_id: "I08", subtype: "fieldBack" },
} as const satisfies Record<string, InteractionCategory>;

export const inspectorInteraction = {
  open: { inventory_id: "I07", subtype: "openInspector" },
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
} as const satisfies Record<
  "title" | "description" | "priority" | "energy",
  InteractionCategory
>;

export const transitionInteraction = {
  inventory_id: "I12",
  subtype: "taskTransition",
} as const satisfies InteractionCategory;

export const primaryTransitionFor = (status: Task["status"]): Transition =>
  status === "done" || status === "cancelled" ? "reopen" : "complete";

// The Series dialog's Interactions: opening and closing it, each rule edit, and
// its three writes. The profiler already names every subtype.
export const seriesInteraction = {
  open: { inventory_id: "I17", subtype: "openSeries" },
  editRule: { inventory_id: "I17", subtype: "editRule" },
  editWeekdays: { inventory_id: "I17", subtype: "editWeekdays" },
  editTimeZone: { inventory_id: "I17", subtype: "editTimeZone" },
  editExclusions: { inventory_id: "I17", subtype: "editExclusions" },
  initialDependencies: {
    inventory_id: "I17",
    subtype: "initialDependencies",
  },
  create: { inventory_id: "I17", subtype: "createSeries" },
  save: { inventory_id: "I17", subtype: "saveSeries" },
  skip: { inventory_id: "I17", subtype: "skipOccurrence" },
  close: { inventory_id: "I17", subtype: "closeSeries" },
} as const satisfies Record<string, InteractionCategory>;

// The Dependency dialog's Interactions: opening, searching, prefix lookup, initial edge creation, toggle, and closing.
export const dependencyInteraction = {
  open: { inventory_id: "I21", subtype: "openDependencyPicker" },
  openSection: { inventory_id: "I21", subtype: "openDependencies" },
  search: { inventory_id: "I21", subtype: "dependencySearch" },
  prefix: { inventory_id: "I21", subtype: "dependencyPrefix" },
  initialEdge: { inventory_id: "I21", subtype: "initialEdge" },
  close: { inventory_id: "I21", subtype: "closeDependencyPicker" },
  toggle: { inventory_id: "I21", subtype: "toggleDependency" },
} as const satisfies Record<string, InteractionCategory>;
