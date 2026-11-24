import type { ProfileSnapshot } from "@todo/client-core";
import { dependencyGraph } from "@todo/client-core";
import type { Task } from "../tasks/commands.ts";
import { fixtureTask } from "../tasks/task-fixture.ts";

export const id = (name: string) => name as Task["id"];

export const task = (name: string, fields: Partial<Task> = {}) =>
  fixtureTask({ id: id(name), title: name, energy: 2, ...fields });

/** Builds a test `ProfileSnapshot` from tasks and `[dependent, blocker]` edge pairs. */
export function cut(
  tasks: readonly Task[],
  waits: readonly (readonly [string, string])[],
) {
  return {
    profile_id: "profile-1",
    view_clock: {
      now: "2026-11-21T12:00:00Z",
      day: "2026-11-21",
      time_zone: "UTC",
    },
    tasks: new Map(tasks.map((entry) => [entry.id, entry])),
    dependencies: new Map(
      waits.map(([dependent, blocker]) => [
        `${dependent}>${blocker}`,
        {
          profile_id: "profile-1",
          dependent_id: id(dependent),
          blocker_id: id(blocker),
        },
      ]),
    ),
    graph: new Map(),
  } as unknown as ProfileSnapshot;
}

/** Derives a non-null `DependencyGraph` for a fixture root Task. */
export function graphOf(
  tasks: readonly Task[],
  waits: readonly (readonly [string, string])[],
  root: string,
) {
  const graph = dependencyGraph(cut(tasks, waits), id(root));
  if (!graph) throw new Error(`No graph for ${root}`);
  return graph;
}

export const diamond = {
  tasks: [
    task("base", { energy: 1 }),
    task("left", { energy: 3 }),
    task("right", { energy: 2 }),
    task("top", { energy: 4 }),
    task("tail", { energy: null }),
    task("side"),
  ],
  waits: [
    ["left", "base"],
    ["right", "base"],
    ["top", "left"],
    ["top", "right"],
    ["tail", "top"],
  ] as const,
};
