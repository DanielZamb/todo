import {
  evaluateTaskList,
  type ProfileId,
  prepareField,
  type TaskFilterClock,
  type TaskListPhase,
  type TaskListRequest,
  type TaskListResult,
  taskSearchExecution,
} from "@todo/domain";
import { stageTotal } from "@todo/profiler";
import {
  materializeDependencies,
  readDependencyRows,
} from "../projection/dependencies.ts";
import {
  materializeProjects,
  materializeTags,
  readProjectRows,
  readTagRows,
} from "../projection/task-definitions.ts";
import { materializeTasks, readVisibleTaskRows } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { snapshotCacheForLease } from "./profile-snapshot-cache.ts";
import { readProfileSnapshot } from "./profile-snapshot-read.ts";

const operation = "tasks.list";
const storageMetadata = { operation, statement: "store.read" } as const;

/** The caller authorizes the Profile inside this Read cut before invoking List. */
export function readTaskList(
  lease: ReadLease,
  verifiedProfileId: ProfileId,
  request: TaskListRequest,
  clock: TaskFilterClock,
): TaskListResult {
  const rows = lease.measureRead(
    { stage: "database", metadata: storageMetadata },
    () => {
      const predicates = request.filter?.predicates ?? [];
      const needsProjects = predicates.some(
        ({ kind }) => kind === "ProjectName" || kind === "ProjectId",
      );
      const needsTags = predicates.some(
        ({ kind }) => kind === "TagName" || kind === "TagId",
      );
      if (snapshotCacheForLease(lease) !== undefined) {
        const snapshot = readProfileSnapshot(lease, verifiedProfileId);
        return {
          cached: true as const,
          tasks: snapshot.tasks,
          edges: snapshot.dependencies,
          projects: needsProjects ? snapshot.projects : ([] as const),
          tags: needsTags ? snapshot.tags : ([] as const),
        };
      }
      return {
        cached: false as const,
        tasks: readVisibleTaskRows(lease, verifiedProfileId),
        edges: readDependencyRows(lease, verifiedProfileId),
        projects: needsProjects
          ? readProjectRows(lease, verifiedProfileId)
          : [],
        tags: needsTags ? readTagRows(lease, verifiedProfileId) : [],
      };
    },
  );
  const facts = lease.measureRead(
    { stage: "task_materialization", metadata: storageMetadata },
    () =>
      rows.cached
        ? {
            profile_id: verifiedProfileId,
            tasksById: rows.tasks,
            edges: rows.edges,
            projects: rows.projects,
            tags: rows.tags,
          }
        : {
            profile_id: verifiedProfileId,
            tasksById: materializeTasks(rows.tasks),
            edges: materializeDependencies(rows.edges),
            projects: materializeProjects(rows.projects),
            tags: materializeTags(rows.tags),
          },
  );
  const execution = taskSearchExecution();
  const preparation = stageTotal();
  return evaluateTaskList(facts, request, clock, {
    search: {
      work: execution.work,
      prepareSync(text) {
        return preparation.measure(() => prepareField(text));
      },
      *prepare(text) {
        return preparation.measure(() => prepareField(text));
      },
    },
    measure(phase: TaskListPhase, run) {
      if (phase === "graph")
        return lease.measureRead(
          { stage: phase, metadata: { operation, statement: "store.graph" } },
          run,
        );
      try {
        return lease.measureRead(
          { stage: phase, metadata: { operation } },
          run,
        );
      } finally {
        const prepared = preparation.timing();
        if (prepared)
          lease.recordRead(
            { stage: "search_preparation", metadata: { operation } },
            prepared,
          );
        const metadata: { operation: typeof operation; work_units: number } = {
          operation,
          work_units: 0,
        };
        lease.measureRead({ stage: "search_meter", metadata }, () => {
          metadata.work_units = execution.work.units;
        });
      }
    },
  });
}
