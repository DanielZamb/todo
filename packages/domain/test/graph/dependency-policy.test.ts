import { expect, it } from "@effect/vitest";
import { checkTaskStatusChange } from "@todo/domain";
import { at, edge, graph, id, intent, other, task } from "./fixtures.ts";

it("requires exact visible Task ids before deciding an absent removal is unchanged", () => {
  const current = graph(
    [
      task("A"),
      task("B-1"),
      task("B-2"),
      task("foreign", { profile_id: other }),
      task("deleted", { deleted_at: at }),
    ],
    [edge("A", "deleted"), edge("A", "foreign"), edge("A", "missing")],
  );

  expect(current.edges()).toEqual([]);
  expect(current.tasks().map((task) => task.id)).toEqual(["A", "B-1", "B-2"]);
  for (const blockedId of ["B", "foreign", "deleted", "missing"]) {
    for (const action of ["add", "remove"] as const) {
      const expected = {
        kind: "refused",
        error: {
          code: "dependency_profile_mismatch",
          message:
            "Choose two visible Tasks in the same Profile. Move drops Dependencies; copy creates none.",
          details: {
            profile_id: "dag",
            dependent_id: "A",
            blocker_id: blockedId,
          },
          exit_code: 2,
          exit_meaning: "validation or usage",
        },
      };
      expect(
        current.checkDependencyChange(intent("A", blockedId, action)),
      ).toEqual(expected);
      expect(current.changeDependency(intent("A", blockedId, action))).toEqual(
        expected,
      );
    }
  }
  expect(
    current.checkDependencyChange(intent("missing", "B-1", "remove")),
  ).toMatchObject({
    kind: "refused",
    error: { code: "dependency_profile_mismatch" },
  });
  expect(current.checkDependencyChange(intent("A", "B-1"))).toEqual({
    kind: "added",
    edge: { profile_id: "dag", dependent_id: "A", blocker_id: "B-1" },
    warnings: [],
  });
});

it("leaves an existing addition and a missing removal unchanged", () => {
  const current = graph([task("A"), task("B")], [edge("B", "A")]);
  for (const request of [intent("B", "A"), intent("A", "B", "remove")]) {
    expect(current.checkDependencyChange(request)).toEqual({
      kind: "unchanged",
      warnings: [],
    });
    const result = current.changeDependency(request);
    expect(result).toEqual({ kind: "unchanged", warnings: [], graph: current });
    if (result.kind === "unchanged") expect(result.graph).toBe(current);
  }
});

it("refuses a self-cycle with the same Task twice", () => {
  const current = graph([task("A", { status: "done" })]);
  expect(current.checkDependencyChange(intent("A", "A"))).toEqual({
    kind: "refused",
    error: {
      code: "dependency_cycle",
      message: "Remove a Dependency in this loop, then try again.",
      details: { dependent_id: "A", blocker_id: "A", path: ["A", "A"] },
      exit_code: 2,
      exit_meaning: "validation or usage",
    },
  });
});

it("reports the shortest cycle by c15 breadth-first tie order and rotation across closed Tasks", () => {
  const tasks = [
    task("Z"),
    task("T", { status: "snoozed" }),
    task("D"),
    task("C", { status: "cancelled" }),
    task("B"),
    task("A"),
  ];
  for (const edges of [
    [
      edge("Z", "D"),
      edge("D", "T"),
      edge("Z", "C"),
      edge("C", "T"),
      edge("Z", "B"),
      edge("B", "A"),
      edge("A", "T"),
    ],
    [
      edge("A", "T"),
      edge("B", "A"),
      edge("Z", "B"),
      edge("C", "T"),
      edge("Z", "C"),
      edge("D", "T"),
      edge("Z", "D"),
    ],
  ]) {
    const current = graph(tasks, edges);
    const expected = {
      kind: "refused",
      error: {
        code: "dependency_cycle",
        message: "Remove a Dependency in this loop, then try again.",
        details: {
          dependent_id: "T",
          blocker_id: "Z",
          path: ["C", "Z", "T", "C"],
        },
        exit_code: 2,
        exit_meaning: "validation or usage",
      },
    };
    expect(current.checkDependencyChange(intent("T", "Z"))).toEqual(expected);
    expect(current.changeDependency(intent("T", "Z"))).toEqual(expected);
    expect(current.blockers(id("T"))).toEqual([]);
  }
});

it("reports a long cycle with no traversal depth limit", () => {
  const names = Array.from({ length: 105 }, (_, i) =>
    String(i).padStart(3, "0"),
  );
  const current = graph(
    names.map((name) => task(name)),
    names
      .slice(1)
      .map((name, index) => edge(name, String(index).padStart(3, "0"))),
  );
  const result = current.checkDependencyChange(intent("000", "104"));
  expect(result).toMatchObject({
    kind: "refused",
    error: { code: "dependency_cycle" },
  });
  if (result.kind !== "refused" || result.error.code !== "dependency_cycle")
    throw new Error("Expected a cycle witness");
  expect(result.error.details.path).toHaveLength(106);
  expect(result.error.details.path.slice(0, 3)).toEqual(["000", "001", "002"]);
  expect(result.error.details.path.slice(-2)).toEqual(["104", "000"]);
});

it("keeps a redundant direct Dependency and reports its shortest implying path", () => {
  const current = graph(
    ["A", "B", "C"].map((name) => task(name)),
    [edge("B", "A"), edge("C", "B")],
  );
  const expected = {
    kind: "added",
    edge: { profile_id: "dag", dependent_id: "C", blocker_id: "A" },
    warnings: [
      {
        code: "redundant_dependency",
        message:
          "This Dependency is already implied by this path. The direct Dependency is kept.",
        dependent_id: "C",
        blocker_id: "A",
        path: ["A", "B", "C"],
      },
    ],
  };
  expect(current.checkDependencyChange(intent("C", "A"))).toEqual(expected);
  const result = current.changeDependency(intent("C", "A"));
  expect(result).toMatchObject(expected);
  if (result.kind !== "added")
    throw new Error("Expected the redundant edge to be added");
  expect(result.graph.blockers(id("C"))).toEqual(["A", "B"]);
  expect(current.blockers(id("C"))).toEqual(["B"]);
});

