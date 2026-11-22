import type { ProfileId } from "../entities/ids.ts";
import type { Project } from "../entities/project.ts";
import type { Tag } from "../entities/tag.ts";
import type { DependencyChanges } from "./dependencies.ts";
import type { TaskHistoryRedacted } from "./entries.ts";
import type { Event } from "./task-events.ts";
import type { HistoricalTask } from "./task-snapshot.ts";

type TaskChange = {
  readonly before: HistoricalTask | null;
  readonly after: HistoricalTask | null;
};

export type ReplayEvent =
  | Exclude<typeof Event.Type, { kind: "TaskPurged" }>
  | TaskHistoryRedacted;

type Changes = {
  readonly tasks?: readonly TaskChange[];
  readonly projects?: readonly Project[];
  readonly tags?: readonly Tag[];
  readonly dependencies?: typeof DependencyChanges.Type;
};

/** Task, Dependency, Project and Tag facts resolved by the committed operation. */
export function eventFacts(
  event: ReplayEvent | Extract<typeof Event.Type, { kind: "TaskPurged" }>,
  profile: ProfileId,
): Changes {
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
    case "TaskPurged":
      return { tasks: [{ before: event.before, after: null }] };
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
    case "TaskHistoryRedacted":
      return event.replay;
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
