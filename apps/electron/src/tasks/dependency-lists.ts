import type { ProfileSnapshot } from "@todo/client-core";
import type { Task } from "./commands.ts";

// What the Dependencies tab and the Compact drill say about one Task, read from the live snapshot (candidate 16 asks the
// server for a graph report on every open). The edges are the Profile's, the Tasks are the ones the Profile holds, and
// `snapshot.graph` says which Task is blocked or ready, so the lists change with the same patch that changes the rows.
type Snapshot = Pick<ProfileSnapshot, "tasks" | "dependencies" | "graph"> & {
  readonly catalog: {
    readonly projects: readonly {
      readonly id: string;
      readonly name: string;
    }[];
  };
};

// Candidate 16's three lines: blocked while a blocker is open, ready while an open Task has none, free otherwise
// (a closed Task, which no longer waits on anything).
export type DependencyState = "blocked" | "ready" | "free";

// A neighbour row's state, as candidate 16 draws it: an open Task is blocked or open, any other keeps its Status.
export type RelationState =
  | "blocked"
  | "open"
  | Exclude<Task["status"], "open">;

export type RelationRow = {
  readonly id: Task["id"];
  // Not in the snapshot (for example outside what this Profile shows): the row says the id and cannot open.
  readonly task: Task | undefined;
  readonly title: string;
  readonly state: RelationState | undefined;
  readonly project: string | undefined;
};

export type DependencyLists = {
  readonly state: DependencyState;
  readonly dependsOn: readonly RelationRow[];
  readonly blocks: readonly RelationRow[];
};

// The order of the lists: the server's own for a Task's incident edges (`readIncidentDependencies`, ORDER BY dependent_id,
// blocker_id), which for one list is the neighbour's id ascending, byte by byte as SQLite compares. Candidate 16 shows the
// graph report's edges as they come; the synced view's edges are not in a stable order (a fresh bootstrap reads them
// without ORDER BY, and a patch appends), so the order is applied here, once, for Wide and Compact alike.
const byId = (a: RelationRow, b: RelationRow) =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export function dependencyLists(
  snapshot: Snapshot,
  id: Task["id"],
): DependencyLists {
  const projects = new Map(
    snapshot.catalog.projects.map(({ id, name }) => [id, name]),
  );
  const row = (other: Task["id"]): RelationRow => {
    const task = snapshot.tasks.get(other);
    if (!task)
      return {
        id: other,
        task: undefined,
        title: other,
        state: undefined,
        project: undefined,
      };
    return {
      id: other,
      task,
      title: task.title,
      state:
        task.status === "open"
          ? snapshot.graph.get(other)?.blocked
            ? "blocked"
            : "open"
          : task.status,
      project:
        task.project_id === null ? undefined : projects.get(task.project_id),
    };
  };
  const dependsOn: RelationRow[] = [];
  const blocks: RelationRow[] = [];
  for (const edge of snapshot.dependencies.values()) {
    if (edge.dependent_id === id) dependsOn.push(row(edge.blocker_id));
    if (edge.blocker_id === id) blocks.push(row(edge.dependent_id));
  }
  const graph = snapshot.graph.get(id);
  return {
    state: graph?.blocked ? "blocked" : graph?.ready ? "ready" : "free",
    dependsOn: dependsOn.toSorted(byId),
    blocks: blocks.toSorted(byId),
  };
}

export const stateLine: Record<DependencyState, string> = {
  blocked: "Blocked. Finish what it depends on first.",
  ready: "Ready. Nothing it depends on is open.",
  free: "Free. It depends on nothing.",
};

export const relationCount = ({ dependsOn, blocks }: DependencyLists) =>
  dependsOn.length + blocks.length;
