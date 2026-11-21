import { expect, it } from "@effect/vitest";
import { graphReport } from "@todo/domain";
import { at, edge, graph, id, other, task } from "./fixtures.ts";

it("reports a weak component in Dependency order with independently collated edges and Mermaid ids", () => {
  const root = id("Root");
  const input = graph(
    [
      task("Z", { priority: "P4", energy: 2, title: 'Z "two"' }),
      task("a", { priority: "P1", energy: 1 }),
      task("Root", { energy: 3, title: "Root\nbrief" }),
      task("Isolated"),
      task("Deleted", { deleted_at: at }),
      task("Foreign", { profile_id: other }),
    ],
    [edge("Root", "Z"), edge("Root", "a")],
  );
  const result = graphReport(input, root, at);
  expect(result).toMatchObject({
    generated_at: at,
    task_id: "Root",
    ancestors: ["a", "Z"],
    descendants: [],
    lightest_next: ["a", "Z"],
    shape: "tree",
    orientation: "converging",
    topological_order: ["a", "Z", "Root"],
    sources: ["a", "Z"],
    sinks: ["Root"],
    edges: [
      { profile_id: "dag", dependent_id: "Root", blocker_id: "a" },
      { profile_id: "dag", dependent_id: "Root", blocker_id: "Z" },
    ],
    mermaid:
      'flowchart TD\n  n0["Task a"]\n  n1["Root brief"]\n  n2["Z #34;two#34;"]\n  n0 --> n1\n  n2 --> n1\n',
  });
  expect(result?.nodes.map(({ task, ...node }) => [task.id, node])).toEqual([
    [
      "a",
      {
        mermaid_id: "n0",
        in_degree: 0,
        out_degree: 1,
        ready: true,
        blocked: false,
        depth: 0,
        remaining_energy: { energy: 1, unweighted: 0 },
      },
    ],
    [
      "Z",
      {
        mermaid_id: "n2",
        in_degree: 0,
        out_degree: 1,
        ready: true,
        blocked: false,
        depth: 0,
        remaining_energy: { energy: 2, unweighted: 0 },
      },
    ],
    [
      "Root",
      {
        mermaid_id: "n1",
        in_degree: 2,
        out_degree: 0,
        ready: false,
        blocked: true,
        depth: 1,
        remaining_energy: { energy: 6, unweighted: 0 },
      },
    ],
  ]);
  expect(graphReport(input, id("Isolated"), at)).toMatchObject({
    shape: "single",
  });
  expect(graphReport(input, id("Isolated"), at)).not.toHaveProperty(
    "orientation",
  );
  expect(graphReport(input, id("Deleted"), at)).toBeNull();
  expect(graphReport(input, id("Foreign"), at)).toBeNull();
});
