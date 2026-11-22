import type { ProfileSnapshot } from "@todo/client-core";
import {
  addDependency,
  removeDependency,
  type Task,
  type TaskCall,
} from "./commands.ts";

// What the Dependency dialog lists and what a choice writes (candidate 16's picker, dependency-state.ts `choices` and `toggle`).
// Direction names the root Task's side: "dependsOn" lists what the root depends on (its blockers), "blocks" lists what waits
// on it (its dependents). A row is checked when the edge exists; checking writes `depend`, unchecking `undepend`.
export type DependencyDirection = "dependsOn" | "blocks";
export type Choice = { readonly task: Task; readonly checked: boolean };
type Edges = Pick<ProfileSnapshot, "tasks" | "dependencies">;

const byId = (a: Task, b: Task) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The linked Tasks first, checked, then the candidates that match the search, unchecked: never the root, never a Task that is
 * already linked. A linked Task the snapshot does not hold has no row (it has no Version to write at, and nothing to show).
 */
export function dependencyChoices(
  snapshot: Edges,
  root: Task["id"],
  direction: DependencyDirection,
  candidates: readonly Task[],
): readonly Choice[] {
  const linkedIds = new Set<Task["id"]>();
  for (const edge of snapshot.dependencies.values()) {
    if (direction === "dependsOn" && edge.dependent_id === root)
      linkedIds.add(edge.blocker_id);
    if (direction === "blocks" && edge.blocker_id === root)
      linkedIds.add(edge.dependent_id);
  }
  const linked = [...linkedIds].flatMap((id) => {
    const task = snapshot.tasks.get(id);
    return task ? [task] : [];
  });
  return [
    ...linked.toSorted(byId).map((task) => ({ task, checked: true })),
    ...candidates
      .filter((task) => task.id !== root && !linkedIds.has(task.id))
      .map((task) => ({ task, checked: false })),
  ];
}

/** The Version of every Task the dialog drew: the root, and each row. */
export type Drawn = ReadonlyMap<Task["id"], Task["version"]>;

export function drawnVersions(
  root: Pick<Task, "id" | "version">,
  choices: readonly Choice[],
): Drawn {
  return new Map([
    [root.id, root.version],
    ...choices.map(({ task }) => [task.id, task.version] as const),
  ]);
}

/**
 * The write a choice makes, at the Version the dialog drew for the dependent: the root in "dependsOn", the chosen Task in
 * "blocks". `undefined` when the dependent was not drawn: a write never falls back to the live Version.
 */
export function dependencyWrite(
  drawn: Drawn,
  direction: DependencyDirection,
  root: Task["id"],
  candidate: Task["id"],
  checked: boolean,
): TaskCall | undefined {
  const dependent = direction === "dependsOn" ? root : candidate;
  const blocker = direction === "dependsOn" ? candidate : root;
  const version = drawn.get(dependent);
  if (version === undefined) return undefined;
  return (checked ? addDependency : removeDependency)(
    dependent,
    blocker,
    version,
  );
}

/**
 * The Versions of the rows the dialog last drew. The dialog calls `draw` when it commits what the person sees (after its own
 * settled write, after Reload, after a snapshot change that redraws a row), and a press reads `write`, so a Task that moved on
 * after the last draw is written at the Version the person saw and refused, not accepted over the change they did not.
 */
export function dependencyDrawing() {
  let drawn: Drawn = new Map();
  return {
    draw(root: Pick<Task, "id" | "version">, choices: readonly Choice[]) {
      drawn = drawnVersions(root, choices);
    },
    write: (
      direction: DependencyDirection,
      root: Task["id"],
      candidate: Task["id"],
      checked: boolean,
    ) => dependencyWrite(drawn, direction, root, candidate, checked),
    version: (id: Task["id"]) => drawn.get(id),
  };
}
