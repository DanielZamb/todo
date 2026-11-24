import { isDeepStrictEqual } from "node:util";
import {
  checkTaskStatusChange,
  type DependencyRefusal,
  type Instant,
  type ProfileId,
  type Task,
  TaskGraph,
  type TaskId,
  type TaskStatusRefusal,
  Version,
  validAttachmentLocation,
} from "@todo/domain";
import {
  type DependencyChanges,
  type Event,
  eventFacts,
  liveTask,
  type Sequence,
  seriesChanges,
} from "@todo/domain/history";
import { readDependencies } from "../projection/dependencies.ts";
import { readSeries } from "../projection/series.ts";
import {
  externalIdInUse,
  readProfileTasks,
  readTask,
} from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { storedTask } from "./facts.ts";
import { taskDefinitions } from "./resolve-metadata.ts";
import { advanceTask } from "./task-version.ts";

const empty = { added: [], removed: [], versions: [] } as const;

type ProposedRevert = {
  readonly kind: "TaskReverted";
  readonly entity_version: 2;
  readonly occurred_at: Instant;
  readonly original_seq: typeof Sequence.Type;
  readonly tasks: readonly {
    readonly before: unknown;
    readonly after: unknown;
  }[];
  readonly series: readonly {
    readonly before: unknown;
    readonly after: unknown;
  }[];
  readonly dependencies: {
    readonly added: readonly DependencyChanges["added"][number][];
    readonly removed: readonly DependencyChanges["removed"][number][];
    readonly versions: readonly {
      readonly id: TaskId;
      readonly from_version: Version;
      readonly to_version: number;
      readonly updated_at: Instant;
    }[];
  };
};

function proposedRevert(
  event: typeof Event.Type,
  profile: ProfileId,
  original_seq: typeof Sequence.Type,
  occurred_at: Instant,
): ProposedRevert {
  const original = eventFacts(event, profile);
  const delta = original.dependencies ?? empty;
  const rawSeries =
    event.kind === "TaskCreated" ||
    event.kind === "TaskEdited" ||
    event.kind === "TaskReverted"
      ? seriesChanges(event)
      : [];
  return {
    kind: "TaskReverted",
    entity_version: 2,
    occurred_at,
    original_seq,
    tasks: (original.tasks ?? []).map((change) => {
      const before = change.after;
      if (!change.before) {
        return {
          before,
          after:
            before === null
              ? null
              : {
                  ...before,
                  row_version: before.row_version + 1,
                  updated_at: occurred_at,
                  deleted_at: occurred_at,
                },
        };
      }
      return {
        before,
        after: {
          ...change.before,
          row_version: (before?.row_version ?? change.before.row_version) + 1,
          updated_at: occurred_at,
        },
      };
    }),
    series: rawSeries.map((change) => ({
      before: change.after,
      after:
        change.before === null
          ? change.after === null
            ? null
            : {
                ...change.after,
                row_version: change.after.row_version + 1,
                updated_at: occurred_at,
                deleted_at: occurred_at,
              }
          : {
              ...change.before,
              row_version:
                (change.after?.row_version ?? change.before.row_version) + 1,
              updated_at: occurred_at,
            },
    })),
    dependencies: {
      added: delta.removed,
      removed: delta.added,
      versions: delta.versions.map((version) => ({
        id: version.id,
        from_version: version.to_version,
        to_version: version.to_version + 1,
        updated_at: occurred_at,
      })),
    },
  };
}

