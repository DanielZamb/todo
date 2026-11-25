import {
  type CreateSeriesCommand,
  type CreateTaskCommand,
  type DependencyWarning,
  type EditSeriesCommand,
  type EditTaskCommand,
  type Instant,
  initialTask,
  inputLimits,
  type ProfileId,
  type SetRecurrenceCommand,
  type Task,
  type TaskId,
} from "@todo/domain";
import { seriesForTask } from "../projection/series.ts";
import type { TaskDefinitions } from "../projection/task-definitions.ts";
import {
  externalIdInUse,
  readTask,
  readVisibleTask,
  taskIdInUse,
} from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import {
  decodeCreate,
  decodeEdit,
  decodeEditTarget,
  decodeSeriesCreate,
  decodeSeriesEdit,
  decodeSetRecurrence,
} from "./command.ts";
import {
  type CreateAttempt,
  missingTaskRefusal,
  type StaleEditAttempt,
  type TaskCreated,
  type TaskEditedEvent,
  type TaskEvent,
  taskAttempt,
  taskCreated,
  taskEdited,
} from "./facts.ts";
import { resolveInitialAttachments } from "./initial-attachments.ts";
import { resolveInitialDependencies } from "./initial-dependencies.ts";
import type { AppendObservations } from "./observations.ts";
import {
  knownTaskDefinitions,
  resolveMetadata,
  taskDefinitions,
} from "./resolve-metadata.ts";
import {
  canChangeSeriesKind,
  changeSeries,
  detachSeries,
  firstSeriesTime,
  startSeries,
} from "./resolve-series.ts";
import { advanceTask } from "./task-version.ts";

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
      readonly received?: ReturnType<typeof taskAttempt>;
    }
  | ReturnType<typeof missingTaskRefusal>;

export type TaskDecision =
  | (Extract<TaskResolution, { kind: "accepted" }> & {
      readonly newDefinitions: TaskDefinitions;
      readonly dependency_warnings?: readonly DependencyWarning[];
    })
  | Extract<TaskResolution, { kind: "refused" }>
  | (Extract<GraphDecision, { kind: "refused" }> & {
      readonly received?: TaskCreated;
    })
  | {
      readonly kind: "refused";
      readonly reason: "conflict" | "validation";
      readonly received: StaleEditAttempt | ReturnType<typeof taskAttempt>;
    }
  | {
      readonly kind: "refused";
      readonly reason: "validation" | "conflict" | "external_id_conflict";
      readonly received: TaskEditedEvent | TaskCreated | CreateAttempt;
      readonly taskId?: TaskId | null;
      readonly message?: string;
    }
  | { readonly kind: "refused"; readonly reason: "external_id_conflict" }
  | {
      readonly kind: "refused";
      readonly reason: "validation";
      readonly message: string;
    };

function createInput(command: CreateTaskCommand | CreateSeriesCommand) {
  if (command.kind === "CreateTask") {
    const { kind: _kind, id: _id, ...input } = command;
    return input;
  }
  const { kind: _kind, id: _id, recurrence: _recurrence, ...input } = command;
  return input;
}

export function resolveTask(
  reader: ReadLease,
  profile: ProfileId,
  occurredAt: Instant,
  command:
    | CreateTaskCommand
    | EditTaskCommand
    | CreateSeriesCommand
    | EditSeriesCommand
    | SetRecurrenceCommand,
  spans: AppendObservations,
): TaskDecision {
  return command.kind === "CreateTask" || command.kind === "CreateSeries"
    ? create(reader, profile, occurredAt, command, spans)
    : edit(reader, profile, occurredAt, command);
}

function create(
  reader: ReadLease,
  profile: ProfileId,
  occurredAt: Instant,
  command: CreateTaskCommand | CreateSeriesCommand,
  spans: AppendObservations,
): TaskDecision {
  const parsed =
    command.kind === "CreateTask"
      ? decodeCreate(command)
      : decodeSeriesCreate(command);
  if (parsed._tag === "None")
    return {
      ...invalid,
      taskId: null,
      received: {
        kind: "TaskCreated",
        occurred_at: occurredAt,
        input: createInput(command),
      },
    };

  const {
    kind: _kind,
    project_name: _projectName,
    tag_names: _tagNames,
    depends_on,
    attachments: references,
    recurrence,
    ...details
  } = "recurrence" in parsed.value
    ? parsed.value
    : { ...parsed.value, recurrence: undefined };
  const attachments =
    references === undefined
      ? undefined
      : resolveInitialAttachments(references, occurredAt);
  if (attachments === null)
    return {
      kind: "refused",
      reason: "validation",
      taskId: null,
      received: {
        kind: "TaskCreated",
        occurred_at: occurredAt,
        input: createInput(command),
      },
      message:
        "Invalid Attachment URI or file path. Check every Attachment and retry.",
    };

  const candidate = initialTask(profile, occurredAt, {
    ...details,
    ...(attachments === undefined ? {} : { attachments }),
  });
  const proposedEdges = (depends_on ?? []).map((blocker_id) => ({
    profile_id: profile,
    dependent_id: candidate.id,
    blocker_id,
  }));
  const metadata = resolveMetadata(reader, candidate, parsed.value, occurredAt);
  if (metadata.kind === "refused") {
    const recurring = recurrence
      ? startSeries(candidate, recurrence)
      : undefined;
    return {
      kind: "refused",
      reason: metadata.reason,
      received: taskCreated(
        recurring?.task ?? candidate,
        knownTaskDefinitions(reader, candidate),
        proposedEdges,
        recurring?.series ?? null,
      ),
    };
  }
  const { task: base, definitions, added } = metadata;
  const recurring = recurrence ? startSeries(base, recurrence) : undefined;
  if (recurring === null)
    return {
      ...invalid,
      received: taskCreated(base, definitions, proposedEdges, null),
    };
  const task = recurring?.task ?? base;
  const proposedEvent = taskCreated(
    task,
    definitions,
    proposedEdges,
    recurring?.series ?? null,
  );
  if (taskIdInUse(reader, task.id))
    return { kind: "refused", reason: "conflict", received: proposedEvent };
  const refusal = checkResolvedTask(reader, task, 0);
  if (refusal) return { ...refusal, received: proposedEvent };

  const graph = depends_on?.length
    ? spans.phase(
        "graph",
        () => resolveInitialDependencies(reader, task, depends_on),
        (decision) => (decision.kind === "accepted" ? "completed" : "refused"),
      )
    : undefined;
  if (graph?.kind === "refused") return { ...graph, received: proposedEvent };

  return {
    kind: "accepted",
    before: null,
    task,
    event: taskCreated(
      task,
      definitions,
      graph?.edges ?? [],
      recurring?.series,
    ),
    newDefinitions: added,
    ...(graph ? { dependency_warnings: graph.warnings } : {}),
  };
}

