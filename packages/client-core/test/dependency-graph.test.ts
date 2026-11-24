import { expect, it } from "@effect/vitest";
import { Task } from "@todo/contract";
import type { TaskId } from "@todo/domain";
import { Schema } from "effect";
import {
  dependencyGraph,
  dependencyKey,
  longestChain,
  profileSnapshotFromBootstrap,
  searchGraphTasks,
} from "../src/index.ts";
import { edge, full, now, task } from "./sync-fixture.ts";

const id = (value: string) => value as TaskId;
const finished = (name: string, status: "done" | "cancelled", energy = 2) =>
  Schema.decodeUnknownSync(Task)({
    ...task(name, undefined, { energy }),
    status,
    completed_at: now,
  });

const cut = profileSnapshotFromBootstrap(
  full({
    tasks: [
      task("a", undefined, { energy: 1 }),
      task("b", undefined, { energy: 5 }),
      task("c", undefined, { energy: 3 }),
      task("d", undefined, { energy: null }),
      task("e"),
      task("f"),
      task("g", undefined, { energy: null }),
      finished("x", "done"),
      task("y", undefined, { energy: 4 }),
    ],
    dependencies: [
      edge("c", "a"),
      edge("c", "b"),
      edge("d", "c"),
      edge("f", "e"),
      edge("y", "x"),
    ],
  }),
);
const graphOf = (root: string) => {
  const graph = dependencyGraph(cut, id(root));
  if (!graph) throw new Error(`No graph for ${root}`);
  return graph;
};
const ids = (report: { nodes: readonly { task: { id: string } }[] }) =>
  report.nodes.map((node) => node.task.id);

it("holds only the Tasks connected to the root, in either direction, with the edges between them", () => {
  for (const root of ["a", "b", "c", "d"]) {
    const { report } = graphOf(root);
    expect(ids(report).slice().sort()).toEqual(["a", "b", "c", "d"]);
    expect(
      report.edges.map(({ dependent_id, blocker_id }) => [
        dependent_id,
        blocker_id,
      ]),
    ).toEqual([
      ["c", "a"],
      ["c", "b"],
      ["d", "c"],
    ]);
    expect(report.task_id).toBe(root);
  }
  expect(ids(graphOf("f").report).slice().sort()).toEqual(["e", "f"]);
  expect(ids(graphOf("g").report)).toEqual(["g"]);
  expect(ids(graphOf("y").report).slice().sort()).toEqual(["x", "y"]);
});

it("gives the root's facts: ancestors, descendants, sources, sinks, shape and what can start now", () => {
  const { report } = graphOf("c");
  expect({
    ancestors: report.ancestors,
    descendants: report.descendants,
    sources: report.sources,
    sinks: report.sinks,
    shape: report.shape,
    lightest_next: report.lightest_next,
    profile_id: report.profile_id,
    generated_at: report.generated_at,
  }).toEqual({
    ancestors: ["a", "b"],
    descendants: ["d"],
    sources: ["a", "b"],
    sinks: ["d"],
    shape: "tree",
    lightest_next: ["a", "b"],
    profile_id: "work",
    generated_at: now,
  });
  expect(graphOf("g").report.shape).toBe("single");
  expect(graphOf("f").report.shape).toBe("chain");
});

it("draws each node's ready, blocked and remaining Energy exactly as the server's graph rows say", () => {
  for (const root of ["c", "g", "y", "f"])
    for (const node of graphOf(root).report.nodes)
      expect(
        {
          ready: node.ready,
          blocked: node.blocked,
          remaining_energy: node.remaining_energy,
        },
        `${root}: ${node.task.id}`,
      ).toEqual({
        ready: cut.graph.get(node.task.id)?.ready,
        blocked: cut.graph.get(node.task.id)?.blocked,
        remaining_energy: cut.graph.get(node.task.id)?.remaining_energy,
      });
  const rows = Object.fromEntries(
    graphOf("c").report.nodes.map((node) => [
      node.task.id,
      [node.ready, node.blocked, node.remaining_energy],
    ]),
  );
  expect(rows).toEqual({
    a: [true, false, { energy: 1, unweighted: 0 }],
    b: [true, false, { energy: 5, unweighted: 0 }],
    c: [false, true, { energy: 9, unweighted: 0 }],
    d: [false, true, { energy: 9, unweighted: 1 }],
  });
  expect(cut.graph.get(id("x"))).toMatchObject({
    ready: false,
    blocked: false,
  });
  expect(cut.graph.get(id("y"))).toMatchObject({ ready: true, blocked: false });
});

