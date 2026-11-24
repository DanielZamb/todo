import type { DependencyGraph, ProfileSnapshot } from "@todo/client-core";
import type { Task } from "../tasks/commands.ts";
import { type EditorDraft, editorDirty } from "../tasks/task-editor-state.ts";

type Id = Task["id"];
type Report = DependencyGraph["report"];

export const GRAPH_EDIT_READ_ONLY_REASON =
  "Dependencies are read-only while offline or writes are unavailable.";
export const GRAPH_EDIT_DIRTY_REASON =
  "This Task has unsaved changes in the editor. Save or discard them first.";
export const GRAPH_EDIT_BUSY_REASON = "A change is still being saved.";
export const GRAPH_EDIT_MISSING_REASON = "Task not found.";

export type GraphEditGate =
  | { readonly allowed: true; readonly task: Task }
  | {
      readonly allowed: false;
      readonly kind: "read_only" | "dirty" | "busy" | "missing";
      readonly reason: string;
    };

/**
 * Collects Task IDs with unsaved editor drafts, letting the active editor's
 * live draft state supersede any stale parked draft for `active.root`.
 */
export function dirtyDraftTaskIds(
  parked: ReadonlyMap<Id, EditorDraft> | undefined,
  active?: { readonly root: Id; readonly draft: EditorDraft | undefined },
): ReadonlySet<Id> {
  const dirty = new Set<Id>();
  if (parked) {
    for (const [taskId, draft] of parked) {
      if (active && taskId === active.root) continue;
      if (editorDirty(draft)) dirty.add(taskId);
    }
  }
  if (active && editorDirty(active.draft)) {
    dirty.add(active.root);
  }
  return dirty;
}

/** Collects Task IDs that currently have a write intent in flight. */
export function pendingTaskIds(
  pending: readonly { readonly task?: Id }[],
): ReadonlySet<Id> {
  const ids = new Set<Id>();
  for (const entry of pending) {
    if (entry.task !== undefined) ids.add(entry.task);
  }
  return ids;
}

/** Resolves a specific graph node's Task record without falling back to the stage root. */
export function resolveGraphTask(
  id: Id,
  snapshot: Pick<ProfileSnapshot, "tasks">,
  report: Report | null,
): Task | undefined {
  return (
    snapshot.tasks.get(id) ??
    report?.nodes.find((entry) => entry.task.id === id)?.task
  );
}

/** Determines whether Dependency editing may open from the graph for `task` and why if not. */
export function graphEditGate({
  task,
  canWrite,
  online,
  dirtyDrafts,
  pendingTasks,
  hasSession,
}: {
  readonly task: Task | undefined;
  readonly canWrite: boolean;
  readonly online: boolean;
  readonly dirtyDrafts?: ReadonlySet<Id>;
  readonly pendingTasks?: ReadonlySet<Id>;
  readonly hasSession: boolean;
}): GraphEditGate {
  if (!task) {
    return {
      allowed: false,
      kind: "missing",
      reason: GRAPH_EDIT_MISSING_REASON,
    };
  }
  if (!online || !canWrite || !hasSession) {
    return {
      allowed: false,
      kind: "read_only",
      reason: GRAPH_EDIT_READ_ONLY_REASON,
    };
  }
  if (dirtyDrafts?.has(task.id)) {
    return {
      allowed: false,
      kind: "dirty",
      reason: GRAPH_EDIT_DIRTY_REASON,
    };
  }
  if (pendingTasks?.has(task.id)) {
    return {
      allowed: false,
      kind: "busy",
      reason: GRAPH_EDIT_BUSY_REASON,
    };
  }
  return { allowed: true, task };
}

/** Resolves and validates `targetId` for opening the Dependency dialog from the graph. */
export function openGraphEditTarget(
  targetId: Id,
  snapshot: Pick<ProfileSnapshot, "tasks">,
  report: Report | null,
  options: {
    readonly canWrite: boolean;
    readonly online: boolean;
    readonly dirtyDrafts?: ReadonlySet<Id>;
    readonly pendingTasks?: ReadonlySet<Id>;
    readonly hasSession: boolean;
  },
): Task | null {
  const gate = graphEditGate({
    task: resolveGraphTask(targetId, snapshot, report),
    ...options,
  });
  return gate.allowed ? gate.task : null;
}

/** Guards graph stage Escape closing while menus or the Dependency dialog are open. */
export function shouldCloseStageOnEscape({
  key,
  defaultPrevented,
  menuOpen,
  editOpen,
}: {
  readonly key: string;
  readonly defaultPrevented: boolean;
  readonly menuOpen: boolean;
  readonly editOpen: boolean;
}): boolean {
  return key === "Escape" && !defaultPrevented && !menuOpen && !editOpen;
}
