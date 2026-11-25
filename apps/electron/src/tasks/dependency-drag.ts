import type { ProfileSnapshot } from "@todo/client-core";
import { addDependency, type Task, type TaskCall } from "./commands.ts";
import type { WriteState } from "./task-write.ts";

export const DEPENDENCY_DRAG_MIME = "application/x-todo-task-id";

export type RowAvailability = {
  readonly canWrite: boolean;
  readonly pending: boolean;
  readonly writeState: WriteState;
};

export type DependencyDropCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        | "no_source"
        | "self"
        | "unavailable"
        | "already_linked"
        | "reverse_cycle";
      readonly message: string;
    };

export function isRowWritable(
  canWrite: boolean,
  pending: boolean,
  writeState: WriteState,
): boolean {
  return (
    canWrite &&
    !pending &&
    writeState.kind !== "pending" &&
    writeState.kind !== "unknown" &&
    writeState.kind !== "stale_scope"
  );
}

function rowWritable({
  canWrite,
  pending,
  writeState,
}: RowAvailability): boolean {
  return isRowWritable(canWrite, pending, writeState);
}

export function canStartDependencyDrag(
  _task: Task,
  availability: RowAvailability,
): boolean {
  return rowWritable(availability);
}

export function canDropDependency(
  sourceId: Task["id"] | undefined,
  targetTask: Task,
  snapshot: Pick<ProfileSnapshot, "tasks" | "dependencies">,
  targetAvailability: RowAvailability,
): DependencyDropCheck {
  if (!sourceId || !snapshot.tasks.has(sourceId)) {
    return {
      ok: false,
      reason: "no_source",
      message: "Source Task is no longer in this Profile.",
    };
  }
  if (sourceId === targetTask.id) {
    return {
      ok: false,
      reason: "self",
      message: "A Task cannot depend on itself.",
    };
  }
  if (!rowWritable(targetAvailability)) {
    return {
      ok: false,
      reason: "unavailable",
      message: "Target Task is currently read-only or busy.",
    };
  }
  const edges = snapshot.dependencies?.values();
  if (edges) {
    for (const edge of edges) {
      if (edge.dependent_id === targetTask.id && edge.blocker_id === sourceId) {
        return {
          ok: false,
          reason: "already_linked",
          message: "This Dependency already exists.",
        };
      }
      if (edge.dependent_id === sourceId && edge.blocker_id === targetTask.id) {
        return {
          ok: false,
          reason: "reverse_cycle",
          message: "Cannot add Dependency: target already blocks source.",
        };
      }
    }
  }
  return { ok: true };
}

/**
 * Candidate 15 ADR-0017: dragged source blocks drop target, sending the
 * drawn View Version of the drop target (never a later background Version).
 */
export function dependencyDropCall(
  sourceId: Task["id"],
  drawnTarget: Task,
): TaskCall {
  return addDependency(drawnTarget.id, sourceId, drawnTarget.version);
}

export function hasForeignDragTypes(
  dataTransfer: Pick<DataTransfer, "types"> | null | undefined,
): boolean {
  if (!dataTransfer?.types || dataTransfer.types.length === 0) return false;
  return !Array.from(dataTransfer.types).includes(DEPENDENCY_DRAG_MIME);
}
