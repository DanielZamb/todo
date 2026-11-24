import { existsSync } from "node:fs";
import {
  type ProfileSnapshot,
  seriesRuleForTask,
  taskWithGraphFacts,
} from "@todo/client-core";
import {
  type OpLogEntry,
  SeriesRule,
  TaskRead,
  type TaskWrite,
} from "@todo/contract";
import { Schema } from "effect";
import {
  COMPACT_LIST_FIELDS,
  COMPACT_SHOW_FIELDS,
  type FieldOutputOptions,
  printSelectedJson,
  renderProjectedListMarkdown,
  renderProjectedRecordMarkdown,
  renderProjectedTable,
  type TaskField,
} from "./field-selection.ts";
import { OpLogEntry15 } from "./history-shape.ts";
import {
  type Format,
  generatedAt,
  iso,
  printCompact,
  printJson,
} from "./output.ts";
import {
  AttachmentView15,
  DependencyWarning15,
  Occurrence15,
  OperationPosition15,
  pickInOrder,
  Recurrence15,
  RemainingEnergy15,
  SearchMatch15,
} from "./output-shapes.ts";
import { RemovePrint } from "./remove-shape.ts";

const fields = TaskRead.fields;
const attachmentStatus = { exists: Schema.NullOr(Schema.Boolean) };
const AttachmentView = AttachmentView15(attachmentStatus);
const viewFields = {
  ...pickInOrder(fields, ["depends_on", "blocks", "ready", "blocked"]),
  remaining_energy: Schema.optionalKey(RemainingEnergy15),
  search_matches: Schema.optionalKey(Schema.Array(SearchMatch15)),
  attachments: Schema.Array(AttachmentView),
  external_id: Schema.optionalKey(Schema.String),
  id: fields.id,
  user_id: fields.profile_id,
  version: fields.version,
  title: fields.title,
  recurrence: Schema.optionalKey(Recurrence15),
  series_id: Schema.optionalKey(SeriesRule.fields.id),
  occurrence: Schema.optionalKey(Occurrence15),
  description: Schema.optionalKey(Schema.String),
  status: fields.status,
  project: Schema.optionalKey(Schema.String),
  priority: fields.priority,
  scheduled_at: Schema.optionalKey(Schema.String),
  due_at: Schema.optionalKey(Schema.String),
  energy: Schema.optionalKey(Schema.Number),
  estimate_min: Schema.optionalKey(Schema.Number),
  source: fields.source,
  created_at: Schema.String,
  updated_at: Schema.String,
  completed_at: Schema.optionalKey(Schema.String),
  tags: Schema.optionalKey(Schema.Array(Schema.String)),
};
export const TaskView = Schema.Struct(viewFields);
export const ListTaskView = Schema.Struct({
  ...viewFields,
  attachments: Schema.optionalKey(viewFields.attachments),
});
type TaskView = typeof ListTaskView.Type;
type TaskCut = Pick<ProfileSnapshot, "profile_id" | "catalog" | "series">;
const generated = { generated_at: Schema.String };
const position = {
  operation_position: Schema.optionalKey(OperationPosition15),
};
export const TaskResponse = Schema.Struct({ ...generated, task: TaskView });
export const TaskCommandResponse = Schema.Struct({
  dependency_warnings: Schema.optionalKey(Schema.Array(DependencyWarning15)),
  ...TaskResponse.fields,
  ...position,
});
// What a Task command prints: the same keys, in the same order, with the Task as the List prints it (a sparse receipt
// leaves `attachments` out), so the encode takes the views the CLI builds.
const TaskPrint = Schema.Struct({
  ...TaskCommandResponse.fields,
  task: ListTaskView,
});
export const ListResponse = Schema.Struct({
  ...generated,
  filters: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  tasks: Schema.Array(ListTaskView),
});
export const HistoryResponse = Schema.Struct({
  ...generated,
  entries: Schema.Array(OpLogEntry15),
});
const timestamp = (time: NonNullable<TaskRead["due_at"]>) =>
  time.kind === "date" ? time.date : iso(time.utc);

/**
 * Attachment modes: `record` always lists them (an empty list too), `inspect`
 * also checks the files, `list` lists them only when the row has the field, and
 * `sparse` only when there is at least one, as candidate 15 prints a Task it
 * read from its store without hydrating the list (a Revert's Task, the latest
 * of a refused move, copy or Revert).
 */
