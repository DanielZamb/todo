import { createHash } from "node:crypto";
import type {
  DeleteDependencyRefusal,
  DeleteReport,
  DeleteTaskCommand,
  DependencyEdge,
  Instant,
  ProfileId,
  Task,
  Version,
} from "@todo/domain";
import { readTaskNeighborhood } from "../projection/task-neighborhood.ts";
import { readVisibleTask } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { decodeDelete } from "./command.ts";
import {
  type DeleteAttempt,
  missingTaskRefusal,
  type StaleDeleteAttempt,
  taskDeleted,
} from "./facts.ts";
import type { AppendObservations } from "./observations.ts";
import type { TaskResolution } from "./resolve.ts";
import { advanceTask } from "./task-version.ts";

type AcceptedDelete = Extract<TaskResolution, { kind: "accepted" }> & {
  readonly before: Task;
  readonly deletion: {
    readonly report: DeleteReport;
    readonly neighbors: readonly { before: Task; after: Task }[];
  };
};

export type DeleteDecision =
  | AcceptedDelete
  | ReturnType<typeof missingTaskRefusal>
  | { readonly kind: "refused"; readonly reason: "validation" }
  | {
      readonly kind: "refused";
      readonly reason: "conflict";
      readonly received: StaleDeleteAttempt;
    }
  | (DeleteReport & {
      readonly kind: "Preview";
      readonly seq: null;
      readonly task: Task;
      readonly dry_run: true;
      readonly confirm_from_version: Version;
    })
  | {
      readonly kind: "refused";
      readonly reason: "has_dependencies";
      readonly received: DeleteAttempt;
      readonly witness: DeleteDependencyRefusal & {
        readonly generated_at: Instant;
      };
    };

function dependencyFingerprint(edges: readonly DependencyEdge[]) {
  const sorted = edges
    .map(({ profile_id, dependent_id, blocker_id }) => ({
      profile_id,
      dependent_id,
      blocker_id,
    }))
    .sort(
      (a, b) =>
        a.profile_id.localeCompare(b.profile_id) ||
        a.dependent_id.localeCompare(b.dependent_id) ||
        a.blocker_id.localeCompare(b.blocker_id),
    );
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}

export function resolveDelete(
  reader: ReadLease,
  profile: ProfileId,
  occurredAt: Instant,
  command: DeleteTaskCommand,
  spans: AppendObservations,
): DeleteDecision {
  const parsed = decodeDelete(command);
  if (parsed._tag === "None") return { kind: "refused", reason: "validation" };

  const {
    id,
    expectedVersion,
    dry_run,
    dependency_fingerprint,
    with_dependencies,
  } = parsed.value;
  const before = readVisibleTask(reader, profile, id);
  if (!before) return missingTaskRefusal("TaskDeleted", id, occurredAt);

  const attemptedDelete = (): DeleteAttempt => ({
    kind: "TaskDeleted",
    occurred_at: occurredAt,
    task_id: before.id,
    from_version: expectedVersion,
  });
  const review = spans.phase(
    "graph",
    () => {
      const { edges, tasks } = readTaskNeighborhood(reader, before);
      const fingerprint = dependencyFingerprint(edges);
      const changed =
        dependency_fingerprint !== undefined &&
        dependency_fingerprint !== fingerprint;
      const refused =
        changed || (edges.length > 0 && !dry_run && !with_dependencies);
      return { edges, tasks, fingerprint, changed, refused };
    },
    ({ refused }) => (refused ? "refused" : "completed"),
  );
  if (review.refused) {
    return {
      kind: "refused",
      reason: "has_dependencies",
      received: attemptedDelete(),
      witness: {
        code: "has_dependencies",
        generated_at: occurredAt,
        exit_code: 2,
        exit_meaning: "validation or usage",
        message: review.changed
          ? "The Dependency preview changed. Preview this Task again and confirm the current set before deleting it."
          : "Use --with-dependencies to delete this Task and remove these Dependencies. Review the current Dependencies and confirm again.",
        details: {
          task_id: id,
          dependencies: review.edges,
          flag: "--with-dependencies",
        },
      },
    };
  }
  if (before.version !== expectedVersion)
    return {
      kind: "refused",
      reason: "conflict",
      received: { ...attemptedDelete(), changes: {} },
    };

  const dependents = new Set(
    review.edges
      .filter((edge) => edge.blocker_id === id)
      .map((edge) => edge.dependent_id),
  );
  const byId = new Map(review.tasks.map((task) => [task.id, task]));
  const neighbors = [...dependents].sort().map((id) => {
    const neighbor = byId.get(id);
    if (!neighbor) throw new Error("Dependency endpoint missing");
    return { before: neighbor, after: advanceTask(neighbor, occurredAt) };
  });
  const report = {
    removed_dependencies: review.edges,
    affected_versions: neighbors.map(({ before, after }) => ({
      id: before.id,
      from_version: before.version,
      to_version: after.version,
      updated_at: occurredAt,
    })),
    dependency_fingerprint: review.fingerprint,
  };
  const task = { ...advanceTask(before, occurredAt), deleted_at: occurredAt };
  if (dry_run) {
    return {
      kind: "Preview",
      seq: null,
      task,
      dry_run: true,
      confirm_from_version: expectedVersion,
      ...report,
    };
  }
  return {
    kind: "accepted",
    before,
    task,
    event: taskDeleted(before, task, report),
    deletion: { report, neighbors },
  };
}
