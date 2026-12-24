import { Schema } from "effect";
import { initialTask } from "../commands/initial-task.ts";
import type { ProfileId, TaskId } from "../entities/ids.ts";
import type { Task } from "../entities/task.ts";
import type { Instant } from "../entities/time.ts";
import type {
  DependencyEdge,
  DependencyRefusal,
  TaskStatusRefusal,
} from "../graph/dependency.ts";
import { dependencyOrder } from "../graph/dependency-order.ts";
import {
  dependencyCycleRefusal,
  dependencyLimitRefusal,
} from "../graph/dependency-policy.ts";
import { checkDoneBlockers, checkReopenedDependents } from "../graph/status.ts";
import { TaskGraph } from "../graph/task-graph.ts";
import {
  type ImportDependsOnMode,
  ImportItem,
  type ImportRequest,
} from "../task-input/import.ts";

export type ImportWitness = (DependencyRefusal | TaskStatusRefusal) & {
  readonly generated_at: Instant;
};
type PlanningFailure =
  | { readonly code: "invalid_args"; readonly message: string }
  | {
      readonly code: ImportWitness["code"];
      readonly message: string;
      readonly witness: ImportWitness;
    };
type Raw = ImportRequest["items"][number];
const identity = Schema.decodeUnknownOption(
  Schema.Struct({ external_id: Schema.String }),
);
const target = Schema.decodeUnknownOption(
  Schema.Struct({ task_id: ImportItem.fields.task_id }),
);
const version = Schema.decodeUnknownOption(
  Schema.Struct({ from_version: ImportItem.fields.from_version }),
);
const decodeItem = Schema.decodeUnknownOption(ImportItem, {
  onExcessProperty: "error",
});

