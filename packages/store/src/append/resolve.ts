import {
  type CreateTaskCommand,
  type DependencyWarning,
  type EditTaskCommand,
  type Instant,
  inputLimits,
  type ProfileId,
  type Task,
  Version,
} from "@todo/domain";
import { Schema } from "effect";
import type { TaskDefinitions } from "../projection/task-definitions.ts";
import {
  externalIdInUse,
  readVisibleTask,
  taskIdInUse,
} from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { decodeCreate, decodeEdit, decodeEditTarget } from "./command.ts";
import {
  missingTaskRefusal,
  type StaleEditAttempt,
  type TaskEvent,
  taskCreated,
  taskEdited,
} from "./facts.ts";
import { resolveInitialAttachments } from "./initial-attachments.ts";
import { resolveInitialDependencies } from "./initial-dependencies.ts";
import type { AppendObservations } from "./observations.ts";
import { resolveMetadata, taskDefinitions } from "./resolve-metadata.ts";
import { advanceTask } from "./task-version.ts";

const version = Schema.decodeUnknownSync(Version);
const firstVersion = version(1);

type GraphDecision = ReturnType<typeof resolveInitialDependencies>;
const invalid = { kind: "refused", reason: "validation" } as const;

function checkResolvedTask(
  reader: ReadLease,
  task: Task,
  previousTagCount: number,
) {
  if (task.tags.length > Math.max(inputLimits.tagsPerTask, previousTagCount))
    return invalid;
  if (externalIdInUse(reader, task))
    return { kind: "refused", reason: "external_id_conflict" } as const;
  return new Set(task.tags).size === task.tags.length ? null : invalid;
}

export type TaskResolution =
  | {
      readonly kind: "accepted";
      readonly before: Task | null;
      readonly task: Task;
      readonly event: TaskEvent;
    }
  | {
      readonly kind: "refused";
      readonly reason: "conflict" | "validation";
    }
  | ReturnType<typeof missingTaskRefusal>;

export type TaskDecision =
  | (Extract<TaskResolution, { kind: "accepted" }> & {
      readonly newDefinitions: TaskDefinitions;
      readonly dependency_warnings?: readonly DependencyWarning[];
    })
  | Extract<TaskResolution | GraphDecision, { kind: "refused" }>
  | {
      readonly kind: "refused";
      readonly reason: "conflict";
      readonly received: StaleEditAttempt;
    }
  | { readonly kind: "refused"; readonly reason: "external_id_conflict" }
  | {
      readonly kind: "refused";
      readonly reason: "validation";
      readonly message: string;
    };

export function resolveTask(
  reader: ReadLease,
  profile: ProfileId,
  occurredAt: Instant,
  command: CreateTaskCommand | EditTaskCommand,
  spans: AppendObservations,
): TaskDecision {
  return command.kind === "CreateTask"
    ? create(reader, profile, occurredAt, command, spans)
    : edit(reader, profile, occurredAt, command);
}

function create(
  reader: ReadLease,
  profile: ProfileId,
  occurredAt: Instant,
  command: CreateTaskCommand,
  spans: AppendObservations,
): TaskDecision {
  const parsed = decodeCreate(command);
  if (parsed._tag === "None") return invalid;

  const {
    kind: _kind,
    project_name: _projectName,
    tag_names: _tagNames,
    depends_on,
    attachments: references,
    ...details
  } = parsed.value;
  const attachments =
    references === undefined
      ? undefined
      : resolveInitialAttachments(references, occurredAt);
  if (attachments === null)
    return {
      kind: "refused",
      reason: "validation",
      message:
        "Invalid Attachment URI or file path. Check every Attachment and retry.",
    };

  const candidate: Task = {
    description: null,
    priority: "P3",
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "manual",
    project_id: null,
    tags: [],
    ...details,
    ...(attachments === undefined ? {} : { attachments }),
    profile_id: profile,
    version: firstVersion,
    status: "open",
    occurrence: null,
    created_at: occurredAt,
    updated_at: occurredAt,
    completed_at: null,
    deleted_at: null,
  };
  const metadata = resolveMetadata(reader, candidate, parsed.value, occurredAt);
  if (metadata.kind === "refused") return metadata;
  const { task, definitions, added } = metadata;
  if (taskIdInUse(reader, task.id))
    return { kind: "refused", reason: "conflict" };
  const refusal = checkResolvedTask(reader, task, 0);
  if (refusal) return refusal;

  const graph = depends_on?.length
    ? spans.phase(
        "graph",
        () => resolveInitialDependencies(reader, task, depends_on),
        (decision) => (decision.kind === "accepted" ? "completed" : "refused"),
      )
    : undefined;
  if (graph?.kind === "refused") return graph;

  return {
    kind: "accepted",
    before: null,
    task,
    event: taskCreated(task, definitions, graph?.edges ?? []),
    newDefinitions: added,
    ...(graph ? { dependency_warnings: graph.warnings } : {}),
  };
}

function edit(
  reader: ReadLease,
  profile: ProfileId,
  occurredAt: Instant,
  command: EditTaskCommand,
): TaskDecision {
  const target = decodeEditTarget(command);
  if (target._tag === "None") return invalid;
  const before = readVisibleTask(reader, profile, target.value.id);
  if (!before)
    return missingTaskRefusal("TaskEdited", target.value.id, occurredAt);
  if (before.version !== target.value.expectedVersion)
    return {
      kind: "refused",
      reason: "conflict",
      received: {
        kind: "TaskEdited",
        task_id: target.value.id,
        from_version: target.value.expectedVersion,
        occurred_at: occurredAt,
        changes: command.changes,
      },
    };

  const parsed = decodeEdit(command);
  if (parsed._tag === "None") return invalid;
  const previous = taskDefinitions(reader, before);
  if (!previous) return invalid;
  const {
    project_name: _projectName,
    tag_names: _tagNames,
    ...changes
  } = parsed.value.changes;
  const candidate = { ...advanceTask(before, occurredAt), ...changes };
  const metadata = resolveMetadata(
    reader,
    candidate,
    parsed.value.changes,
    occurredAt,
  );
  if (metadata.kind === "refused") return metadata;
  const { task, definitions, added } = metadata;
  const refusal = checkResolvedTask(reader, task, before.tags.length);
  if (refusal) return refusal;

  return {
    kind: "accepted",
    before,
    task,
    event: taskEdited(before, task, previous, definitions),
    newDefinitions: added,
  };
}