it("gives no graph for a Task the cut does not hold", () => {
  expect(dependencyGraph(cut, id("nobody"))).toBeNull();
  const gone = profileSnapshotFromBootstrap(
    full({
      tasks: [task("a"), task("c")],
      dependencies: [edge("c", "a")],
    }),
  );
  expect(dependencyGraph(gone, id("b"))).toBeNull();
  expect(ids(dependencyGraph(gone, id("a"))?.report ?? { nodes: [] })).toEqual([
    "a",
    "c",
  ]);
});

it("leaves out an edge whose other end the cut does not hold, and does not connect through it", () => {
  const ghost = edge("a", "ghost");
  const bridge = edge("g", "ghost");
  const stray = {
    ...cut,
    dependencies: new Map([
      ...cut.dependencies,
      [dependencyKey(ghost), ghost],
      [dependencyKey(bridge), bridge],
    ]),
  };
  const graph = dependencyGraph(stray, id("a"));
  expect(
    ids(graph?.report ?? { nodes: [] })
      .slice()
      .sort(),
  ).toEqual(["a", "b", "c", "d"]);
  expect(graph?.report.edges).toHaveLength(3);
  expect(ids(dependencyGraph(stray, id("g"))?.report ?? { nodes: [] })).toEqual(
    ["g"],
  );
});

it("keeps the Profile's own edges only", () => {
  const foreign = {
    ...edge("g", "a"),
    profile_id: "elsewhere" as never,
  };
  const stray = {
    ...cut,
    dependencies: new Map([
      ...cut.dependencies,
      [dependencyKey(foreign), foreign],
    ]),
  };
  expect(ids(dependencyGraph(stray, id("g"))?.report ?? { nodes: [] })).toEqual(
    ["g"],
  );
});

it("follows a patch: a new Dependency, or a changed Task, shows in the next graph and nothing stale is drawn", () => {
  expect(ids(graphOf("g").report)).toEqual(["g"]);
  const added = edge("g", "a");
  const linked = {
    ...cut,
    dependencies: new Map([...cut.dependencies, [dependencyKey(added), added]]),
  };
  expect(
    ids(dependencyGraph(linked, id("g"))?.report ?? { nodes: [] })
      .slice()
      .sort(),
  ).toEqual(["a", "b", "c", "d", "g"]);
  const heavier = {
    ...cut,
    tasks: new Map(cut.tasks).set(id("a"), task("a", undefined, { energy: 4 })),
  };
  expect(
    dependencyGraph(heavier, id("c"))?.report.nodes.map((node) => [
      node.task.id,
      node.task.energy,
      node.remaining_energy.energy,
    ]),
  ).toEqual([
    ["a", 4, 4],
    ["b", 5, 5],
    ["c", 3, 12],
    ["d", null, 12],
  ]);
  expect(ids(graphOf("g").report)).toEqual(["g"]);
  expect(graphOf("c").report.nodes[0]?.task.energy).toBe(1);
});

it("gives the longest chain through the root, blockers first", () => {
  expect(graphOf("c").chain).toEqual(["b", "c", "d"]);
  expect(graphOf("a").chain).toEqual(["a", "c", "d"]);
  expect(graphOf("d").chain).toEqual(["b", "c", "d"]);
  expect(graphOf("g").chain).toEqual(["g"]);
  expect(graphOf("y").chain).toEqual(["y"]);
});

const node = (name: string, energy: number | null, status = "open") => ({
  task: task(name, undefined, { energy, status: status as never }),
});
const link = (blocker: string, dependent: string) => ({
  blocker_id: id(blocker),
  dependent_id: id(dependent),
});

it("follows the heaviest open chain through the root, blockers first", () => {
  const graph = {
    nodes: [
      node("a", 1),
      node("b", 5),
      node("c", 2),
      node("root", 3),
      node("d", null),
      node("e", 4),
    ],
    edges: [
      link("a", "root"),
      link("b", "c"),
      link("c", "root"),
      link("root", "d"),
      link("root", "e"),
    ],
  };
  expect(longestChain(graph, id("root"))).toEqual(["b", "c", "root", "e"]);
});

