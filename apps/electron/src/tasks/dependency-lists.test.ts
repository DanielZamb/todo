import { expect, it } from "@effect/vitest";
import type { Task } from "./commands.ts";
import {
  type DependencyLists,
  dependencyLists,
  relationCount,
  stateLine,
} from "./dependency-lists.ts";
import { fixtureTask } from "./task-fixture.ts";

// The fixture mirrors candidate 16's: "Prepare launch notes" blocks "Write the release checklist" and "Publish the launch
// post"; the post also depends on the checklist; "Ship the 2.3 hotfix" is done and blocks nothing open.
const id = (name: string) => `${name}` as Task["id"];
const notes = fixtureTask({ id: id("notes"), title: "Prepare launch notes" });
const checklist = fixtureTask({
  id: id("checklist"),
  title: "Write the release checklist",
  project_id: "launch" as never,
});
const post = fixtureTask({
  id: id("post"),
  title: "Publish the launch post",
  project_id: "launch" as never,
});
const hotfix = fixtureTask({
  id: id("hotfix"),
  title: "Ship the 2.3 hotfix",
  status: "done",
});
const edge = (dependent: string, blocker: string) =>
  [
    `${dependent}>${blocker}`,
    {
      profile_id: "profile-1" as never,
      dependent_id: id(dependent),
      blocker_id: id(blocker),
    },
  ] as const;
const graphRow = (task: string, blocked: boolean, ready: boolean) =>
  [
    id(task),
    {
      task_id: id(task),
      blocked,
      ready,
      open_blocker_count: blocked ? 1 : 0,
      remaining_energy: { energy: 0, unweighted: 0 },
    },
  ] as const;

const snapshot = (
  edges: ReturnType<typeof edge>[],
  tasks: Task[] = [notes, checklist, post, hotfix],
  rows = [
    graphRow("notes", false, true),
    graphRow("checklist", true, false),
    graphRow("post", true, false),
    graphRow("hotfix", false, false),
  ],
) => ({
  tasks: new Map(tasks.map((task) => [task.id, task])),
  dependencies: new Map(edges),
  graph: new Map(rows),
  catalog: {
    projects: [
      { id: "launch" as never, name: "Launch" },
      { id: "website" as never, name: "Website" },
    ],
  },
});

const edges = [
  edge("checklist", "notes"),
  edge("post", "notes"),
  edge("post", "checklist"),
];

const view = (lists: DependencyLists) => ({
  state: lists.state,
  dependsOn: lists.dependsOn.map(({ id: other, title, state, project }) => [
    other,
    title,
    state,
    project,
  ]),
  blocks: lists.blocks.map(({ id: other, title, state, project }) => [
    other,
    title,
    state,
    project,
  ]),
});

it("says ready, with what it blocks, for a Task nothing open blocks", () => {
  expect(view(dependencyLists(snapshot(edges), id("notes")))).toEqual({
    state: "ready",
    dependsOn: [],
    blocks: [
      ["checklist", "Write the release checklist", "blocked", "Launch"],
      ["post", "Publish the launch post", "blocked", "Launch"],
    ],
  });
});

it("says blocked, with both lists, for a Task that waits and is waited on", () => {
  expect(view(dependencyLists(snapshot(edges), id("checklist")))).toEqual({
    state: "blocked",
    dependsOn: [["notes", "Prepare launch notes", "open", undefined]],
    blocks: [["post", "Publish the launch post", "blocked", "Launch"]],
  });
  expect(view(dependencyLists(snapshot(edges), id("post")))).toEqual({
    state: "blocked",
    dependsOn: [
      ["checklist", "Write the release checklist", "blocked", "Launch"],
      ["notes", "Prepare launch notes", "open", undefined],
    ],
    blocks: [],
  });
});

it("says free for a Task that is neither ready nor blocked, and draws a done neighbour by its Status", () => {
  expect(view(dependencyLists(snapshot(edges), id("hotfix")))).toEqual({
    state: "free",
    dependsOn: [],
    blocks: [],
  });
  const done = snapshot([...edges, edge("post", "hotfix")]);
  expect(view(dependencyLists(done, id("post"))).dependsOn).toEqual([
    ["checklist", "Write the release checklist", "blocked", "Launch"],
    ["hotfix", "Ship the 2.3 hotfix", "done", undefined],
    ["notes", "Prepare launch notes", "open", undefined],
  ]);
});

it("orders each list by the neighbour's id, as the server orders a Task's incident edges, whatever order the edges arrive in", () => {
  const twin = fixtureTask({ id: id("a-twin"), title: "Zebra Task" });
  const tasks = [notes, checklist, post, hotfix, twin];
  const rows = [
    graphRow("notes", false, true),
    graphRow("a-twin", true, false),
  ];
  const arrivals = [
    [
      edge("post", "notes"),
      edge("a-twin", "notes"),
      edge("checklist", "notes"),
    ],
    [
      edge("checklist", "notes"),
      edge("post", "notes"),
      edge("a-twin", "notes"),
    ],
  ];
  for (const edges of arrivals)
    expect(
      dependencyLists(snapshot(edges, tasks, rows), id("notes")).blocks.map(
        ({ id: other }) => other,
      ),
    ).toEqual(["a-twin", "checklist", "post"]);
});

it("keeps an edge to a Task the snapshot does not hold, drawn by its id and not openable", () => {
  const lists = dependencyLists(
    snapshot([edge("notes", "elsewhere")], [notes], []),
    id("notes"),
  );
  expect(lists.dependsOn).toEqual([
    {
      id: "elsewhere",
      task: undefined,
      title: "elsewhere",
      state: undefined,
      project: undefined,
    },
  ]);
  expect(lists.state).toBe("free");
});

it("follows the snapshot: a removed edge empties the list and an unblocked Task becomes ready", () => {
  expect(relationCount(dependencyLists(snapshot(edges), id("checklist")))).toBe(
    2,
  );
  const patched = snapshot(
    [edge("post", "notes")],
    [notes, checklist, post, hotfix],
    [
      graphRow("notes", false, true),
      graphRow("checklist", false, true),
      graphRow("post", true, false),
    ],
  );
  const lists = dependencyLists(patched, id("checklist"));
  expect(view(lists)).toEqual({ state: "ready", dependsOn: [], blocks: [] });
  expect(relationCount(lists)).toBe(0);
});

it("says candidate 16's three lines", () => {
  expect(stateLine).toEqual({
    blocked: "Blocked. Finish what it depends on first.",
    ready: "Ready. Nothing it depends on is open.",
    free: "Free. It depends on nothing.",
  });
});

it("lets blocked win over ready, as candidate 16 does", () => {
  const both = snapshot(
    edges,
    [notes, checklist, post, hotfix],
    [graphRow("notes", true, true)],
  );
  expect(dependencyLists(both, id("notes")).state).toBe("blocked");
});
