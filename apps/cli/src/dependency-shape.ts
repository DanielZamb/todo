import { AddedDependency, BatchEdgeReport, GraphReport } from "@todo/contract";
import { Schema } from "effect";
import { detailKeys } from "./error-shape.ts";
import { freezeShape } from "./freeze-shape.ts";
import { DependencyWarning15, OperationPosition15 } from "./output-shapes.ts";
import { removeKeys } from "./remove-shape.ts";

// What `todo depend` and `todo undepend` print as JSON (P2 90cc3111): candidate 15's `EdgeReport`
// (`dependency-contract.ts:32-43`), in its field order and with its `removed` outcome, `DependencyWarning` union,
// and optional `dry_run`.
const addedFields = AddedDependency.members[0].fields;

export const EdgeReport15 = Schema.Struct({
  operation_position: Schema.optionalKey(OperationPosition15),
  generated_at: addedFields.generated_at,
  outcome: Schema.Literals(["added", "removed", "unchanged"]),
  dependent_id: addedFields.dependent_id,
  blocker_id: addedFields.blocker_id,
  from_version: addedFields.from_version,
  to_version: addedFields.to_version,
  seq: Schema.NullOr(addedFields.seq),
  warnings: Schema.Array(DependencyWarning15),
  dry_run: Schema.optionalKey(Schema.Boolean),
});

const remainingEnergyKeys = ["energy", "unweighted"] as const;
const graphNodeKeys = [
  "mermaid_id",
  "task",
  "in_degree",
  "out_degree",
  "ready",
  "blocked",
  "depth",
  "remaining_energy",
] as const;
const graphCommonKeys = [
  "generated_at",
  "profile_id",
  "task_id",
  "ancestors",
  "descendants",
  "lightest_next",
  "nodes",
  "edges",
  "sources",
  "sinks",
  "topological_order",
  "mermaid",
  "shape",
] as const;
const graphTreeKeys = [...graphCommonKeys, "orientation"] as const;
const graphKeys = [
  ...removeKeys,
  remainingEnergyKeys,
  graphNodeKeys,
  graphTreeKeys,
  graphCommonKeys,
];

export const graphShape = <S extends Schema.Constraint>(base: S): S =>
  freezeShape(base, graphKeys);

/** What `todo graph` prints as JSON: candidate 15's `GraphReport`, keeping `Task.version` per `cli.task-version`. */
export const GraphReport15 = graphShape(GraphReport);

const connected = GraphReport15.members[0].fields;
const node = connected.nodes.value.fields;
const energy = node.remaining_energy;

/** What `todo graph` prints as JSON for a whole Profile, `--depth` and `--critical`. */
export const ProfileGraphResponse = Schema.Struct({
  generated_at: connected.generated_at,
  profile_id: connected.profile_id,
  task_id: Schema.NullOr(connected.task_id),
  depth: Schema.NullOr(Schema.Int),
  critical_only: Schema.Boolean,
  critical_path: Schema.Struct({
    chain: Schema.Array(connected.task_id),
    ...energy.fields,
  }),
  nodes: Schema.Array(
    Schema.Struct({
      task: node.task,
      level: Schema.Int,
      critical: Schema.Boolean,
      in_degree: node.in_degree,
      out_degree: node.out_degree,
      ready: node.ready,
      blocked: node.blocked,
      remaining_energy: energy,
    }),
  ),
  edges: connected.edges,
  unlinked_tasks: Schema.Int,
  mermaid: connected.mermaid,
});

const batchEdgeReportKeys = [
  "operation_position",
  "generated_at",
  "dry_run",
  "results",
] as const;
const batchEdgeReportPreviewKeys = [
  "generated_at",
  "dry_run",
  "results",
] as const;
const batchSuccessRowKeys = ["index", "result"] as const;
const batchErrorRowKeys = ["index", "error", "exit_code"] as const;
const batchItemKeys = [
  "generated_at",
  "outcome",
  "dependent_id",
  "blocker_id",
  "from_version",
  "to_version",
  "seq",
  "warnings",
] as const;
const batchPreviewItemKeys = [...batchItemKeys, "dry_run"] as const;
const dependencyWarningManyKeys = [
  "code",
  "message",
  "dependent_id",
  "count",
] as const;
const dependencyWarningRedundantKeys = [
  "code",
  "message",
  "dependent_id",
  "blocker_id",
  "path",
] as const;
const dependencyErrorKeys = [
  "generated_at",
  "message",
  "exit_code",
  "exit_meaning",
  "code",
  "details",
] as const;
const edgeFailureConflictKeys = [
  "exit_code",
  "exit_meaning",
  "generated_at",
  "code",
  "message",
  "details",
] as const;
const edgeFailurePlainKeys = [
  "exit_code",
  "exit_meaning",
  "generated_at",
  "code",
  "message",
] as const;
const conflictCurrentVersionKeys = ["current_version"] as const;