it("skips closed Tasks and returns only the root when nothing is open around it", () => {
  const graph = {
    nodes: [node("a", 5, "done"), node("root", 2), node("z", 3, "cancelled")],
    edges: [link("a", "root"), link("root", "z")],
  };
  expect(longestChain(graph, id("root"))).toEqual(["root"]);
  expect(longestChain(graph, id("missing"))).toEqual([]);
});

it("does not reach an open Task through a closed one", () => {
  const graph = {
    nodes: [node("a", 5), node("x", 1, "done"), node("root", 2)],
    edges: [link("a", "x"), link("x", "root")],
  };
  expect(longestChain(graph, id("root"))).toEqual(["root"]);
});

it("counts a snoozed Task as open and a Task without Energy as 1", () => {
  const graph = {
    nodes: [
      node("sleeping", 2, "snoozed"),
      node("bare", null),
      node("root", 1),
    ],
    edges: [link("sleeping", "root"), link("bare", "root")],
  };
  expect(longestChain(graph, id("root"))).toEqual(["sleeping", "root"]);
  const lighter = {
    nodes: [node("bare", null), node("light", 1), node("root", 1)],
    edges: [link("bare", "root"), link("light", "root")],
  };
  expect(longestChain(lighter, id("root"))).toEqual(["bare", "root"]);
});

it("breaks a tie by id, whatever order the edges come in", () => {
  const nodes = [node("x", 2), node("y", 2), node("root", 1)];
  expect(
    longestChain(
      { nodes, edges: [link("x", "root"), link("y", "root")] },
      id("root"),
    ),
  ).toEqual(["x", "root"]);
  expect(
    longestChain(
      { nodes, edges: [link("y", "root"), link("x", "root")] },
      id("root"),
    ),
  ).toEqual(["x", "root"]);
  const after = [node("root", 1), node("m", 3), node("n", 3)];
  expect(
    longestChain(
      { nodes: after, edges: [link("root", "n"), link("root", "m")] },
      id("root"),
    ),
  ).toEqual(["root", "m"]);
});

it("takes a heavy single Task over a longer light chain", () => {
  const graph = {
    nodes: [
      node("p", 1),
      node("q", 1),
      node("r", 1),
      node("heavy", 5),
      node("root", 1),
    ],
    edges: [
      link("p", "q"),
      link("q", "r"),
      link("r", "root"),
      link("heavy", "root"),
    ],
  };
  expect(longestChain(graph, id("root"))).toEqual(["heavy", "root"]);
  expect(
    longestChain(
      {
        ...graph,
        nodes: [...graph.nodes.slice(0, 3), node("heavy", 2), node("root", 1)],
      },
      id("root"),
    ),
  ).toEqual(["p", "q", "r", "root"]);
});

it("keeps an open blocker in the chain whatever its Energy, 1 to 5 or none", () => {
  for (const energy of [1, 2, 3, 4, 5, null])
    expect(
      longestChain(
        {
          nodes: [node("only", energy), node("root", 1)],
          edges: [link("only", "root")],
        },
        id("root"),
      ),
      `Energy ${energy}`,
    ).toEqual(["only", "root"]);
});

it("reads a root with thousands of dependents and of blockers the same as with two", () => {
  const many = 3000;
  const names = Array.from({ length: many }, (_, index) => `n${index}`);
  const nodes = [
    node("root", 1),
    ...names.map((name, index) => node(name, index === 1234 ? 5 : 2)),
  ];
  expect(
    longestChain(
      { nodes, edges: names.map((name) => link("root", name)) },
      id("root"),
    ),
  ).toEqual(["root", "n1234"]);
  expect(
    longestChain(
      { nodes, edges: names.map((name) => link(name, "root")) },
      id("root"),
    ),
  ).toEqual(["n1234", "root"]);
});

it("keeps a closed root in its own chain, with the open Tasks that wait on it", () => {
  const graph = {
    nodes: [node("root", 2, "done"), node("d", 3)],
    edges: [link("root", "d")],
  };
  expect(longestChain(graph, id("root"))).toEqual(["root", "d"]);
});

