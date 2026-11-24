import { matchesHttpOperation } from "./oracle-operation.ts";
import { expectsValue } from "./oracle-volatility-shared.ts";
import type { ScenarioStep } from "./scenario.ts";

export const dependencyRoutes = {
  depend: ["POST", ["profiles", null, "tasks", null, "dependencies"]],
  undepend: [
    "POST",
    ["profiles", null, "tasks", null, "dependencies", "remove"],
  ],
  graph: ["GET", ["profiles", null, "tasks", null, "graph"]],
  batch: ["POST", ["profiles", null, "dependencies", "batch"]],
} as const;

export const responseClock = "/body/generated_at";
export const reportItem = (index: number, member: "result" | "error") =>
  `/body/results/${index}/${member}/generated_at`;
export const batch0 = reportItem(0, "result");
export const batch1 = reportItem(1, "result");
export const batch2 = reportItem(2, "error");
export const batch4 = reportItem(4, "error");
export const batch5 = reportItem(5, "result");
export const positionSeq = "/body/operation_position/seq";
export const resultSeq = "/body/seq";

export type DependencyFields = {
  operation: keyof typeof dependencyRoutes;
  status: number;
  branch: readonly [string, boolean | string];
  normalized?: readonly string[];
  captured?: readonly string[];
  sameClock?: string;
  seqOffsets?: Readonly<Record<string, number>>;
  itemClocks?: Readonly<Record<string, readonly [string, string]>>;
};

export const mixedItems = {
  [batch0]: ["/body/results/0/result/outcome", "added"],
  [batch1]: ["/body/results/1/result/outcome", "unchanged"],
  [batch2]: ["/body/results/2/error/code", "dependency_cycle"],
  [reportItem(3, "error")]: ["/body/results/3/error/code", "occ_conflict"],
  [batch4]: ["/body/results/4/error/code", "dependency_profile_mismatch"],
  [batch5]: ["/body/results/5/result/outcome", "added"],
} as const;
export const absentItem = reportItem(0, "error");
export const absentItems = {
  [absentItem]: ["/body/results/0/error/code", "runtime"],
} as const;
export const mixedSeq = {
  "/body/results/0/result/seq": 3,
  "/body/results/5/result/seq": 7,
};
export const singleSeq = (offset: number) => ({
  [positionSeq]: offset,
  [resultSeq]: offset,
});

export function graphRead(shape: string): DependencyFields {
  return {
    operation: "graph",
    status: 200,
    branch: ["/body/shape", shape],
    normalized: [responseClock],
  };
}
export function edgeWrite(
  operation: "depend" | "undepend",
  outcome: string,
): DependencyFields {
  return { operation, status: 200, branch: ["/body/outcome", outcome] };
}
export function refusedEdge(
  operation: "depend" | "undepend",
  code: string,
): DependencyFields {
  return {
    operation,
    status: 422,
    branch: ["/body/code", code],
    normalized: [responseClock],
  };
}
export function batchReport(preview: boolean): DependencyFields {
  return {
    operation: "batch",
    status: 200,
    branch: ["/body/dry_run", preview],
  };
}

// A receipt clock reused by a later Task or an error in its own reply is a
// capture. Independent per-item commands can share a millisecond by chance.
export const dependencySteps: Readonly<Record<string, DependencyFields>> = {
  "single-graph": graphRead("single"),
  added: {
    ...edgeWrite("depend", "added"),
    captured: [responseClock, positionSeq],
  },
  "stale-noop": {
    ...edgeWrite("depend", "unchanged"),
    normalized: [responseClock],
  },
  "chain-graph": graphRead("chain"),
  "cycle-current": refusedEdge("depend", "dependency_cycle"),
  preview: {
    ...batchReport(true),
    captured: [responseClock],
    normalized: [batch0, batch1, batch2, batch4, batch5],
    sameClock: reportItem(3, "error"),
    itemClocks: mixedItems,
    seqOffsets: mixedSeq,
  },
  "after-preview": graphRead("chain"),
  "mixed-batch": {
    ...batchReport(false),
    captured: [responseClock, batch0, batch5],
    normalized: [batch1, batch2, batch4],
    sameClock: reportItem(3, "error"),
    itemClocks: mixedItems,
    seqOffsets: { ...mixedSeq, [positionSeq]: 7 },
  },
  "dag-graph": graphRead("dag"),
  "remove-redundant": {
    ...edgeWrite("undepend", "removed"),
    normalized: [responseClock],
    seqOffsets: singleSeq(8),
  },
  "add-redundant": {
    ...edgeWrite("depend", "added"),
    captured: [responseClock],
    seqOffsets: singleSeq(9),
  },
  removed: {
    ...edgeWrite("undepend", "removed"),
    captured: [responseClock],
    seqOffsets: singleSeq(10),
  },
  "tree-graph": graphRead("tree"),
  "remove-noop": {
    ...edgeWrite("undepend", "unchanged"),
    normalized: [responseClock],
  },
  "all-unchanged-batch": {
    ...batchReport(false),
    normalized: [responseClock, batch0],
    itemClocks: { [batch0]: ["/body/results/0/result/outcome", "unchanged"] },
  },
  "missing-blocker-add": refusedEdge("depend", "dependency_profile_mismatch"),
  "missing-blocker-remove": refusedEdge(
    "undepend",
    "dependency_profile_mismatch",
  ),
  "unknown-profile-batch": {
    ...batchReport(false),
    captured: [responseClock],
    sameClock: absentItem,
    itemClocks: absentItems,
  },
  "unknown-profile-preview": {
    ...batchReport(true),
    captured: [responseClock],
    sameClock: absentItem,
    itemClocks: absentItems,
  },
};

export function dependencyFields(
  scenarioId: string | undefined,
  step: ScenarioStep,
  path: string,
) {
  if (
    scenarioId !== "http-m55-dependencies" ||
    !Object.hasOwn(dependencySteps, step.id)
  )
    return undefined;
  const spec = dependencySteps[step.id];
  if (!spec) return undefined;
  const [method, segments] = dependencyRoutes[spec.operation];
  const item = spec.itemClocks?.[path];
  if (
    !matchesHttpOperation(step, method, segments) ||
    !expectsValue(step, "/status", spec.status) ||
    !expectsValue(step, ...spec.branch) ||
    (item && !expectsValue(step, ...item))
  )
    return undefined;
  return spec;
}

export const dependencyClockReason = {
  graph:
    "The graph reader takes a fresh UTC clock for each report after reading its component. No earlier output exposes that read time.",
  depend:
    "The Dependency command takes its own UTC clock for this response. No event or later Task in this Scenario reuses the instant.",
  undepend:
    "The Dependency removal takes its own UTC clock for this response. No event or later Task in this Scenario reuses the instant.",
  batch:
    "The batch receipt samples its own UTC clock. No other observation in this Scenario exposes this receipt time.",
};
