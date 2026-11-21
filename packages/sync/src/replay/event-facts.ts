import type { ProfileId, Project, Tag } from "@todo/domain";
import type {
  CommittedOperation,
  DependencyChanges,
  Event,
  HistoricalTask,
} from "@todo/domain/history";

type TaskChange = {
  readonly before: HistoricalTask | null;
  readonly after: HistoricalTask | null;
};

export type ReplayEvent =
  | Exclude<typeof Event.Type, { kind: "TaskPurged" }>
  | Extract<
      (typeof CommittedOperation.Type)["event"],
      { kind: "TaskHistoryRedacted" }
    >;

type Changes = {
  readonly tasks?: readonly TaskChange[];
  readonly projects?: readonly Project[];
  readonly tags?: readonly Tag[];
  readonly dependencies?: typeof DependencyChanges.Type;
};

/** Resolved History changes inputs to the view. Series and version ledgers are outside it. */
export function eventFacts(event: ReplayEvent, profile: ProfileId): Changes {
  switch (event.kind) {
    case "TaskCreated":
    case "TaskMovedIn":
      return {
        tasks: [{ before: null, after: event.task }],
        projects: event.project ? [event.project] : [],
        tags: event.tags ?? [],
        ...("dependencies" in event && event.dependencies
          ? { dependencies: event.dependencies }
          : {}),
      };
    case "TaskMovedOut":
      return {
        tasks: [{ before: event.task, after: null }],
        ...(event.dependencies ? { dependencies: event.dependencies } : {}),
      };
    case "TaskEdited":
      return {
        tasks: [event],
        projects: [event.project_before, event.project_after].filter(
          (project) => project !== null,
        ),
        tags: [...event.tags_before, ...event.tags_after],
      };
    case "TaskCompleted":
    case "TaskCancelled":
      return {
        tasks: [
          event,
          ...event.next_occurrences.map((after) => ({ before: null, after })),
        ],
      };
    case "TaskDeleted":
      return {
        tasks: [event],
        ...(event.dependencies ? { dependencies: event.dependencies } : {}),
      };
    case "TaskReopened":
    case "AttachmentAdded":
    case "AttachmentRemoved":
      return { tasks: [event] };
    case "TaskReverted":
      return event;
    case "TaskHistoryRedacted": {
      const { dependencies, ...replay } = event.replay;
      const redacted = new Set(event.task_ids);
      if (
        replay.tasks.some(
          ({ before, after }) =>
            (before !== null && redacted.has(before.id)) ||
            (after !== null && redacted.has(after.id)),
        )
      )
        throw new RangeError("Inconsistent redacted Task history");
      if (!dependencies) return replay;
      const keep = (edge: (typeof dependencies.added)[number]) =>
        !redacted.has(edge.dependent_id) && !redacted.has(edge.blocker_id);
      return {
        ...replay,
        dependencies: {
          ...dependencies,
          added: dependencies.added.filter(keep),
          removed: dependencies.removed.filter(keep),
        },
      };
    }
    case "DependencyAdded":
    case "DependencyRemoved": {
      const { dependent_id, blocker_id, from_version, to_version } = event;
      const edge = { profile_id: profile, dependent_id, blocker_id };
      return {
        dependencies: {
          added: event.kind === "DependencyAdded" ? [edge] : [],
          removed: event.kind === "DependencyRemoved" ? [edge] : [],
          versions: [
            {
              id: dependent_id,
              from_version,
              to_version,
              updated_at: event.occurred_at,
            },
          ],
        },
      };
    }
    default: {
      const exhaustive: never = event;
      return exhaustive;
    }
  }
}