const batchEdgeKeys = [
  ...detailKeys,
  batchEdgeReportKeys,
  batchEdgeReportPreviewKeys,
  batchSuccessRowKeys,
  batchErrorRowKeys,
  batchPreviewItemKeys,
  batchItemKeys,
  dependencyWarningManyKeys,
  dependencyWarningRedundantKeys,
  dependencyErrorKeys,
  edgeFailureConflictKeys,
  edgeFailurePlainKeys,
  conflictCurrentVersionKeys,
];

export const batchEdgeShape = <S extends Schema.Constraint>(base: S): S =>
  freezeShape(base, batchEdgeKeys);

/** What `todo batch-depend` prints as JSON: candidate 15's `BatchEdgeReport` key tables and orders. */
export const BatchEdgeReport15 = batchEdgeShape(BatchEdgeReport);

const versionFlag =
  "--expected-version <N> (positive integer from the current Task)";

export const dependencyGuides = {
  depend: {
    purpose: "Make a Task depend on a visible Task in the same Profile.",
    synopsis: "todo depend <task-id> --on <blocker-id> --expected-version N",
    flags: ["--on <blocker-id>", versionFlag],
    output:
      "JSON returns generated_at, outcome, dependent_id, blocker_id, from_version, to_version, seq, warnings and operation_position when History commits.",
    examples: [
      "todo depend TASK --on BLOCKER --expected-version 1 --format json",
    ],
  },
  undepend: {
    purpose: "Remove a direct Dependency.",
    synopsis:
      "todo undepend <task-id> --from <blocker-id> --expected-version N",
    flags: ["--from <blocker-id>", versionFlag],
    output:
      "JSON returns generated_at, outcome, dependent_id, blocker_id, from_version, to_version, seq, warnings and operation_position when History commits.",
    examples: [
      "todo undepend TASK --from BLOCKER --expected-version 2 --format json",
    ],
  },
  graph: {
    purpose:
      "Read a Profile's Dependencies and Critical path, or the selected Task connected group, status and remaining energy.",
    synopsis:
      "todo graph [<task-id>] [--depth N] [--critical] --format json|md|mermaid",
    flags: [
      "--depth N (positive; with a <task-id>, only that Task and the Dependencies up to N steps before it: 1 is its direct ones)",
      "--critical (only the Critical path: the chain of Dependencies with the most remaining Energy, in the Profile or in what <task-id> needs)",
      "--format json|md|mermaid",
    ],
    output:
      "Without a <task-id>, or with --depth or --critical, JSON returns generated_at, profile_id, task_id and depth (or null), critical_only, critical_path (chain, energy, unweighted), nodes in Dependency order with level and critical, edges, unlinked_tasks and mermaid. The whole Profile leaves out Tasks without Dependencies and counts them in unlinked_tasks. Degrees, readiness and remaining energy are always the whole Profile's. With only a <task-id>: one typed graph report includes deterministic Mermaid. ancestors and descendants describe only the requested Task, in whole-Profile topological order. lightest_next contains Ready members of its remaining set, including a Ready root, by own energy ascending, unknown energy last, then topological position. Query another Task to obtain its sets. Nodes carry identity, Task, degrees, readiness, depth and remaining energy. Shapes are single, chain, tree with orientation, and dag. Energy sums distinct unresolved ancestors and the root, pruning done/cancelled branches; missing weights are counted separately. No minutes.",
    examples: [
      "todo graph --format json",
      "todo graph --critical",
      "todo graph TASK --depth 1",
      "todo graph TASK --format json",
      "todo graph TASK --format mermaid",
    ],
  },
  "batch-depend": {
    purpose:
      "Preview or apply ordered Dependency changes, one transaction per item.",
    synopsis: "todo batch-depend --file <path|-> [--dry-run]",
    flags: ["--file <path|->", "--dry-run"],
    output:
      "JSON returns generated_at, dry_run, results and operation_position when History commits. Each item supplies action depend or undepend, dependent_id, blocker_id and from_version.",
    examples: [
      "todo schema batch-depend-input",
      "todo batch-depend --file edges.json --dry-run --format json",
    ],
  },
} as const;
