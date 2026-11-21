import {
  evaluateTaskList,
  type ProfileId,
  type TaskFilterClock,
  type TaskListPhase,
  type TaskListRequest,
  type TaskListResult,
  taskSearchExecution,
} from "@todo/domain";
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
      return {
        tasks: readVisibleTaskRows(lease, verifiedProfileId),
        edges: readDependencyRows(lease, verifiedProfileId),
        projects: predicates.some(
          ({ kind }) => kind === "ProjectName" || kind === "ProjectId",
        )
          ? readProjectRows(lease, verifiedProfileId)
          : [],
        tags: predicates.some(
          ({ kind }) => kind === "TagName" || kind === "TagId",
        )
          ? readTagRows(lease, verifiedProfileId)
          : [],
      };
    },
  );
  const facts = lease.measureRead(
    { stage: "task_materialization", metadata: storageMetadata },
    () => ({
      profile_id: verifiedProfileId,
      tasksById: materializeTasks(rows.tasks),
      edges: materializeDependencies(rows.edges),
      projects: materializeProjects(rows.projects),
      tags: materializeTags(rows.tags),
    }),
  );
  const execution = taskSearchExecution();
  return evaluateTaskList(facts, request, clock, {
    search: {
      work: execution.work,
      *prepare(text) {
        return lease.measureRead(
          { stage: "search_preparation", metadata: { operation } },
          () => {
            const preparation = execution.prepare(text);
            let step = preparation.next();
            while (!step.done) step = preparation.next();
            return step.value;
          },
        );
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
