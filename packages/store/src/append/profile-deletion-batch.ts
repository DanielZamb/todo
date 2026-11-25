import type {
  DeleteReport,
  DependencyEdge,
  Instant,
  ProfileId,
  Task,
  TaskId,
  TaskVersionChange,
  Version,
} from "@todo/domain";
import type { Actor } from "../authority/actor.ts";
import { readDependencies } from "../projection/dependencies.ts";
import type { WriteLease } from "../sqlite/transactions.ts";
import { taskDeleted } from "./facts.ts";
import type { appendObservations } from "./observations.ts";
import { advanceTask } from "./task-version.ts";

const OP_LOG_BATCH_SIZE = 100;
const TASK_UPDATE_BATCH_SIZE = 250;
const EDGE_DELETE_BATCH_SIZE = 130;

export interface PlannedOpLog {
  readonly profile: ProfileId;
  readonly entityVersion: 1 | 2;
  readonly eventJson: string;
  readonly fromVersion: Version;
  readonly toVersion: Version;
}

export interface PlannedTaskUpdate {
  readonly id: TaskId;
  readonly expectedVersion: Version;
  readonly payload: string;
}

export interface ProfileTaskDeletionPlan {
  readonly opLogs: readonly PlannedOpLog[];
  readonly taskUpdates: readonly PlannedTaskUpdate[];
  readonly removedEdges: readonly DependencyEdge[];
  readonly danglingEdgeCount: number;
}

function compareCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Multi-row CAS update for `tasks`. Unary `+` on `+tasks.profile_id = ?` keeps
 * SQLite from using `profile_id` indexes so it plans `SCAN <N>-ROW VALUES CLAUSE`
 * followed by `SEARCH tasks USING INDEX sqlite_autoindex_tasks_1 (id=?)`.
 */
export function batchTaskUpdateSql(count: number): string {
  const placeholders = Array.from({ length: count }, () => "(?, ?, ?)").join(
    ", ",
  );
  return `UPDATE tasks
SET payload = v.payload, profile_id = tasks.profile_id
FROM (SELECT column1 AS id, column2 AS expected_version, column3 AS payload FROM (VALUES ${placeholders})) AS v
WHERE tasks.id = v.id
  AND +tasks.profile_id = ?
  AND tasks.version = v.expected_version`;
}

function batchOpLogInsertSql(count: number): string {
  const rows = Array.from(
    { length: count },
    () => "(?, ?, ?, ?, ?, ?, ?, ?, 'committed', NULL)",
  ).join(", ");
  return `INSERT INTO op_log(actor, actor_kind, actor_label, profile, entity_version, event, from_version, to_version, outcome, reason)
VALUES ${rows}`;
}

function batchEdgeDeleteSql(count: number): string {
  const predicates = Array.from(
    { length: count },
    () => "(dependent_id = ? AND blocker_id = ?)",
  ).join(" OR ");
  return `DELETE FROM task_dependencies WHERE profile_id = ? AND (${predicates})`;
}

/**
 * Simulates sequential `DeleteTask` state transitions over visible Profile Tasks
 * in ascending `id` order so cascading neighbor versions, dangling-edge skips,
 * and `TaskDeleted` event payloads match `applyTaskCommand` byte-for-byte.
 */
export function planProfileTaskDeletions(
  profile: ProfileId,
  visibleTasks: readonly Task[],
  allDependencies: readonly DependencyEdge[],
  occurredAt: Instant,
): ProfileTaskDeletionPlan {
  const liveMap = new Map<TaskId, Task>();
  const initialVersions = new Map<TaskId, Version>();
  for (const task of visibleTasks) {
    liveMap.set(task.id, task);
    initialVersions.set(task.id, task.version);
  }

  const incident = new Map<TaskId, DependencyEdge[]>();
  let danglingEdgeCount = 0;
  for (const edge of allDependencies) {
    if (!liveMap.has(edge.dependent_id) || !liveMap.has(edge.blocker_id)) {
      danglingEdgeCount++;
      continue;
    }
    let dependentList = incident.get(edge.dependent_id);
    if (!dependentList) {
      dependentList = [];
      incident.set(edge.dependent_id, dependentList);
    }
    dependentList.push(edge);

    let blockerList = incident.get(edge.blocker_id);
    if (!blockerList) {
      blockerList = [];
      incident.set(edge.blocker_id, blockerList);
    }
    blockerList.push(edge);
  }

  const opLogs: PlannedOpLog[] = [];
  const taskUpdates: PlannedTaskUpdate[] = [];
  const allRemovedEdges: DependencyEdge[] = [];

  for (const initialTask of visibleTasks) {
    const before = liveMap.get(initialTask.id);
    if (!before) {
      throw new Error("Visible Task missing from Profile deletion plan");
    }
    const after: Task = {
      ...advanceTask(before, occurredAt),
      deleted_at: occurredAt,
    };

    const removedDependencies: DependencyEdge[] = [];
    const bumpedDependents = new Map<TaskId, Task>();
    for (const edge of incident.get(before.id) ?? []) {
      const otherId =
        edge.dependent_id === before.id ? edge.blocker_id : edge.dependent_id;
      const other = liveMap.get(otherId);
      if (!other) continue;
      removedDependencies.push(edge);
      allRemovedEdges.push(edge);
      if (edge.blocker_id === before.id && !bumpedDependents.has(otherId)) {
        bumpedDependents.set(otherId, other);
      }
    }

    const affectedVersions: TaskVersionChange[] = [];
    for (const neighborBefore of bumpedDependents.values()) {
      const neighborAfter = advanceTask(neighborBefore, occurredAt);
      liveMap.set(neighborAfter.id, neighborAfter);
      affectedVersions.push({
        id: neighborAfter.id,
        from_version: neighborBefore.version,
        to_version: neighborAfter.version,
        updated_at: occurredAt,
      });
    }
    affectedVersions.sort((a, b) => compareCodeUnit(a.id, b.id));

    liveMap.delete(before.id);

    const report: DeleteReport = {
      removed_dependencies: removedDependencies,
      affected_versions: affectedVersions,
      dependency_fingerprint: "",
    };
    const event = taskDeleted(before, after, report);

    opLogs.push({
      profile,
      entityVersion: event.entity_version,
      eventJson: JSON.stringify(event),
      fromVersion: before.version,
      toVersion: after.version,
    });

    const expectedVersion = initialVersions.get(after.id);
    if (expectedVersion === undefined) {
      throw new Error(
        "Initial Task Version missing from Profile deletion plan",
      );
    }
    taskUpdates.push({
      id: after.id,
      expectedVersion,
      payload: JSON.stringify(after),
    });
  }

  return {
    opLogs,
    taskUpdates,
    removedEdges: allRemovedEdges,
    danglingEdgeCount,
  };
}

