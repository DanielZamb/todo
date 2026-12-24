import { profileGraphReport } from "@todo/domain";
import { expect, it } from "vitest";
import { at, edge, graph, id, task } from "./fixtures.ts";

// build needs code and design; code needs design; ship needs build; done-1 is closed; heavy stands alone.
const plan = graph(
  [
    task("design", { energy: 3 }),
    task("code", { energy: 5 }),
    task("build", { energy: 1 }),
    task("ship"),
    task("docs", { energy: 2 }),
    task("done-1", { energy: 5, status: "done", completed_at: at }),
    task("alone", { energy: 4 }),
  ],
  [
    edge("code", "design"),
    edge("build", "code"),
    edge("build", "design"),
    edge("ship", "build"),
    edge("docs", "done-1"),
  ],
);
const read = (query?: Parameters<typeof profileGraphReport>[2]) => {
  const report = profileGraphReport(plan, at, query);
  if (!report) throw new Error("Expected a report");
  return report;
};
const names = (query?: Parameters<typeof profileGraphReport>[2]) =>
  read(query).nodes.map((node) => node.task.id);

it("shows every Task that has a Dependency, in Dependency order, with its level and the Critical path", () => {
  const report = read();
  expect([...names()].sort()).toEqual([
    "build",
    "code",
    "design",
    "docs",
    "done-1",
    "ship",
  ]);
  expect(report.unlinked_tasks).toBe(1);
  expect(
    Object.fromEntries(report.nodes.map((node) => [node.task.id, node.level])),
  ).toEqual({ design: 0, code: 1, build: 2, ship: 3, "done-1": 0, docs: 1 });
  expect(report.critical_path).toEqual({
    chain: ["design", "code", "build"],
    energy: 9,
    unweighted: 0,
  });
  expect(
    report.nodes.filter((node) => node.critical).map((node) => node.task.id),
  ).toEqual(["design", "code", "build"]);
  expect(report.edges).toHaveLength(5);
  expect(report.mermaid).toContain("flowchart TD");
});

it("reads one Task's direct prerequisites at depth 1, and says the readiness of the whole Profile", () => {
  const report = read({ task: id("build"), depth: 1 });
  expect(report.nodes.map((node) => [node.task.id, node.level])).toEqual([
    ["design", 0],
    ["code", 1],
    ["build", 2],
  ]);
  expect([...names({ task: id("ship"), depth: 1 })]).toEqual(["build", "ship"]);
  const [build] = read({ task: id("ship"), depth: 1 }).nodes;
  expect(build).toMatchObject({ blocked: true, ready: false, in_degree: 2 });
  expect(names({ task: id("ship"), depth: 2 })).toHaveLength(4);
  expect(names({ task: id("ship") })).toHaveLength(4);
  expect(names({ task: id("alone"), depth: 1 })).toEqual(["alone"]);
});

it("keeps only the Critical path, of the Profile or of one Task", () => {
  expect(names({ critical: true })).toEqual(["design", "code", "build"]);
  expect(read({ critical: true }).edges).toHaveLength(3);
  expect(names({ critical: true, task: id("code") })).toEqual([
    "design",
    "code",
  ]);
  expect(names({ critical: true, task: id("docs") })).toEqual(["docs"]);
});

it("names a Critical path of one Task without Dependencies, and none when nothing is open", () => {
  const single = graph([task("only", { energy: 2 }), task("light")]);
  const report = profileGraphReport(single, at);
  expect(report?.nodes).toEqual([]);
  expect(report?.critical_path.chain).toEqual(["only"]);
  expect(
    profileGraphReport(single, at, { critical: true })?.nodes,
  ).toHaveLength(1);
  expect(profileGraphReport(graph([]), at)?.critical_path).toEqual({
    chain: [],
    energy: 0,
    unweighted: 0,
  });
  expect(profileGraphReport(single, at, { task: id("gone") })).toBeNull();
});
