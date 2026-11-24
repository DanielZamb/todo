import {
  type DependencyGraph,
  longestChain,
  type ProfileSnapshot,
} from "@todo/client-core";
import type { Task } from "../tasks/commands.ts";

type Id = Task["id"];
type Report = DependencyGraph["report"];

export type StageState = {
  readonly root: Id;
  readonly selected: Id;
  readonly focused: Id | null;
  readonly expanded: ReadonlySet<Id>;
  readonly overview: boolean;
  readonly camera: "fit" | "manual";
};

export type GraphLoadState =
  | { readonly kind: "idle"; readonly root: Id }
  | { readonly kind: "loading"; readonly root: Id }
  | {
      readonly kind: "ready";
      readonly root: Id;
      readonly report: Report;
      readonly tasksRef: ProfileSnapshot["tasks"];
      readonly dependenciesRef: ProfileSnapshot["dependencies"];
    }
  | { readonly kind: "not_found"; readonly root: Id; readonly message: string }
  | { readonly kind: "error"; readonly root: Id; readonly message: string };

const nobody: ReadonlySet<Id> = new Set();

export const openStage = (root: Id): StageState => ({
  root,
  selected: root,
  focused: root,
  expanded: nobody,
  overview: false,
  camera: "fit",
});

const known = (report: Report, id: Id) =>
  report.nodes.some((node) => node.task.id === id);

/** Reconciles stage UI state after SSE patches or HTTP graph changes without dropping user state. */
export function reconcile(
  state: StageState,
  report: Report | null,
): StageState {
  if (!report)
    return state.selected === state.root &&
      state.focused === null &&
      state.expanded.size === 0 &&
      state.camera === "fit"
      ? state
      : { ...openStage(state.root), focused: null };
  const selected = known(report, state.selected) ? state.selected : state.root;
  const focused =
    state.focused !== null && !known(report, state.focused)
      ? state.root
      : state.focused;
  const expanded = [...state.expanded].filter((id) => known(report, id));
  return selected === state.selected &&
    focused === state.focused &&
    expanded.length === state.expanded.size
    ? state
    : {
        ...state,
        selected,
        focused,
        expanded:
          expanded.length === state.expanded.size
            ? state.expanded
            : new Set(expanded),
      };
}

/** Previews a Task in the detail rail and moves diagram keyboard focus to it. */
export function preview(state: StageState, report: Report, id: Id): StageState {
  return known(report, id) && (state.selected !== id || state.focused !== id)
    ? { ...state, selected: id, focused: id }
    : state;
}

/** Tracks diagram focus; leaving the diagram keeps the last previewed Task. */
export function focus(
  state: StageState,
  report: Report,
  id: Id | null,
): StageState {
  if (id === null)
    return state.focused === null ? state : { ...state, focused: null };
  return preview(state, report, id);
}

/** Expands one node's direct blockers and dependents in the visible subgraph. */
export function expand(state: StageState, report: Report, id: Id): StageState {
  return known(report, id) && !state.expanded.has(id)
    ? { ...state, expanded: new Set([...state.expanded, id]) }
    : state;
}

export const showWhole = (state: StageState, overview: boolean): StageState =>
  state.overview === overview ? state : { ...state, overview };

export const cameraMoved = (state: StageState): StageState =>
  state.camera === "manual" ? state : { ...state, camera: "manual" };

export const resetCamera = (state: StageState): StageState => ({
  ...state,
  camera: "fit",
  focused: state.selected,
});

export const refits = (state: StageState) => state.camera === "fit";

/** Computes visible node ids in topological order (neighbourhood-first or whole component). */
export function visibleIds(state: StageState, report: Report): readonly Id[] {
  if (state.overview) return report.topological_order;
  const seeds = new Set([state.root, ...state.expanded]);
  const shown = new Set(seeds);
  for (const edge of report.edges) {
    if (seeds.has(edge.dependent_id)) shown.add(edge.blocker_id);
    if (seeds.has(edge.blocker_id)) shown.add(edge.dependent_id);
  }
  return report.topological_order.filter((id) => shown.has(id));
}

/** Shows the whole-graph toggle whenever additional nodes exist or overview is currently active. */
export const canToggleWhole = (state: StageState, report: Report) =>
  state.overview ||
  visibleIds({ ...state, overview: false }, report).length <
    report.nodes.length;

/**
 * Reconciles the fetched HTTP `GraphReport` with the live SSE `ProfileSnapshot`:
 * uses the server report while snapshot Maps match, and yields immediately to
 * SSE patches (or offline/error snapshot fallback) without losing user state.
 */
export function resolveActiveGraph(
  load: GraphLoadState,
  snapshotGraph: DependencyGraph | null,
  snapshot: ProfileSnapshot,
  root: Id,
): DependencyGraph | null {
  if (
    load.kind === "ready" &&
    load.root === root &&
    load.tasksRef === snapshot.tasks &&
    load.dependenciesRef === snapshot.dependencies
  ) {
    return { report: load.report, chain: longestChain(load.report, root) };
  }
  if (load.kind === "not_found" && load.root === root && !snapshotGraph) {
    return null;
  }
  return snapshotGraph;
}

/** Returns the HTTP graph failure message when applicable to the current root. */
export function loadErrorFor(
  load: GraphLoadState,
  root: Id,
): string | undefined {
  return load.kind === "error" && load.root === root ? load.message : undefined;
}
