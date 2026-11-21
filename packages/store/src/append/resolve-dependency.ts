import {
  type DependencyEdge,
  type DependencyRefusal,
  type DependencyWarning,
  type Instant,
  type ProfileId,
  type Task,
  TaskGraph,
} from "@todo/domain";
import { readDependencies } from "../projection/dependencies.ts";
import { readProfileTasks } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { type DependencyCommand, dependencyIntent } from "./command.ts";
import type { DependencyEvent } from "./facts.ts";
import { advanceTask } from "./task-version.ts";

type ReportFields = Pick<
  DependencyEvent,
  "dependent_id" | "blocker_id" | "from_version" | "to_version"
> & { readonly generated_at: Instant };

export type ChangedDependencyReport = ReportFields & {
  readonly outcome: "added" | "removed";
  readonly warnings: readonly DependencyWarning[];
};

export type UnchangedDependency = ReportFields & {
  readonly kind: "Unchanged";
  readonly outcome: "unchanged";
  readonly seq: null;
  readonly warnings: readonly [];
};

export type DependencyResolution =
  | {
      readonly kind: "accepted";
      readonly before: Task;
      readonly task: Task;
      readonly event: DependencyEvent;
      readonly dependency: {
        readonly edge: DependencyEdge;
        readonly report: ChangedDependencyReport;
      };
    }
  | UnchangedDependency
  | {
      readonly kind: "refused";
      readonly reason: DependencyRefusal["code"];
      readonly witness: DependencyRefusal & { readonly generated_at: Instant };
    }
  | {
      readonly kind: "refused";
      readonly reason: "conflict" | "validation";
    };

export function resolveDependency(
  reader: ReadLease,
  profile: ProfileId,
  occurredAt: Instant,
  command: DependencyCommand,
): DependencyResolution {
  const graph = TaskGraph.from({
    profile_id: profile,
    tasks: readProfileTasks(reader, profile),
    edges: readDependencies(reader, profile),
  });
  const intent = dependencyIntent(command);
  const { dependent_id, blocker_id } = intent;
  const decision = graph.checkDependencyChange(intent);
  const refuse = (error: DependencyRefusal) => ({
    kind: "refused" as const,
    reason: error.code,
    witness: { ...error, generated_at: occurredAt },
  });
  if (
    decision.kind === "refused" &&
    decision.error.code === "dependency_profile_mismatch"
  )
    return refuse(decision.error);

  const before = graph.task(dependent_id);
  if (!before)
    throw new Error("Dependency resolved without a visible dependent");
  const report = {
    generated_at: occurredAt,
    dependent_id,
    blocker_id,
    from_version: before.version,
  };
  if (decision.kind === "unchanged")
    return {
      kind: "Unchanged",
      ...report,
      to_version: before.version,
      outcome: decision.kind,
      seq: null,
      warnings: decision.warnings,
    };

  if (command.expectedVersion === Number.MAX_SAFE_INTEGER)
    return { kind: "refused", reason: "validation" };
  if (before.version !== command.expectedVersion)
    return { kind: "refused", reason: "conflict" };
  if (decision.kind === "refused") return refuse(decision.error);

  const task = advanceTask(before, occurredAt);
  const to_version = task.version;
  return {
    kind: "accepted",
    before,
    task,
    event: {
      kind: decision.kind === "added" ? "DependencyAdded" : "DependencyRemoved",
      entity_version: 1,
      occurred_at: occurredAt,
      dependent_id,
      blocker_id,
      from_version: before.version,
      to_version,
    },
    dependency: {
      edge: decision.edge,
      report: {
        ...report,
        to_version,
        outcome: decision.kind,
        warnings: decision.warnings,
      },
    },
  };
}