it("searches graph Tasks locally via the client-core domain matcher without HTTP", () => {
  const searchNodes = [
    {
      task: task("straße", undefined, {
        title: "Walk Straße",
        description: null,
      }),
    },
    {
      task: task("cafe", undefined, {
        title: "Visit Cafe\u0301",
        description: "Pick up fresh beans",
      }),
    },
    {
      task: task("phrase", undefined, {
        title: "Prepare launch notes",
        description: null,
      }),
    },
    {
      task: task("fuzzy", undefined, {
        title: "Implementation review",
        description: null,
      }),
    },
    {
      task: task("desc-only", undefined, {
        title: "Weekend chore",
        description: "Replace broken hinge before winter",
      }),
    },
    {
      task: task("draft-excluded", undefined, {
        title: "Launch draft",
        description: null,
      }),
    },
  ];

  // Blank or whitespace query leaves filtering inactive and emits zero highlights.
  expect(searchGraphTasks(searchNodes, "   ")).toEqual({
    kind: "matches",
    query: "   ",
    active: false,
    matchesById: new Map(),
  });

  // Unicode folding ("strasse" -> [5, 11) in "Walk Straße", "cafe" -> [6, 11) in "Visit Cafe\u0301").
  const street = searchGraphTasks(searchNodes, "strasse");
  expect(street).toEqual({
    kind: "matches",
    query: "strasse",
    active: true,
    matchesById: new Map([
      [id("straße"), [{ field: "title", start: 5, end: 11 }]],
    ]),
  });

  const cafe = searchGraphTasks(searchNodes, "cafe");
  expect(cafe).toEqual({
    kind: "matches",
    query: "cafe",
    active: true,
    matchesById: new Map([
      [id("cafe"), [{ field: "title", start: 6, end: 11 }]],
    ]),
  });

  // Fuzzy prefix/Damerau tolerance ("implemntation" -> "Implementation review").
  const fuzzy = searchGraphTasks(searchNodes, "implemntation");
  expect(fuzzy).toEqual({
    kind: "matches",
    query: "implemntation",
    active: true,
    matchesById: new Map([
      [id("fuzzy"), [{ field: "title", start: 0, end: 14 }]],
    ]),
  });

  // Phrase + exclusion ("launch" -draft excludes "Launch draft").
  const phraseExcl = searchGraphTasks(searchNodes, '"launch notes" -draft');
  expect(phraseExcl).toEqual({
    kind: "matches",
    query: '"launch notes" -draft',
    active: true,
    matchesById: new Map([
      [
        id("phrase"),
        [
          { field: "title", start: 8, end: 14 },
          { field: "title", start: 15, end: 20 },
        ],
      ],
    ]),
  });

  // Exclusion-only query stays active, accepts non-matching Tasks with empty ranges, and drops excluded Tasks.
  const exclOnly = searchGraphTasks(searchNodes, "-draft");
  expect(exclOnly.kind).toBe("matches");
  if (exclOnly.kind === "matches") {
    expect(exclOnly.active).toBe(true);
    expect([...exclOnly.matchesById.keys()]).toEqual([
      "straße",
      "cafe",
      "phrase",
      "fuzzy",
      "desc-only",
    ]);
    expect(exclOnly.matchesById.get(id("phrase"))).toEqual([]);
    expect(exclOnly.matchesById.has(id("draft-excluded"))).toBe(false);
  }

  // Description-only match records description field UTF-16 range.
  const desc = searchGraphTasks(searchNodes, "hinge");
  expect(desc).toEqual({
    kind: "matches",
    query: "hinge",
    active: true,
    matchesById: new Map([
      [id("desc-only"), [{ field: "description", start: 15, end: 20 }]],
    ]),
  });

  // SearchTooBroad surfaces structured refusal cleanly.
  const broad = searchGraphTasks(searchNodes, "implementation", {
    workLimit: 5,
  });
  expect(broad).toEqual({
    kind: "too_broad",
    query: "implementation",
    message:
      "Search is too broad. Narrow the search with a Project, Tag or Status filter, use fewer or shorter words, or quote a phrase.",
  });
});