export function planImport(
  profile: ProfileId,
  initial: readonly Task[],
  initialEdges: readonly DependencyEdge[],
  rawItems: readonly Raw[],
  generated_at: Instant,
  newId: () => TaskId,
  dependsOn: ImportDependsOnMode = "replace",
) {
  const byId = new Map(initial.map((task) => [task.id, task]));
  const byExternal = new Map(
    initial.flatMap((task) =>
      task.external_id == null ? [] : [[task.external_id, task] as const],
    ),
  );
  const visible = initial.filter((task) => task.deleted_at === null);
  const plannedIds = new Map(
    visible.flatMap((task) =>
      task.external_id ? [[task.external_id, task.id] as const] : [],
    ),
  );
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  const items = rawItems.map((raw, index) => {
    const named = identity(raw);
    const external_id = named._tag === "Some" ? named.value.external_id : "";
    if (named._tag === "Some") {
      if (seen.has(external_id)) duplicates.add(external_id);
      seen.add(external_id);
    }
    const requested = target(raw);
    const requestedId =
      requested._tag === "Some" ? requested.value.task_id : undefined;
    const before =
      (requestedId ? byId.get(requestedId) : undefined) ??
      byExternal.get(external_id) ??
      null;
    const sent = version(raw);
    const submittedVersion =
      sent._tag === "Some" ? sent.value.from_version : undefined;
    const parsed = decodeItem(raw);
    const item = parsed._tag === "Some" ? parsed.value : null;
    if (item && !plannedIds.has(external_id)) {
      const adopted = requestedId ? byId.get(requestedId) : undefined;
      plannedIds.set(
        external_id,
        adopted?.deleted_at === null ? adopted.id : newId(),
      );
    }
    return { index, raw, external_id, before, item, submittedVersion };
  });

  const ids = new Map<number, TaskId>();
  const tasks = new Map(initial.map((task) => [task.id, task]));
  const dependencies = new Map<number, readonly TaskId[]>();
  const latestDependencies = new Map<TaskId, readonly TaskId[]>();
  const failures = new Map<number, PlanningFailure>();
  for (const { index, external_id, item } of items) {
    if (!item) continue;
    const id = plannedIds.get(external_id);
    if (!id) throw new Error("Missing planned Import id");
    ids.set(index, id);
    const before = tasks.get(id);
    const proposed = before
      ? {
          ...before,
          priority: item.priority ?? before.priority,
          due_at: item.due_at === undefined ? before.due_at : item.due_at,
          energy: item.energy === undefined ? before.energy : item.energy,
        }
      : initialTask(profile, generated_at, {
          id,
          title: item.title ?? external_id,
          source: "import",
          ...(item.priority === undefined ? {} : { priority: item.priority }),
          ...(item.due_at === undefined ? {} : { due_at: item.due_at }),
          ...(item.energy === undefined ? {} : { energy: item.energy }),
        });
    tasks.set(id, { ...proposed, status: item.status ?? proposed.status });
    if (item.depends_on === undefined) continue;
    const blockers: TaskId[] = [];
    for (const external of item.depends_on) {
      const blocker = plannedIds.get(external);
      if (blocker) blockers.push(blocker);
      else
        failures.set(index, {
          code: "invalid_args",
          message: `Dependency external id ${JSON.stringify(external)} does not name a visible Task in this Profile. Include its row or choose an existing external id, then import again.`,
        });
    }
    if (dependsOn === "add")
      for (const edge of initialEdges)
        if (edge.dependent_id === id && !blockers.includes(edge.blocker_id))
          blockers.push(edge.blocker_id);
    dependencies.set(index, blockers);
    latestDependencies.set(id, blockers);
  }

  const edges = [
    ...initialEdges.filter(
      ({ dependent_id }) => !latestDependencies.has(dependent_id),
    ),
    ...[...latestDependencies].flatMap(([dependent_id, blockers]) =>
      blockers.map((blocker_id) => ({
        profile_id: profile,
        dependent_id,
        blocker_id,
      })),
    ),
  ];
  const graph = TaskGraph.proposed({
    profile_id: profile,
    tasks: [...tasks.values()],
    edges,
  });
  // Different external ids can resolve to the same Task. Keep those incidences
  // for the Import count and witness alongside the deduplicated graph.
  const proposedBlockers = (id: TaskId) =>
    latestDependencies
      .get(id)
      ?.filter((blocker) => graph.task(blocker))
      .sort() ?? graph.blockers(id);
  for (const [index, blockers] of dependencies) {
    const dependent_id = ids.get(index);
    if (dependent_id === undefined || failures.has(index)) continue;
    const finalBlockers = proposedBlockers(dependent_id);
    for (const blocker_id of blockers) {
      const cycle = dependencyCycleRefusal(
        { profile_id: profile, dependent_id, blocker_id },
        (id) =>
          id === dependent_id
            ? graph.blockers(id).filter((candidate) => candidate !== blocker_id)
            : graph.blockers(id),
      );
      if (cycle) {
        for (const [other, id] of ids) {
          if (cycle.details.path.includes(id) && dependencies.has(other))
            failures.set(other, {
              code: cycle.code,
              message: cycle.message,
              witness: { ...cycle, generated_at },
            });
        }
      } else {
        const limit = dependencyLimitRefusal(
          dependent_id,
          finalBlockers.filter((candidate) => candidate !== blocker_id).length +
            1,
        );
        if (limit)
          failures.set(index, {
            code: limit.code,
            message: limit.message,
            witness: { ...limit, generated_at },
          });
      }
    }
  }

  const proposed = graph.tasks();
  const statuses = [...proposed].sort((a, b) => a.id.localeCompare(b.id));
  const status =
    statuses.flatMap((task) => {
      const before = byId.get(task.id);
      const failure = before && checkReopenedDependents(graph, before, task);
      return failure ? [failure] : [];
    })[0] ??
    proposed.flatMap((task) => {
      const failure = checkDoneBlockers(graph, task, proposedBlockers(task.id));
      return failure ? [failure] : [];
    })[0];
  if (status) {
    for (const [index, id] of ids) {
      if (id === status.details.task_id)
        failures.set(index, {
          code: status.code,
          message: status.message,
          witness: { ...status, generated_at },
        });
    }
  }

  const ranks = new Map(dependencyOrder(graph).map((id, index) => [id, index]));
  const rank = (index: number) => {
    const id = ids.get(index);
    return id === undefined ? Infinity : (ranks.get(id) ?? Infinity);
  };
  const order = dependencies.size
    ? [...items].sort(
        (a, b) => rank(a.index) - rank(b.index) || a.index - b.index,
      )
    : items;
  return { order, ids, failures, duplicates, seen, dependsOn };
}
