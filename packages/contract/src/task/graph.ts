import { DependencyEdge, Instant, ProfileId, Task, TaskId } from "@todo/domain";
import { Schema } from "effect";

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const GraphNode = Schema.Struct({
  mermaid_id: Schema.String.check(Schema.isPattern(/^n[0-9]+$/u)),
  task: Task,
  in_degree: count,
  out_degree: count,
  ready: Schema.Boolean,
  blocked: Schema.Boolean,
  depth: count,
  remaining_energy: Schema.Struct({ energy: count, unweighted: count }),
});

const fields = {
  generated_at: Instant,
  profile_id: ProfileId,
  task_id: TaskId,
  ancestors: Schema.Array(TaskId),
  descendants: Schema.Array(TaskId),
  lightest_next: Schema.Array(TaskId),
  nodes: Schema.Array(GraphNode).check(Schema.isMinLength(1)),
  edges: Schema.Array(DependencyEdge),
  sources: Schema.Array(TaskId),
  sinks: Schema.Array(TaskId),
  topological_order: Schema.Array(TaskId),
  mermaid: Schema.NonEmptyString,
};

export const GraphReport = Schema.Union([
  Schema.Struct({
    ...fields,
    shape: Schema.Literal("tree"),
    orientation: Schema.Literals(["converging", "diverging", "mixed"]),
  }),
  Schema.Struct({
    ...fields,
    shape: Schema.Literals(["single", "chain", "dag"]),
  }),
]);
export type GraphReport = typeof GraphReport.Type;
