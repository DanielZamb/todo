import { expect, it } from "@effect/vitest";
import {
  criticalPath,
  dependencyOrder,
  dependencyState,
  lightestNext,
  reachable,
  remainingEnergy,
  type TaskGraph,
} from "@todo/domain";
import {
  at,
  diamondEdges,
  diamondTasks,
  edge,
  graph,
  id,
  intent,
  other,
  task,
} from "./fixtures.ts";

function observable(current: TaskGraph) {
  const order = dependencyOrder(current);
  return {
    order,
    edges: current.edges(),
    critical: criticalPath(current),
    tasks: order.map((key) => ({
      task: current.task(key),
      upstream: [...reachable(current, key, "upstream")],
      downstream: [...reachable(current, key, "downstream")],
      state: dependencyState(current, key),
      remaining: remainingEnergy(current, key),
      next: lightestNext(current, key),
    })),
  };
}

it("updates edge, Delete, Cancel and Reopen results like reconstructing from committed facts", () => {
  const initial = graph(diamondTasks, diamondEdges.slice(0, 3));
  const added = initial.changeDependency(intent("D", "C"));
  if (added.kind !== "added") throw new Error("Expected D to depend on C");
  const diamond = added.graph;
  expect(observable(diamond)).toEqual(
    observable(graph(diamondTasks, diamondEdges)),
  );
  expect(initial.blockers(id("D"))).toEqual(["B"]);
  expect(initial.dependents(id("C"))).toEqual([]);

  const cancelled = task("B", { energy: 2, status: "cancelled" });
  const closed = diamond.withTask(cancelled);
  expect(observable(closed)).toEqual(
    observable(
      graph(
        [
          task("A", { energy: 1 }),
          cancelled,
          task("C", { energy: 3 }),
          task("D", { energy: 4 }),
        ],
        diamondEdges,
      ),
    ),
  );
  expect(remainingEnergy(closed, id("D"))).toEqual({
    energy: 8,
    unweighted: 0,
  });
  expect(remainingEnergy(diamond, id("D"))).toEqual({
    energy: 10,
    unweighted: 0,
  });

  const reopened = closed.withTask(task("B", { energy: 2, status: "open" }));
  expect(observable(reopened)).toEqual(
    observable(graph(diamondTasks, diamondEdges)),
  );
  expect(remainingEnergy(reopened, id("D"))).toEqual({
    energy: 10,
    unweighted: 0,
  });

  const removed = reopened.changeDependency(intent("D", "C", "remove"));
  if (removed.kind !== "removed")
    throw new Error("Expected the Dependency to be removed");
  expect(removed).toMatchObject({
    kind: "removed",
    warnings: [],
    edge: { profile_id: "dag", dependent_id: "D", blocker_id: "C" },
  });
  expect(observable(removed.graph)).toEqual(
    observable(graph(diamondTasks, diamondEdges.slice(0, 3))),
  );
  expect(removed.graph.dependents(id("C"))).toEqual([]);

  const deleted = reopened.withoutTask(id("B"));
  const expected = graph(
    [
      task("A", { energy: 1 }),
      task("C", { energy: 3 }),
      task("D", { energy: 4 }),
    ],
    [edge("C", "A"), edge("D", "C")],
  );
  expect(observable(deleted)).toEqual(observable(expected));
  expect(observable(reopened.withTask(task("B", { deleted_at: at })))).toEqual(
    observable(expected),
  );
  expect(deleted.task(id("B"))).toBeUndefined();
  expect(deleted.blockers(id("B"))).toEqual([]);
  expect(deleted.dependents(id("B"))).toEqual([]);
  expect(deleted.blockers(id("D"))).toEqual(["C"]);
  expect(deleted.dependents(id("A"))).toEqual(["C"]);
  expect(deleted.withoutTask(id("B"))).toBe(deleted);

  const restored = deleted.withTask(task("B", { energy: 2 }));
  expect(observable(restored)).toEqual(
    observable(graph(diamondTasks, [edge("C", "A"), edge("D", "C")])),
  );
  expect(dependencyState(restored, id("B"))).toEqual({
    ready: true,
    blocked: false,
  });
});

it("indexes committed facts only in one Profile and refuses ambiguous or cyclic snapshots", () => {
  const a = task("A");
  const b = task("B");
  const current = graph(
    [a, b, task("C")],
    [edge("B", "A"), edge("B", "A"), { ...edge("A", "C"), profile_id: other }],
  );
  expect(current.edges()).toEqual([
    { profile_id: "dag", dependent_id: "B", blocker_id: "A" },
  ]);
  expect(current.dependents(a.id)).toEqual(["B"]);
  expect(() => current.withTask(task("A", { profile_id: other }))).toThrow(
    "Task belongs to a different Profile",
  );
  expect(() => graph([a, task("A", { energy: 1 })])).toThrow(
    "Duplicate Task id in graph",
  );
  expect(() => graph([a, b], [edge("A", "B"), edge("B", "A")])).toThrow(
    "Committed Dependencies contain a cycle",
  );
});