export function taskView(
  task: TaskRead,
  cut?: TaskCut,
  attachmentMode: "record" | "inspect" | "list" | "sparse" = "record",
): TaskView {
  const {
    attachments,
    external_id,
    occurrence,
    description,
    project_id,
    scheduled_at,
    due_at,
    energy,
    estimate_min,
    completed_at,
    tags,
    depends_on,
    blocks,
    ready,
    blocked,
    remaining_energy,
    search_matches,
  } = task;
  const catalog = cut?.catalog;
  const project = catalog?.projects.find(({ id }) => id === project_id);
  const series = seriesRuleForTask(task, cut);
  return {
    ...(depends_on !== undefined && { depends_on }),
    ...(blocks !== undefined && { blocks }),
    ...(ready !== undefined && { ready }),
    ...(blocked !== undefined && { blocked }),
    ...(remaining_energy !== undefined && { remaining_energy }),
    ...(search_matches !== undefined && { search_matches }),
    ...((attachmentMode === "sparse"
      ? (attachments?.length ?? 0) > 0
      : attachments !== undefined || attachmentMode !== "list") && {
      attachments: (attachments ?? []).map((attachment) => ({
        ...attachment,
        exists:
          attachment.kind !== "link" && attachmentMode === "inspect"
            ? existsSync(attachment.path)
            : null,
      })),
    }),
    ...(external_id && { external_id }),
    id: task.id,
    user_id: task.profile_id,
    version: task.version,
    title: task.title,
    ...(series && { recurrence: series.recurrence, series_id: series.id }),
    ...(occurrence && { occurrence }),
    ...(description && { description }),
    status: task.status,
    ...(project && { project: project.name }),
    priority: task.priority,
    ...(scheduled_at && { scheduled_at: timestamp(scheduled_at) }),
    ...(due_at && { due_at: timestamp(due_at) }),
    ...(energy !== null && { energy }),
    ...(estimate_min !== null && { estimate_min }),
    source: task.source,
    created_at: iso(task.created_at),
    updated_at: iso(task.updated_at),
    ...(completed_at && { completed_at: iso(completed_at) }),
    ...(catalog &&
      tags.length > 0 && {
        tags: tags
          .map((id) => catalog.tags.find((tag) => tag.id === id)?.name ?? id)
          .sort(),
      }),
  };
}

type Written = TaskRead & {
  readonly operation_position?: TaskWrite["operation_position"];
};

/**
 * True when the cut already holds this write: its copy of the Task has the
 * reply's Version, and when the reply names a position in the cut's generation
 * the cut is at or past it. A generation change is settled by the Version alone.
 */
function reflects(cut: ProfileSnapshot, task: Written) {
  const { operation_position: position } = task;
  return (
    cut.tasks.get(task.id)?.version === task.version &&
    (position === undefined ||
      position.generation !== cut.through.generation ||
      cut.through.seq >= position.seq)
  );
}

/**
 * The Task a write receipt shows, with the graph facts a List row would carry
 * when the receipt's cut holds the write. Without a cut, or with an older or
 * newer one, it stays plain.
 */
export function receiptView(
  task: Written,
  cut?: ProfileSnapshot,
  attachmentMode?: Parameters<typeof taskView>[2],
): TaskView {
  return taskView(
    cut && reflects(cut, task) ? taskWithGraphFacts(cut, task) : task,
    cut,
    attachmentMode,
  );
}