function edit(
  reader: ReadLease,
  profile: ProfileId,
  occurredAt: Instant,
  command: EditTaskCommand | EditSeriesCommand | SetRecurrenceCommand,
): TaskDecision {
  const seriesEdit = command.kind === "EditSeries";
  const target = decodeEditTarget({ ...command, kind: "EditTask" });
  if (target._tag === "None") return invalid;
  const before = (seriesEdit ? readTask : readVisibleTask)(
    reader,
    profile,
    target.value.id,
  );
  if (!before)
    return missingTaskRefusal("TaskEdited", target.value.id, occurredAt);
  const attempt = taskAttempt("TaskEdited", before.id, occurredAt);
  const received = {
    ...attempt,
    from_version: target.value.expectedVersion,
    changes: command.changes,
  };
  if (before.version !== target.value.expectedVersion)
    return {
      kind: "refused",
      reason: "conflict",
      received: seriesEdit ? attempt : received,
    };

  const parsed = seriesEdit
    ? decodeSeriesEdit(command)
    : command.kind === "SetRecurrence"
      ? decodeSetRecurrence(command)
      : decodeEdit(command);
  if (parsed._tag === "None")
    return { ...invalid, received: seriesEdit ? attempt : received };
  const recurrence =
    "recurrence" in parsed.value ? parsed.value.recurrence : undefined;
  const seriesBefore =
    recurrence !== undefined ? seriesForTask(reader, before) : null;
  if (
    recurrence &&
    recurrence.exdate.length >
      Math.max(inputLimits.exdates, seriesBefore?.recurrence.exdate.length ?? 0)
  )
    return { ...invalid, received: seriesEdit ? attempt : received };
  const first = recurrence ? firstSeriesTime(recurrence) : null;
  if (
    seriesEdit &&
    (!seriesBefore ||
      seriesBefore.deleted_at !== null ||
      before.deleted_at !== null ||
      first === null)
  )
    return { ...invalid, received: attempt };
  if (
    recurrence !== undefined &&
    before.status !== "open" &&
    before.status !== "snoozed"
  )
    return { ...invalid, received };
  if (
    recurrence &&
    (!first ||
      (seriesBefore &&
        !canChangeSeriesKind(reader, before, seriesBefore, recurrence)))
  )
    return { ...invalid, received };
  const previous = taskDefinitions(reader, before);
  if (!previous) return { ...invalid, received };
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
  if (metadata.kind === "refused") {
    const recurring =
      recurrence === null
        ? detachSeries(candidate, seriesBefore)
        : recurrence && first
          ? changeSeries(candidate, seriesBefore, recurrence, first)
          : undefined;
    const afterCandidate = recurring?.task ?? candidate;
    return {
      kind: "refused",
      reason: metadata.reason,
      received: taskEdited(
        before,
        afterCandidate,
        previous,
        knownTaskDefinitions(reader, afterCandidate),
        seriesBefore,
        recurring?.series ?? null,
      ),
    };
  }
  const { task: base, definitions, added } = metadata;

  const recurring =
    recurrence === null
      ? detachSeries(base, seriesBefore)
      : recurrence && first
        ? changeSeries(base, seriesBefore, recurrence, first)
        : undefined;
  if (recurring === null) return { ...invalid, received };
  const task = recurring?.task ?? base;
  const event = taskEdited(
    before,
    task,
    previous,
    definitions,
    seriesBefore,
    recurring?.series ?? null,
  );
  const refusal = checkResolvedTask(reader, task, before.tags.length);
  if (refusal) return { ...refusal, received: event };
  return {
    kind: "accepted",
    before,
    task,
    event,
    newDefinitions: added,
  };
}
