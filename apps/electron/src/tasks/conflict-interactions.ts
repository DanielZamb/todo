import type { InteractionCategory } from "@todo/profiler";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  commitLayout,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import type { Task } from "./commands.ts";
import { escapeIsBack, focusTarget } from "./conflict-guard.ts";
import { taskInteraction } from "./task-write.ts";

export const conflictInteraction = {
  openLatest: { inventory_id: "I16", subtype: "openLatest" },
  resolveField: { inventory_id: "I16", subtype: "resolveField" },
  saveResolution: { inventory_id: "I16", subtype: "saveResolution" },
  cancelConflict: { inventory_id: "I16", subtype: "cancelConflict" },
} as const satisfies Record<string, InteractionCategory>;

/** Conflict resolution pane open/focus state and I16 openLatest / cancelConflict receipts. */
export function useConflictResolutionPane({
  profiler,
  standing,
  conflictHost,
  surface,
  dialogOwnsConflict,
  pending,
  onConflictView,
  openSeries,
}: {
  profiler: ShellProfiler | undefined;
  standing: Task | undefined;
  conflictHost: HTMLElement | null | undefined;
  surface: RefObject<HTMLElement | null>;
  dialogOwnsConflict: boolean;
  pending: boolean;
  onConflictView: (open: boolean) => void;
  openSeries: () => void;
}) {
  const [viewOpen, setViewOpen] = useState(false);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const viewHeading = useRef<HTMLHeadingElement>(null);
  const conflictNav = useRef<
    | {
        readonly kind: "open" | "cancel";
        readonly interaction: ShellInteraction;
      }
    | undefined
  >(undefined);

  function closeView() {
    if (conflictNav.current?.kind === "open") {
      conflictNav.current.interaction.end("superseded");
      conflictNav.current = undefined;
    }
    setViewOpen(false);
    onConflictView(false);
  }

  function openView(from: HTMLElement | null, event?: Event) {
    opener.current = from;
    conflictNav.current?.interaction.end("superseded");
    const interaction = taskInteraction(
      profiler,
      conflictInteraction.openLatest,
      event,
    );
    conflictNav.current = interaction
      ? { kind: "open", interaction }
      : undefined;
    setViewOpen(true);
    onConflictView(true);
  }

  function reviewConflict(from: HTMLElement | null, event?: Event) {
    if (dialogOwnsConflict) openSeries();
    else openView(from, event);
  }

  function cancelView(event?: Event) {
    conflictNav.current?.interaction.end("superseded");
    const interaction = taskInteraction(
      profiler,
      conflictInteraction.cancelConflict,
      event,
    );
    conflictNav.current = interaction
      ? { kind: "cancel", interaction }
      : undefined;
    closeView();
  }

  useEffect(() => {
    if (viewOpen && !standing) closeView();
  });

  // The editor going away takes its resolution view with it so nothing stays open in the pane.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the host's setter is stable
  useEffect(
    () => () => {
      onConflictView(false);
      conflictNav.current?.interaction.end("superseded");
    },
    [],
  );

  useLayoutEffect(() => {
    if (viewOpen && conflictHost) {
      viewHeading.current?.focus();
      if (conflictNav.current?.kind === "open") {
        conflictHost.getBoundingClientRect();
        commitLayout(conflictNav.current.interaction, "completed");
        conflictNav.current = undefined;
      }
    }
  });

  const wasOpen = useRef(false);
  useEffect(() => {
    // Back returns focus to the control that opened the view; when that control is gone focus goes to the editor.
    if (wasOpen.current && !viewOpen) {
      const target = focusTarget(opener.current, surface.current);
      // The editor itself is taller than its pane: focusing it must not scroll the Task's title out of sight.
      target?.focus({ preventScroll: target === surface.current });
      if (conflictNav.current?.kind === "cancel") {
        target?.getBoundingClientRect();
        commitLayout(conflictNav.current.interaction, "completed");
        conflictNav.current = undefined;
      }
    }
    wasOpen.current = viewOpen;
  }, [viewOpen, surface]);

  useShortcut(
    "escape",
    (event) => {
      event.preventDefault();
      if (!pending) cancelView(event);
    },
    {
      allowInInput: true,
      when: () =>
        escapeIsBack(
          viewOpen,
          Boolean(
            conflictHost &&
              document.activeElement &&
              conflictHost.contains(document.activeElement),
          ),
        ),
    },
  );

  return {
    viewOpen,
    reviewButton,
    viewHeading,
    reviewConflict,
    closeView,
    cancelView,
  };
}
