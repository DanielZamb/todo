import type { InteractionCategory } from "@todo/profiler";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import {
  commitLayout,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { inspectorInteraction } from "./task-editor-interactions.ts";
import { taskInteraction } from "./task-write.ts";

export const quickAddInteraction = {
  quickAdd: { inventory_id: "I11", subtype: "quickAdd" },
  parse: { inventory_id: "I11", subtype: "parseQuickAdd" },
  adjust: { inventory_id: "I11", subtype: "adjustQuickAdd" },
  removeChip: { inventory_id: "I11", subtype: "removeChip" },
  addAndEdit: { inventory_id: "I11", subtype: "addAndEdit" },
  close: { inventory_id: "I11", subtype: "closeQuickAdd" },
} as const satisfies Record<string, InteractionCategory>;

export function quickAddSubmitCategory(
  planKind: "parsed" | "plain",
  editAfter: boolean,
  plainCategory: InteractionCategory,
): InteractionCategory {
  if (editAfter) return quickAddInteraction.addAndEdit;
  if (planKind === "parsed") return quickAddInteraction.quickAdd;
  return plainCategory;
}

/** Tracks pending I07 openInspector layout receipt until the workspace mounts the inspector pane. */
export function useInspectorOpenReceipt(
  profiler: ShellProfiler | undefined,
  isOpen: boolean,
  surfaceRef: RefObject<HTMLElement | null>,
) {
  const pending = useRef<ShellInteraction | undefined>(undefined);

  useLayoutEffect(() => {
    const active = pending.current;
    if (!active) return;
    if (isOpen) {
      pending.current = undefined;
      surfaceRef.current?.getBoundingClientRect();
      commitLayout(active, "completed");
    } else {
      pending.current = undefined;
      active.end("superseded");
    }
  }, [isOpen, surfaceRef]);

  useEffect(
    () => () => {
      pending.current?.end("superseded");
      pending.current = undefined;
    },
    [],
  );

  return {
    begin(event?: Event) {
      pending.current?.end("superseded");
      pending.current = taskInteraction(
        profiler,
        inspectorInteraction.open,
        event,
      );
    },
  };
}