function removeProfileTaskDependencies(
  writer: WriteLease,
  profile: ProfileId,
  removedEdges: readonly DependencyEdge[],
  danglingEdgeCount: number,
): void {
  if (removedEdges.length === 0) return;
  if (danglingEdgeCount === 0) {
    writer.run("DELETE FROM task_dependencies WHERE profile_id = ?", profile);
    return;
  }
  for (
    let offset = 0;
    offset < removedEdges.length;
    offset += EDGE_DELETE_BATCH_SIZE
  ) {
    const slice = removedEdges.slice(offset, offset + EDGE_DELETE_BATCH_SIZE);
    const params: Array<string | number | null> = [profile];
    for (const edge of slice) {
      params.push(edge.dependent_id, edge.blocker_id);
    }
    const result = writer.run(batchEdgeDeleteSql(slice.length), ...params);
    if (result.changes !== slice.length) {
      throw new Error("Profile Task Dependency deletion count mismatch");
    }
  }
}

function insertTaskDeletionOpLogs(
  writer: WriteLease,
  actor: Actor,
  opLogs: readonly PlannedOpLog[],
): void {
  for (let offset = 0; offset < opLogs.length; offset += OP_LOG_BATCH_SIZE) {
    const slice = opLogs.slice(offset, offset + OP_LOG_BATCH_SIZE);
    const params: Array<string | number | null> = [];
    for (const entry of slice) {
      params.push(
        actor.id,
        actor.kind,
        actor.label ?? null,
        entry.profile,
        entry.entityVersion,
        entry.eventJson,
        entry.fromVersion,
        entry.toVersion,
      );
    }
    const result = writer.run(batchOpLogInsertSql(slice.length), ...params);
    if (result.changes !== slice.length) {
      throw new Error("Failed to record Profile Task deletions in op_log");
    }
  }
}

function updateDeletedTasksProjection(
  writer: WriteLease,
  profile: ProfileId,
  taskUpdates: readonly PlannedTaskUpdate[],
): void {
  for (
    let offset = 0;
    offset < taskUpdates.length;
    offset += TASK_UPDATE_BATCH_SIZE
  ) {
    const slice = taskUpdates.slice(offset, offset + TASK_UPDATE_BATCH_SIZE);
    const params: Array<string | number | null> = [];
    for (const entry of slice) {
      params.push(entry.id, entry.expectedVersion, entry.payload);
    }
    params.push(profile);
    const result = writer.run(batchTaskUpdateSql(slice.length), ...params);
    if (result.changes !== slice.length) {
      throw new Error("Task projection compare-and-swap failed");
    }
  }
}

/**
 * Deletes every visible Task in `profile` as a single SQLite set-operation sequence
 * inside the caller's exclusive Writer transaction.
 */
export function deleteProfileTasksAsSet(
  writer: WriteLease,
  {
    actor,
    profile,
    visibleTasks,
    occurredAt,
    spans,
  }: {
    readonly actor: Actor;
    readonly profile: ProfileId;
    readonly visibleTasks: readonly Task[];
    readonly occurredAt: Instant;
    readonly spans: ReturnType<typeof appendObservations>;
  },
): void {
  if (visibleTasks.length === 0) return;

  const plan = spans.phase(
    "graph",
    () => {
      const dependencies = readDependencies(writer, profile);
      const computed = planProfileTaskDeletions(
        profile,
        visibleTasks,
        dependencies,
        occurredAt,
      );
      removeProfileTaskDependencies(
        writer,
        profile,
        computed.removedEdges,
        computed.danglingEdgeCount,
      );
      return computed;
    },
    () => "completed",
  );

  insertTaskDeletionOpLogs(writer, actor, plan.opLogs);
  updateDeletedTasksProjection(writer, profile, plan.taskUpdates);
}
