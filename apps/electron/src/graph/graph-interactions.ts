import type { InteractionCategory } from "@todo/profiler";
import {
  commitLayout,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { taskInteraction } from "../tasks/task-write.ts";

/** All ten I23 diagnostics subtypes emitted by the Dependency graph stage. */
export const graphInteraction = {
  show: { inventory_id: "I23", subtype: "showDependencyDiagram" },
  select: { inventory_id: "I23", subtype: "graphSelect" },
  menu: { inventory_id: "I23", subtype: "graphMenu" },
  expand: { inventory_id: "I23", subtype: "graphExpand" },
  group: { inventory_id: "I23", subtype: "graphGroup" },
  pan: { inventory_id: "I23", subtype: "graphPan" },
  zoom: { inventory_id: "I23", subtype: "graphZoom" },
  reset: { inventory_id: "I23", subtype: "graphReset" },
  retry: { inventory_id: "I23", subtype: "retryGraph" },
  close: { inventory_id: "I23", subtype: "closeGraph" },
} as const satisfies Record<string, InteractionCategory>;

export type GraphInteractionKey = keyof typeof graphInteraction;

export type PendingGraphReceipt = {
  readonly interaction: ShellInteraction;
  readonly outcome: "completed" | "failed";
};

/** Starts an instrumented I23 interaction for the Dependency graph stage. */
export function startGraphInteraction(
  profiler: ShellProfiler | undefined,
  key: GraphInteractionKey,
  event?: Event,
): ShellInteraction | undefined {
  return taskInteraction(profiler, graphInteraction[key], event);
}

/**
 * Classifies viewport changes into user-driven `pan` or `zoom` interactions;
 * programmatic fits and focus reveals return undefined so they are not counted.
 */
export function viewportInteractionKind(
  reason: string,
  event?: Event,
): "pan" | "zoom" | undefined {
  if (reason === "imperative" || reason === "focus-in") return undefined;
  if (reason === "pinch" || reason === "zoom-key") return "zoom";
  if (reason === "wheel") {
    const zoom =
      event !== undefined &&
      "ctrlKey" in event &&
      Boolean((event as WheelEvent).ctrlKey || (event as WheelEvent).metaKey);
    return zoom ? "zoom" : "pan";
  }
  if (reason === "drag" || reason === "find-in-page" || reason === "pan") {
    return "pan";
  }
  return undefined;
}

/** Commits queued I23 receipts after forcing a synchronous layout read on `surface`. */
export function flushGraphReceipts(
  surface: HTMLElement | null | undefined,
  queue: PendingGraphReceipt[],
): void {
  if (queue.length === 0) return;
  const items = queue.splice(0, queue.length);
  surface?.getBoundingClientRect();
  for (const { interaction, outcome } of items) {
    commitLayout(interaction, outcome);
  }
}

/** Ends queued but uncommitted I23 receipts as superseded on unmount or replacement. */
export function supersedeGraphReceipts(queue: PendingGraphReceipt[]): void {
  if (queue.length === 0) return;
  const items = queue.splice(0, queue.length);
  for (const { interaction } of items) {
    interaction.end("superseded");
  }
}

/** Single-owner handoff slot ensuring an uncommitted interaction is ended at most once. */
export function createObservationSlot() {
  let pending: ShellInteraction | undefined;
  return {
    set(next: ShellInteraction | undefined) {
      pending?.end("superseded");
      pending = next;
    },
    take(): ShellInteraction | undefined {
      const current = pending;
      pending = undefined;
      return current;
    },
    dispose() {
      pending?.end("superseded");
      pending = undefined;
    },
  };
}