it("allows 8 without advice, warns at 9 and 13, and refuses 14 with exit 2", () => {
  const blockerNames = Array.from({ length: 14 }, (_, i) => `blocker-${i + 1}`);
  let current = graph(
    [task("D"), ...blockerNames.map((name) => task(name))],
    blockerNames.slice(0, 7).map((name) => edge("D", name)),
  );
  for (const name of blockerNames.slice(7, 13)) {
    const result = current.changeDependency(intent("D", name));
    if (result.kind !== "added") throw new Error(`Expected to add ${name}`);
    current = result.graph;
    if (name === "blocker-8") {
      expect(result.warnings).toEqual([]);
      expect(current.blockers(id("D"))).toHaveLength(8);
    }
    if (name === "blocker-9") {
      expect(result.warnings).toEqual([
        {
          code: "many_dependencies",
          dependent_id: "D",
          count: 9,
          message:
            "This Task depends on 9 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.",
        },
      ]);
      expect(current.blockers(id("D"))).toHaveLength(9);
    }
    if (name === "blocker-13") {
      expect(result.warnings).toEqual([
        {
          code: "many_dependencies",
          dependent_id: "D",
          count: 13,
          message:
            "This Task depends on 13 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.",
        },
      ]);
      expect(current.blockers(id("D"))).toHaveLength(13);
    }
  }
  expect(current.checkDependencyChange(intent("D", "blocker-13"))).toEqual({
    kind: "unchanged",
    warnings: [],
  });
  const refusal = {
    kind: "refused",
    error: {
      code: "too_many_dependencies",
      message:
        "This Task depends on 14 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.",
      details: { dependent_id: "D", count: 14, limit: 13 },
      exit_code: 2,
      exit_meaning: "validation or usage",
    },
  };
  expect(current.checkDependencyChange(intent("D", "blocker-14"))).toEqual(
    refusal,
  );
  expect(current.changeDependency(intent("D", "blocker-14"))).toEqual(refusal);
  expect(current.blockers(id("D"))).toHaveLength(13);
});

it("rejects unresolved direct blockers of done Tasks and accepts closed ones", () => {
  const waiting = task("W", { status: "snoozed" });
  const open = task("A");
  const complete = task("D", { status: "done" });
  const current = graph([
    waiting,
    open,
    complete,
    task("C", { status: "cancelled" }),
  ]);
  for (const blocker of [waiting, open]) {
    expect(current.checkDependencyChange(intent("D", blocker.id))).toEqual({
      kind: "refused",
      error: {
        code: "blocked",
        message:
          "Finish or cancel these Dependencies first. Choose a resolved Dependency for a done Task.",
        details: { task_id: "D", blockers: [blocker] },
        exit_code: 2,
        exit_meaning: "validation or usage",
      },
    });
  }
  expect(current.checkDependencyChange(intent("D", "C"))).toEqual({
    kind: "added",
    edge: { profile_id: "dag", dependent_id: "D", blocker_id: "C" },
    warnings: [],
  });
  expect(current.checkDependencyChange(intent("C", "W"))).toEqual({
    kind: "added",
    edge: { profile_id: "dag", dependent_id: "C", blocker_id: "W" },
    warnings: [],
  });
});

it("refuses completion with the original direct blocker witness and permits closure once they are closed", () => {
  const a = task("A", { status: "snoozed" });
  const b = task("B");
  const c = task("C", { status: "cancelled" });
  const current = graph(
    [task("D"), a, b, c],
    [edge("D", "C"), edge("D", "B"), edge("D", "A")],
  );
  const completed = task("D", { status: "done" });
  expect(checkTaskStatusChange(current, completed)).toEqual({
    code: "blocked",
    message:
      "Finish or cancel these Dependencies first. Choose a resolved Dependency for a done Task.",
    details: { task_id: "D", blockers: [a, b] },
    exit_code: 2,
    exit_meaning: "validation or usage",
  });
  expect(
    checkTaskStatusChange(current, task("D", { status: "cancelled" })),
  ).toBeNull();
  expect(
    checkTaskStatusChange(
      current
        .withTask(task("A", { status: "done" }))
        .withTask(task("B", { status: "cancelled" })),
      completed,
    ),
  ).toBeNull();
});

it("refuses reopening a direct blocker of a done Task with the ordered follow-up witness", () => {
  const a = task("A", { status: "done" });
  const b = task("B", { status: "done" });
  const current = graph(
    [
      b,
      a,
      task("C", { status: "cancelled" }),
      task("T", { status: "cancelled" }),
    ],
    [edge("A", "T"), edge("B", "T"), edge("C", "T")],
  );
  expect(checkTaskStatusChange(current, task("T", { status: "open" }))).toEqual(
    {
      code: "blocks_done_task",
      message:
        'Create a follow-up with todo add "<title>" --depends-on A instead.',
      details: {
        task_id: "T",
        done_dependents: [a, b],
        follow_up_depends_on: "A",
      },
      exit_code: 2,
      exit_meaning: "validation or usage",
    },
  );
  expect(
    checkTaskStatusChange(current, task("T", { status: "done" })),
  ).toBeNull();
  expect(
    checkTaskStatusChange(
      current.withoutTask(a.id).withoutTask(b.id),
      task("T", { status: "snoozed" }),
    ),
  ).toBeNull();
});
