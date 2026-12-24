import { expect, it } from "@effect/vitest";
import type { Task } from "./commands.ts";
import {
  type Choice,
  type DependencyDirection,
  dependencyChoices,
  dependencyWrite,
  drawnVersions,
  listOrder,
} from "./dependency-choices.ts";
import { route } from "./task-call-route.ts";
import { fixtureTask } from "./task-fixture.ts";

// The Dependency dialog's rows and writes (P1 8ee817a3). Candidate 16 lists the Tasks already linked, checked, and then the
// ones the search finds, and a choice writes at the dependent's Version as the dialog drew it.
const id = (name: string) => name as Task["id"];
const task = (name: string, version: number, overrides: Partial<Task> = {}) =>
  fixtureTask({
    id: id(name),
    title: name,
    version: version as never,
    ...overrides,
  });
const root = task("root", 3);
const alpha = task("alpha", 4);
const beta = task("beta", 6);
const gamma = task("gamma", 8);
const delta = task("delta", 9);
const edge = (dependent: string, blocker: string) =>
  [
    `${dependent}>${blocker}`,
    {
      profile_id: "profile-1" as never,
      dependent_id: id(dependent),
      blocker_id: id(blocker),
    },
  ] as const;
const snapshot = (
  edges: ReturnType<typeof edge>[],
  tasks = [root, alpha, beta, gamma, delta],
) => ({
  tasks: new Map(tasks.map((each) => [each.id, each])),
  dependencies: new Map(edges),
});
const names = (choices: readonly Choice[]) =>
  choices.map(({ task: each, checked }) => `${each.id}${checked ? "+" : "-"}`);

it("lists what the root depends on, checked and by id, then the candidates", () => {
  // root depends on beta and alpha; gamma depends on root (the other direction).
  const state = snapshot([
    edge("root", "beta"),
    edge("root", "alpha"),
    edge("gamma", "root"),
  ]);
  expect(
    names(dependencyChoices(state, id("root"), "dependsOn", [delta, gamma])),
  ).toEqual(["alpha+", "beta+", "delta-", "gamma-"]);
});

it("lists what waits on the root, in the other direction", () => {
  const state = snapshot([edge("root", "beta"), edge("gamma", "root")]);
  expect(
    names(dependencyChoices(state, id("root"), "blocks", [alpha, beta])),
  ).toEqual(["gamma+", "alpha-", "beta-"]);
});

it("never offers the root, and never offers a Task that is already linked", () => {
  const state = snapshot([edge("root", "alpha")]);
  expect(
    names(
      dependencyChoices(state, id("root"), "dependsOn", [root, alpha, beta]),
    ),
  ).toEqual(["alpha+", "beta-"]);
});

it("gives no row to a linked Task the snapshot does not hold", () => {
  const state = snapshot(
    [edge("root", "alpha"), edge("root", "ghost")],
    [root, alpha],
  );
  expect(names(dependencyChoices(state, id("root"), "dependsOn", []))).toEqual([
    "alpha+",
  ]);
});

it("remembers the Version of the root and of every row it drew", () => {
  const choices = dependencyChoices(
    snapshot([edge("root", "alpha")]),
    id("root"),
    "dependsOn",
    [beta],
  );
  expect([...drawnVersions(root, choices)]).toEqual([
    ["root", 3],
    ["alpha", 4],
    ["beta", 6],
  ]);
});

const drawn = drawnVersions(root, [
  { task: alpha, checked: true },
  { task: beta, checked: false },
]);
const sent = (
  direction: DependencyDirection,
  candidate: string,
  checked: boolean,
) => {
  const call = dependencyWrite(
    drawn,
    direction,
    id("root"),
    id(candidate),
    checked,
  );
  return call ? route(call) : undefined;
};
const body = (
  dependent: string,
  blocker: string,
  version: number,
  name = "depend",
) => [
  [
    name,
    {
      params: { profile: "profile-1", task: dependent },
      payload: { blocker_id: blocker, from_version: version },
    },
  ],
];

it("writes at the root's Version when the root depends on the choice", () => {
  expect(sent("dependsOn", "beta", true)).toEqual(body("root", "beta", 3));
  expect(sent("dependsOn", "alpha", false)).toEqual(
    body("root", "alpha", 3, "undepend"),
  );
});

it("writes at the chosen Task's Version when the choice depends on the root", () => {
  expect(sent("blocks", "beta", true)).toEqual(body("beta", "root", 6));
  expect(sent("blocks", "alpha", false)).toEqual(
    body("alpha", "root", 4, "undepend"),
  );
});

it("writes nothing for a dependent it did not draw, never at a Version it guessed", () => {
  expect(sent("blocks", "gamma", true)).toBeUndefined();
  expect(
    dependencyWrite(new Map(), "dependsOn", id("root"), id("beta"), true),
  ).toBeUndefined();
});

// The rule (STANDING-ORDERS section 3, P1 6886134b "Write Intents carry the Version the person saw"): the dialog draws rows at
// the Versions they have, and a press writes at those, so a Task that moved on after the draw is written at the Version the
// person saw and the server refuses it. The Versions are a value of the draw, never read again from the Task.
it("writes at the Version drawn, not at the Version the Task has since moved to", () => {
  const request = (
    map: ReturnType<typeof drawnVersions>,
    direction: DependencyDirection,
  ) => {
    const call = dependencyWrite(map, direction, id("root"), id("beta"), true);
    return call ? route(call) : undefined;
  };
  const drawnThen = drawnVersions(root, [{ task: beta, checked: false }]);
  // Another client moves beta on to Version 7 and the root to 5; the dialog has not drawn them.
  const moved = { ...beta, version: 7 as never };
  const movedRoot = { ...root, version: 5 as never };
  expect([moved.version, movedRoot.version]).toEqual([7, 5]);
  expect(request(drawnThen, "blocks")).toEqual(body("beta", "root", 6));
  expect(request(drawnThen, "dependsOn")).toEqual(body("root", "beta", 3));
  // A new draw carries the new Versions.
  const drawnNow = drawnVersions(movedRoot, [{ task: moved, checked: false }]);
  expect(request(drawnNow, "blocks")).toEqual(body("beta", "root", 7));
  expect(request(drawnNow, "dependsOn")).toEqual(body("root", "beta", 5));
});

it("lists the candidates of an empty search open first, by Priority, and the closed ones last", () => {
  const tasks = [
    task("closed-p1", 1, { priority: "P1", status: "done" }),
    task("dropped-p1", 1, { priority: "P1", status: "cancelled" }),
    task("open-p3", 1, { priority: "P3" }),
    task("closed-p0", 1, { priority: "P2", status: "done" }),
    task("open-p1-b", 1, { priority: "P1" }),
    task("later-p2", 1, { priority: "P2", status: "snoozed" }),
    task("open-p1-a", 1, { priority: "P1" }),
  ];
  expect(listOrder(tasks).map(({ id: each }) => each)).toEqual([
    "open-p1-a",
    "open-p1-b",
    "later-p2",
    "open-p3",
    "closed-p1",
    "dropped-p1",
    "closed-p0",
  ]);
});
