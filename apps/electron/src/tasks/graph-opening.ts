import type { Task } from "./commands.ts";

type Id = Task["id"];

export type OpenGraphWithDraft<Draft> = (
  event: Event,
  trigger: HTMLElement,
  draft: Draft,
) => void;

export type GraphLaunch<Draft> = { readonly root: Id; readonly draft: Draft };

/** Launches the Dependency graph stage for the open Task, never while Quick add is open or nothing is selected. */
export function launchGraph<Draft>(
  selected: Id | undefined,
  quickOpen: boolean,
  draft: Draft,
): GraphLaunch<Draft> | undefined {
  return selected && !quickOpen ? { root: selected, draft } : undefined;
}

export type GraphLeave<Draft> =
  | { readonly kind: "close" }
  | {
      readonly kind: "open";
      readonly id: Id;
      readonly draft: Draft;
      readonly returnTo: { readonly id: Id; readonly group: undefined };
    };

/** Closes the stage or transitions onto another selected Task while parking the source draft. */
export function leaveGraph<Draft>(
  launch: GraphLaunch<Draft>,
  selected: Id | undefined,
  opened: Id | undefined,
): GraphLeave<Draft> {
  if (opened === undefined || opened === selected) return { kind: "close" };
  return {
    kind: "open",
    id: opened,
    draft: launch.draft,
    returnTo: { id: opened, group: undefined },
  };
}

/** Restores focus to the opening control when usable, else falls back to the workspace trigger. */
export function focusAfterGraph<Control>(
  trigger: Control | null | undefined,
  usable: (control: Control) => boolean | undefined,
  fallback: Control | null | undefined,
): Control | null | undefined {
  return trigger && usable(trigger) ? trigger : fallback;
}
