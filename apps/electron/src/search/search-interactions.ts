import type { InteractionCategory } from "@todo/profiler";
import type { Token } from "@ui-sdk/react/token-input";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { filterChip } from "./search-input.ts";

export const filterInteraction = {
  open: { inventory_id: "I05", subtype: "openFilters" },
  edit: { inventory_id: "I05", subtype: "filters" },
  project: { inventory_id: "I05", subtype: "projectFilter" },
  tag: { inventory_id: "I05", subtype: "tagFilter" },
  cancel: { inventory_id: "I05", subtype: "cancelFilters" },
} as const satisfies Record<string, InteractionCategory>;

export const searchInputInteraction = {
  focus: { inventory_id: "I06", subtype: "focusSearch" },
  echo: { inventory_id: "I06", subtype: "searchEcho" },
} as const satisfies Record<string, InteractionCategory>;

export function filterCategoryForGroup(label: string): InteractionCategory {
  if (label === "Project") return filterInteraction.project;
  if (label === "Tag") return filterInteraction.tag;
  return filterInteraction.edit;
}

export function toggleFilterChoice(
  prior: readonly Token[],
  value: string,
  name: string,
  groupChoices: readonly (readonly [string, string])[],
  multiSelect: boolean,
): readonly Token[] {
  const selected = prior.some((filter) => filter.value === value);
  if (multiSelect) {
    return selected
      ? prior.filter((filter) => filter.value !== value)
      : [...prior, filterChip(value, name)];
  }
  const other = prior.filter(
    (filter) => !groupChoices.some(([word]) => word === filter.value),
  );
  return selected ? other : [...other, filterChip(value, name)];
}

export function shouldRecordSearchEcho(category: InteractionCategory): boolean {
  return (
    category.inventory_id === "I06" &&
    (category.subtype === "search" || category.subtype === "pasteSearch")
  );
}

export function recordSearchFocus(
  profiler: ShellProfiler | undefined,
  compact: boolean,
  event: Event | undefined,
  editor: HTMLElement | null,
) {
  if (!profiler) return;
  const interaction = profiler.startInteraction(searchInputInteraction.focus, {
    mode: compact ? "compact" : "full",
    input_kind: inputKind(event),
  });
  editor?.getBoundingClientRect();
  commitLayout(interaction, "completed");
}

export function useSearchEchoReceipt(
  profiler: ShellProfiler | undefined,
  compact: boolean,
  editorRef: RefObject<HTMLElement | null>,
) {
  const receipt = useRef<ShellInteraction | undefined>(undefined);

  useLayoutEffect(() => {
    const pending = receipt.current;
    if (!pending) return;
    receipt.current = undefined;
    editorRef.current?.getBoundingClientRect();
    commitLayout(pending, "completed");
  });

  useEffect(
    () => () => {
      receipt.current?.end("superseded");
      receipt.current = undefined;
    },
    [],
  );

  return (event?: Event, keyboard = false) => {
    receipt.current?.end("superseded");
    receipt.current = profiler?.startInteraction(searchInputInteraction.echo, {
      mode: compact ? "compact" : "full",
      input_kind: keyboard ? "keyboard" : inputKind(event),
    });
  };
}
