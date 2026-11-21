import {
  DependencyEdge,
  Instant,
  ProfileId,
  Task,
  TaskGraph,
  TaskId,
} from "@todo/domain";
import { Schema } from "effect";

export const profile = Schema.decodeUnknownSync(ProfileId)("dag");
export const other = Schema.decodeUnknownSync(ProfileId)("other");
export const at = Schema.decodeUnknownSync(Instant)("2026-11-09T06:00:00Z");
export const id = Schema.decodeUnknownSync(TaskId);
const decodeTask = Schema.decodeUnknownSync(Task);
const decodeEdge = Schema.decodeUnknownSync(DependencyEdge);

export const task = (name: string, fields: Partial<Task> = {}) =>
  decodeTask({
    title: `Task ${name}`,
    id: name,
    profile_id: profile,
    version: 1,
    description: null,
    status: "open",
    project_id: null,
    priority: "P2",
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "dag-proof",
    tags: [],
    occurrence: null,
    created_at: at,
    updated_at: at,
    completed_at: null,
    deleted_at: null,
    ...fields,
  });

export const edge = (dependent: string, blocker: string) =>
  decodeEdge({
    profile_id: profile,
    dependent_id: dependent,
    blocker_id: blocker,
  });

export const intent = (
  dependent: string,
  blocker: string,
  action: "add" | "remove" = "add",
) => ({ dependent_id: id(dependent), blocker_id: id(blocker), action });

export const graph = (
  tasks: readonly Task[],
  edges: readonly DependencyEdge[] = [],
) => TaskGraph.from({ profile_id: profile, tasks, edges });

export const diamondTasks = [
  task("A", { energy: 1 }),
  task("B", { energy: 2 }),
  task("C", { energy: 3 }),
  task("D", { energy: 4 }),
];
export const diamondEdges = [
  edge("B", "A"),
  edge("C", "A"),
  edge("D", "B"),
  edge("D", "C"),
];
