import type { Bootstrap, GraphRow, Patch } from "@todo/contract";
import type { DependencyEdge, Task, TaskId } from "@todo/domain";
import type { PendingIntent } from "./intents.ts";

export type ProfileSnapshot = Omit<
  Bootstrap,
  "kind" | "tasks" | "dependencies" | "graph"
> & {
  readonly tasks: ReadonlyMap<TaskId, Task>;
  readonly dependencies: ReadonlyMap<string, DependencyEdge>;
  readonly graph: ReadonlyMap<TaskId, GraphRow>;
};

type KeyOf<Key, Row> = (row: Row) => Key;
const taskId = (row: Task) => row.id;
const graphTaskId = (row: GraphRow) => row.task_id;

export const dependencyKey = ({
  dependent_id,
  blocker_id,
}: Pick<DependencyEdge, "dependent_id" | "blocker_id">) =>
  JSON.stringify([dependent_id, blocker_id]);

function index<Key, Row>(rows: readonly Row[], key: KeyOf<Key, Row>) {
  return new Map(rows.map((row) => [key(row), row]));
}

function update<Key, Row>(
  table: ReadonlyMap<Key, Row>,
  upserted: readonly Row[],
  removed: readonly Key[],
  key: KeyOf<Key, Row>,
): ReadonlyMap<Key, Row> {
  if (upserted.length === 0 && removed.length === 0) return table;
  const next = new Map(table);
  for (const id of removed) next.delete(id);
  for (const row of upserted) next.set(key(row), row);
  return next;
}

export function fromBootstrap({
  profile_id,
  cursor,
  view_clock,
  through,
  tasks,
  dependencies,
  graph,
  catalog,
}: Bootstrap): ProfileSnapshot {
  return {
    profile_id,
    cursor,
    view_clock,
    through,
    tasks: index(tasks, taskId),
    dependencies: index(dependencies, dependencyKey),
    graph: index(graph, graphTaskId),
    catalog,
  };
}

export function applyPatch(
  snapshot: ProfileSnapshot,
  patch: Patch,
): ProfileSnapshot | null {
  if (patch.predecessor !== snapshot.cursor) return null;

  const tasks = update(
    snapshot.tasks,
    patch.tasks.upserted,
    patch.tasks.removed,
    taskId,
  );
  const dependencies = update(
    snapshot.dependencies,
    patch.dependencies.added,
    patch.dependencies.removed.map(dependencyKey),
    dependencyKey,
  );
  const graph = update(
    snapshot.graph,
    patch.graph.upserted,
    patch.graph.removed,
    graphTaskId,
  );
  const changesView =
    tasks !== snapshot.tasks ||
    dependencies !== snapshot.dependencies ||
    graph !== snapshot.graph ||
    patch.catalog !== undefined;
  return {
    ...snapshot,
    cursor: patch.cursor,
    through: patch.through,
    view_clock: changesView ? patch.view_clock : snapshot.view_clock,
    tasks,
    dependencies,
    graph,
    catalog: patch.catalog ?? snapshot.catalog,
  };
}

export function createProfileStore() {
  let state: {
    readonly snapshot: ProfileSnapshot | null;
    readonly pending: readonly PendingIntent[];
  } = { snapshot: null, pending: [] };
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => state.snapshot,
    getPendingIntents: () => state.pending,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish(
      snapshot: ProfileSnapshot | null,
      pending: readonly PendingIntent[],
    ) {
      if (
        snapshot === state.snapshot &&
        (pending === state.pending ||
          (pending.length === 0 && state.pending.length === 0))
      )
        return;
      const next = { snapshot, pending };
      state = next;
      for (const listener of [...listeners]) {
        if (state !== next) break;
        if (!listeners.has(listener)) continue;
        try {
          listener();
        } catch {
          // A subscriber cannot interrupt publication or recovery.
        }
      }
    },
  };
}