export function resolveInverse(
  writer: ReadLease,
  profile: ProfileId,
  event: typeof Event.Type,
  original_seq: typeof Sequence.Type,
  target: Task,
  occurred_at: Instant,
) {
  const original = eventFacts(event, profile);
  const beforeAfter = original.tasks ?? [];
  if (
    !(event.kind === "DependencyAdded" || event.kind === "DependencyRemoved"
      ? event.dependent_id === target.id
      : beforeAfter.some(
          ({ before, after }) => (after ?? before)?.id === target.id,
        ))
  )
    return { kind: "invalid", message: "invalid_revert" } as const;

  const received = proposedRevert(event, profile, original_seq, occurred_at);
  const conflict = { kind: "conflict", received } as const;
  const invalid = (message = "validation") =>
    ({ kind: "invalid", message, received }) as const;

  const tasks: { before: Task; after: Task }[] = [];
  for (const change of beforeAfter) {
    if (!change.after) return invalid();
    const before = liveTask(change.after);
    if (
      before.profile_id !== profile ||
      !isDeepStrictEqual(readTask(writer, profile, before.id), before)
    )
      return conflict;
    if (before.version === Number.MAX_SAFE_INTEGER) return invalid();
    const after = {
      ...(change.before === null
        ? { ...before, deleted_at: occurred_at }
        : liveTask(change.before)),
      version: advanceTask(before, occurred_at).version,
      updated_at: occurred_at,
    };
    if (
      after.profile_id !== profile ||
      after.id !== before.id ||
      !taskDefinitions(writer, after) ||
      after.attachments?.some(
        (attachment) => !validAttachmentLocation(attachment),
      )
    )
      return invalid();
    if (externalIdInUse(writer, after)) return invalid("external_id_conflict");
    tasks.push({ before, after });
  }

  const series = [];
  if (
    event.kind === "TaskCreated" ||
    event.kind === "TaskEdited" ||
    event.kind === "TaskReverted"
  ) {
    for (const change of seriesChanges(event)) {
      const before = change.after;
      if (before === null || before.profile_id !== profile) return invalid();
      if (!isDeepStrictEqual(readSeries(writer, profile, before.id), before))
        return conflict;
      if (before.row_version === Number.MAX_SAFE_INTEGER) return invalid();
      const after = {
        ...(change.before ?? { ...before, deleted_at: occurred_at }),
        row_version: Version.make(before.row_version + 1),
        updated_at: occurred_at,
      };
      if (after.id !== before.id || after.profile_id !== profile)
        return invalid();
      series.push({ before, after });
    }
  }

  const delta = original.dependencies ?? empty;
  const neighbors: { before: Task; after: Task }[] = [];
  for (const { id, to_version } of delta.versions) {
    const before = readTask(writer, profile, id);
    if (!before || before.deleted_at !== null || before.version !== to_version)
      return conflict;
    if (before.version === Number.MAX_SAFE_INTEGER) return invalid();
    neighbors.push({ before, after: advanceTask(before, occurred_at) });
  }
  const dependencies: typeof DependencyChanges.Type = {
    added: delta.removed,
    removed: delta.added,
    versions: neighbors.map(({ before, after }) => ({
      id: before.id,
      from_version: before.version,
      to_version: after.version,
      updated_at: occurred_at,
    })),
  };
  const graph = validateInverseGraph(writer, profile, tasks, dependencies);
  if (graph.kind === "conflict") return conflict;
  if (graph.kind === "invalid") return invalid(graph.message);
  if (graph.kind === "dependency_refused")
    return { ...graph, received } as const;
  const result = [...tasks, ...neighbors].find(
    ({ after }) => after.id === target.id,
  );
  if (!result) return invalid();
  return {
    kind: "valid",
    task: result.after,
    changes: tasks,
    neighbors,
    event: {
      kind: "TaskReverted",
      entity_version: 2,
      occurred_at,
      original_seq,
      tasks: tasks.map(({ before, after }) => ({
        before: storedTask(before),
        after: storedTask(after),
      })),
      series,
      dependencies,
    },
  } as const;
}

function validateInverseGraph(
  reader: ReadLease,
  profile: ProfileId,
  tasks: readonly { before: Task; after: Task }[],
  dependencies: typeof DependencyChanges.Type,
):
  | { readonly kind: "valid" }
  | { readonly kind: "conflict" }
  | { readonly kind: "invalid"; readonly message: "validation" }
  | {
      readonly kind: "dependency_refused";
      readonly error: DependencyRefusal | TaskStatusRefusal;
    } {
  const currentTasks = readProfileTasks(reader, profile);
  const edges = readDependencies(reader, profile);
  const edgeId = ({ dependent_id, blocker_id }: (typeof edges)[number]) =>
    JSON.stringify([dependent_id, blocker_id]);
  const present = new Set(edges.map(edgeId));
  if (
    dependencies.removed.some((edge) => !present.has(edgeId(edge))) ||
    dependencies.added.some((edge) => present.has(edgeId(edge)))
  )
    return { kind: "conflict" };
  const removed = new Set(dependencies.removed.map(edgeId));
  const remaining = edges.filter((edge) => !removed.has(edgeId(edge)));
  const changed = new Map<TaskId, Task>(
    tasks.map(({ after }) => [after.id, after]),
  );
  if (
    remaining.some(
      ({ dependent_id, blocker_id }) =>
        changed.get(dependent_id)?.deleted_at ||
        changed.get(blocker_id)?.deleted_at,
    )
  )
    return { kind: "invalid", message: "validation" };
  let graph = TaskGraph.from({
    profile_id: profile,
    tasks: currentTasks.map((task) => changed.get(task.id) ?? task),
    edges: remaining,
  });
  for (const edge of dependencies.added) {
    const decision = graph.changeDependency({ action: "add", ...edge });
    if (decision.kind === "refused")
      return { kind: "dependency_refused", error: decision.error };
    graph = decision.graph;
  }
  const before = TaskGraph.from({
    profile_id: profile,
    tasks: currentTasks,
    edges: [...remaining, ...dependencies.added],
  });
  for (const { after } of tasks) {
    const error = checkTaskStatusChange(before, after);
    if (error) return { kind: "dependency_refused", error };
  }
  return { kind: "valid" };
}