export function dueDay(time: TaskRead["due_at"]) {
  if (!time) return undefined;
  return time.kind === "date"
    ? time.date
    : new Intl.DateTimeFormat("en-CA", {
        timeZone: time.time_zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(time.utc));
}

export function taskLine(view: TaskView, day?: string) {
  return [
    `- [${view.status === "done" ? "x" : " "}] [${view.priority}] ${view.title} (id: ${view.id}, v:${view.version})`,
    ...(view.tags ?? []).map((tag) => `#${tag}`),
    ...(view.project ? [`@${view.project}`] : []),
    ...(day ? [`due:${day}`] : []),
    ...(view.energy !== undefined ? [`energy:${view.energy}`] : []),
    ...(view.estimate_min !== undefined ? [`est:${view.estimate_min}m`] : []),
  ].join(" ");
}

const table = (views: readonly TaskView[]) =>
  `ID\tV\tSTATUS\tPRIO\tTITLE\n${views.map((task) => `${task.id}\t${task.version}\t${task.status}\t${task.priority}\t${task.title}\n`).join("")}`;

export type TaskOutputRow = { readonly view: TaskView; readonly day?: string };

export function taskOutputRows(
  tasks: readonly TaskRead[],
  cut: TaskCut,
): TaskOutputRow[] {
  return tasks.map((task) => {
    const day = dueDay(task.due_at);
    return {
      view: taskView(task, cut, "list"),
      ...(day !== undefined && { day }),
    };
  });
}

export function renderTask(
  view: TaskView,
  format: Format,
  day?: string,
  write?: TaskWrite,
  selection?: FieldOutputOptions<TaskField>,
) {
  if (selection && (selection.fields !== undefined || selection.compact)) {
    const activeFields = selection.fields ?? COMPACT_SHOW_FIELDS;
    if (format === "json") {
      const { dependency_warnings, operation_position } = write ?? {};
      const ProjectedTaskPrint = Schema.Struct({
        ...TaskCommandResponse.fields,
        task: Schema.Struct(
          pickInOrder(ListTaskView.fields, [...activeFields]),
        ),
      });
      return printSelectedJson(
        ProjectedTaskPrint,
        {
          ...(dependency_warnings?.length && { dependency_warnings }),
          generated_at: generatedAt(),
          task: view,
          ...(operation_position && { operation_position }),
        } as never,
        selection.compact,
      );
    }
    if (format === "table") {
      return renderProjectedTable([view], activeFields, selection.compact);
    }
    return renderProjectedRecordMarkdown(
      "Task",
      view,
      activeFields,
      selection.compact,
    );
  }
  if (format === "json") {
    const { dependency_warnings, operation_position } = write ?? {};
    return printJson(TaskPrint, {
      ...(dependency_warnings?.length && { dependency_warnings }),
      generated_at: generatedAt(),
      task: view,
      ...(operation_position && { operation_position }),
    });
  }
  if (format === "table") return table([view]);
  const description = view.description
    ? `\n## Description\n\n${view.description}\n`
    : "";
  const attachments = view.attachments
    ?.map(
      (value) =>
        `- ${value.label ? `[${value.label}] ` : ""}${value.kind === "link" ? value.url : value.path}${value.exists === false ? " (missing file)" : ""} (id: ${value.id})`,
    )
    .join("\n");
  return `# Task\n\n${taskLine(view, day)}\n\n- status: ${view.status}\n- entity_version: 1\n- created_at: ${view.created_at}\n- updated_at: ${view.updated_at}\n${description}${attachments ? `\n## Attachments\n\n${attachments}\n` : ""}`;
}

export function renderList(
  rows: readonly TaskOutputRow[],
  format: Format,
  filters: Record<string, string>,
  selection?: FieldOutputOptions<TaskField>,
) {
  if (selection && (selection.fields !== undefined || selection.compact)) {
    const activeFields = selection.fields ?? COMPACT_LIST_FIELDS;
    const views = rows.map(({ view }) => view);
    if (format === "json") {
      const ProjectedListResponse = Schema.Struct({
        ...generated,
        filters: ListResponse.fields.filters,
        tasks: Schema.Array(
          Schema.Struct(pickInOrder(ListTaskView.fields, [...activeFields])),
        ),
      });
      return printSelectedJson(
        ProjectedListResponse,
        {
          generated_at: generatedAt(),
          ...(Object.keys(filters).length > 0 && { filters }),
          tasks: views,
        } as never,
        selection.compact,
      );
    }
    if (format === "table") {
      return renderProjectedTable(views, activeFields, selection.compact);
    }
    return renderProjectedListMarkdown(
      "Tasks",
      views,
      activeFields,
      selection.compact,
      "_No tasks found._",
    );
  }
  if (format === "table") return table(rows.map(({ view }) => view));
  if (format === "md")
    return `# Tasks\n\n${rows.length ? rows.map(({ view, day }) => taskLine(view, day)).join("\n") : "_No tasks found._"}\n`;
  return printJson(ListResponse, {
    generated_at: generatedAt(),
    ...(Object.keys(filters).length > 0 && { filters }),
    tasks: rows.map(({ view }) => view),
  });
}

export function renderHistory(
  entries: readonly (typeof OpLogEntry.Type)[],
  format: Format,
) {
  if (format === "json")
    return printJson(HistoryResponse, { generated_at: generatedAt(), entries });
  const rows = entries.map(
    ({ seq, event, outcome, from_version, to_version, reason }) => {
      const kind =
        event.kind === "TaskHistoryRedacted"
          ? `${event.original_kind} [redacted]`
          : event.kind === "TaskCreated" && event.copied_from
            ? `TaskCreated (Copied from ${event.copied_from.profile_name} / ${event.copied_from.source_task_id})`
            : event.kind;
      return `${seq}\t${kind}\t${outcome}\t${from_version ?? ""}\t${to_version ?? ""}\t${event.occurred_at}\t${reason ?? ""}\n`;
    },
  );
  return `${format === "md" ? "# History\n\n" : ""}SEQ\tOPERATION\tOUTCOME\tFROM\tTO\tTIME\tREASON\n${rows.join("")}`;
}

export function renderRemove(result: TaskWrite, format: Format) {
  const {
    removed_dependencies = [],
    affected_versions = [],
    dependency_fingerprint = "",
    operation_position,
    confirm_from_version,
    dry_run = false,
    dependency_warnings: _,
    ...task
  } = result;
  if (format !== "json")
    return `${dry_run ? "Dry run\n" : "deleted\n"}${removed_dependencies.map(({ dependent_id, blocker_id }) => `${dependent_id} depended on ${blocker_id}\n`).join("")}`;
  const report = {
    generated_at: generatedAt(),
    task,
    removed_dependencies,
    affected_versions,
    dependency_fingerprint,
    ...(confirm_from_version !== undefined && { confirm_from_version }),
    dry_run,
    status: "deleted" as const,
    ...(operation_position && { operation_position }),
  };
  return operation_position
    ? printJson(RemovePrint, report)
    : printCompact(RemovePrint, report);
}
