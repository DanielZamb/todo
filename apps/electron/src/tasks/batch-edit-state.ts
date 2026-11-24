import type { ProfileSnapshot } from "@todo/client-core";
import type {
  BatchEditReport,
  BatchEditRequest,
  BatchEditRow,
} from "@todo/contract";
import type { Task } from "./commands.ts";

export type BatchEditField = keyof BatchEditRequest["changes"];

export type BatchFieldChoice = {
  readonly id: BatchEditField;
  readonly label: string;
  readonly hint: string;
};

export const batchFieldChoices: readonly BatchFieldChoice[] = [
  { id: "priority", label: "Priority", hint: "P1–P4 urgency level" },
  { id: "project_name", label: "Project", hint: "Move to a Project or clear" },
  { id: "tag_names", label: "Tags", hint: "Comma-separated Tag names" },
  { id: "energy", label: "Energy", hint: "1–5 or cleared" },
  { id: "estimate_min", label: "Estimate", hint: "Minutes (> 0) or cleared" },
  { id: "due_at", label: "Due date", hint: "YYYY-MM-DD or cleared" },
  { id: "scheduled_at", label: "Scheduled", hint: "YYYY-MM-DD or cleared" },
  { id: "title", label: "Title", hint: "Single-line Task title" },
  { id: "description", label: "Description", hint: "Task notes or cleared" },
];

export type BatchDraftValue = {
  readonly field: BatchEditField;
  readonly title: string;
  readonly description: string;
  readonly clearDescription: boolean;
  readonly priority: Task["priority"];
  readonly projectName: string;
  readonly tagNamesText: string;
  readonly energy: "1" | "2" | "3" | "4" | "5" | "clear";
  readonly estimateText: string;
  readonly clearEstimate: boolean;
  readonly dueDateText: string;
  readonly clearDueDate: boolean;
  readonly scheduledDateText: string;
  readonly clearScheduledDate: boolean;
};

export const defaultBatchDraft: BatchDraftValue = {
  field: "priority",
  title: "",
  description: "",
  clearDescription: false,
  priority: "P2",
  projectName: "",
  tagNamesText: "",
  energy: "3",
  estimateText: "",
  clearEstimate: false,
  dueDateText: "",
  clearDueDate: false,
  scheduledDateText: "",
  clearScheduledDate: false,
};

export type BatchDrawnState = {
  readonly through: ProfileSnapshot["through"];
  readonly tasks: readonly Task[];
  readonly byId: ReadonlyMap<Task["id"], Task>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly tagNames: ReadonlyMap<string, string>;
};

export type BatchValidation =
  | { readonly ok: true; readonly changes: BatchEditRequest["changes"] }
  | { readonly ok: false; readonly error: string };

export type BatchTouchSummary =
  | {
      readonly valid: true;
      readonly changes: BatchEditRequest["changes"];
      readonly willChange: readonly Task[];
      readonly alreadySet: readonly Task[];
      readonly alreadySetIds: ReadonlySet<Task["id"]>;
      readonly selectedCount: number;
    }
  | {
      readonly valid: false;
      readonly error: string;
      readonly willChange: readonly Task[];
      readonly alreadySet: readonly Task[];
      readonly alreadySetIds: ReadonlySet<Task["id"]>;
      readonly selectedCount: number;
    };

const LIMITS = {
  title: 1_000,
  description: 100_000,
  name: 200,
  tagsPerTask: 100,
  batchItems: 1_000,
} as const;

export function captureBatchDrawn(
  snapshot: ProfileSnapshot,
  orderedIds?: readonly Task["id"][],
): BatchDrawnState {
  const byId = new Map(snapshot.tasks);
  const seen = new Set<Task["id"]>();
  const tasks: Task[] = [];
  if (orderedIds) {
    for (const id of orderedIds) {
      const task = byId.get(id);
      if (!task || seen.has(id)) continue;
      seen.add(id);
      tasks.push(task);
    }
  }
  for (const task of snapshot.tasks.values()) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    tasks.push(task);
  }
  return {
    through: snapshot.through,
    tasks,
    byId,
    projectNames: new Map(
      snapshot.catalog.projects.map((project) => [project.id, project.name]),
    ),
    tagNames: new Map(snapshot.catalog.tags.map((tag) => [tag.id, tag.name])),
  };
}

export function hasBatchSnapshotDrifted(
  drawn: BatchDrawnState,
  live: ProfileSnapshot,
): boolean {
  return (
    drawn.through.generation !== live.through.generation ||
    drawn.through.seq !== live.through.seq
  );
}

export function retainSelectedTaskIds(
  selected: ReadonlySet<Task["id"]>,
  drawn: BatchDrawnState,
): Set<Task["id"]> {
  const next = new Set<Task["id"]>();
  for (const id of selected) {
    if (drawn.byId.has(id)) next.add(id);
  }
  return next;
}

export function parseTagNamesInput(text: string): readonly string[] {
  const parts = text
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(parts)].sort();
}

export function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const millis = Date.parse(value);
  return (
    Number.isFinite(millis) &&
    new Date(millis).toISOString().slice(0, 10) === value
  );
}

export function validateBatchDraft(draft: BatchDraftValue): BatchValidation {
  switch (draft.field) {
    case "title": {
      if (!/\S/u.test(draft.title))
        return { ok: false, error: "Title cannot be blank." };
      if (draft.title.length > LIMITS.title)
        return {
          ok: false,
          error: `Title must be at most ${LIMITS.title} characters.`,
        };
      return { ok: true, changes: { title: draft.title } };
    }
    case "description": {
      if (draft.clearDescription)
        return { ok: true, changes: { description: null } };
      if (draft.description.length > LIMITS.description)
        return {
          ok: false,
          error: `Description must be at most ${LIMITS.description} characters.`,
        };
      return { ok: true, changes: { description: draft.description } };
    }
    case "priority":
      return { ok: true, changes: { priority: draft.priority } };
    case "project_name": {
      const name = draft.projectName.trim();
      if (name.length > LIMITS.name)
        return {
          ok: false,
          error: `Project name must be at most ${LIMITS.name} characters.`,
        };
      return { ok: true, changes: { project_name: name } };
    }
    case "tag_names": {
      const rawParts = draft.tagNamesText
        .split(",")
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean);
      if (rawParts.length > LIMITS.tagsPerTask)
        return {
          ok: false,
          error: `Select at most ${LIMITS.tagsPerTask} Tags.`,
        };
      const tooLong = rawParts.find((part) => part.length > LIMITS.name);
      if (tooLong)
        return {
          ok: false,
          error: `Each Tag name must be at most ${LIMITS.name} characters.`,
        };
      return {
        ok: true,
        changes: { tag_names: [...new Set(rawParts)].sort() },
      };
    }
    case "energy":
      if (draft.energy === "clear")
        return { ok: true, changes: { energy: null } };
      return {
        ok: true,
        changes: { energy: Number(draft.energy) as 1 | 2 | 3 | 4 | 5 },
      };
    case "estimate_min": {
      if (draft.clearEstimate)
        return { ok: true, changes: { estimate_min: null } };
      const trimmed = draft.estimateText.trim();
      if (!/^\d+$/u.test(trimmed))
        return {
          ok: false,
          error: "Enter a whole number of minutes greater than 0, or clear.",
        };
      const minutes = Number(trimmed);
      if (!Number.isSafeInteger(minutes) || minutes <= 0)
        return {
          ok: false,
          error: "Estimate must be a whole number greater than 0.",
        };
      return { ok: true, changes: { estimate_min: minutes } };
    }
    case "due_at": {
      if (draft.clearDueDate) return { ok: true, changes: { due_at: null } };
      const date = draft.dueDateText.trim();
      if (!isValidCalendarDate(date))
        return { ok: false, error: "Enter a YYYY-MM-DD due date, or clear." };
      return {
        ok: true,
        changes: {
          due_at: {
            kind: "date",
            date: date as NonNullable<
              Task["due_at"] & { kind: "date" }
            >["date"],
          },
        },
      };
    }
    case "scheduled_at": {
      if (draft.clearScheduledDate)
        return { ok: true, changes: { scheduled_at: null } };
      const date = draft.scheduledDateText.trim();
      if (!isValidCalendarDate(date))
        return {
          ok: false,
          error: "Enter a YYYY-MM-DD scheduled date, or clear.",
        };
      return {
        ok: true,
        changes: {
          scheduled_at: {
            kind: "date",
            date: date as NonNullable<
              Task["scheduled_at"] & { kind: "date" }
            >["date"],
          },
        },
      };
    }
  }
}

function sameTaskTime(
  current: Task["due_at"],
  next: BatchEditRequest["changes"]["due_at"],
): boolean {
  if (next === undefined) return true;
  if (current === null && next === null) return true;
  if (current === null || next === null) return false;
  if (current.kind !== next.kind) return false;
  if (current.kind === "date" && next.kind === "date")
    return current.date === next.date;
  if (current.kind === "instant" && next.kind === "instant")
    return current.utc === next.utc && current.time_zone === next.time_zone;
  return false;
}

export function taskAlreadyMatchesChange(
  task: Task,
  changes: BatchEditRequest["changes"],
  drawn: BatchDrawnState,
): boolean {
  if ("title" in changes && changes.title !== undefined)
    return task.title === changes.title;
  if ("description" in changes && changes.description !== undefined)
    return task.description === changes.description;
  if ("priority" in changes && changes.priority !== undefined)
    return task.priority === changes.priority;
  if ("project_name" in changes && changes.project_name !== undefined) {
    const currentName =
      task.project_id === null
        ? ""
        : (drawn.projectNames.get(task.project_id) ?? "");
    return (
      currentName.toLowerCase() === changes.project_name.trim().toLowerCase()
    );
  }
  if ("tag_names" in changes && changes.tag_names !== undefined) {
    const currentTags = task.tags
      .map((id) => (drawn.tagNames.get(id) ?? "").trim().toLowerCase())
      .filter(Boolean)
      .sort();
    const nextTags = [...new Set(changes.tag_names)].sort();
    return (
      currentTags.length === nextTags.length &&
      currentTags.every((tag, index) => tag === nextTags[index])
    );
  }
  if ("energy" in changes && changes.energy !== undefined)
    return task.energy === changes.energy;
  if ("estimate_min" in changes && changes.estimate_min !== undefined)
    return task.estimate_min === changes.estimate_min;
  if ("due_at" in changes && changes.due_at !== undefined)
    return sameTaskTime(task.due_at, changes.due_at);
  if ("scheduled_at" in changes && changes.scheduled_at !== undefined)
    return sameTaskTime(task.scheduled_at, changes.scheduled_at);
  return false;
}

export function analyzeBatchTouches(
  drawn: BatchDrawnState,
  selectedIds: ReadonlySet<Task["id"]>,
  draft: BatchDraftValue,
): BatchTouchSummary {
  const selectedTasks = drawn.tasks.filter((task) => selectedIds.has(task.id));
  if (selectedTasks.length === 0) {
    return {
      valid: false,
      error: "Select at least one Task to edit.",
      willChange: [],
      alreadySet: [],
      alreadySetIds: new Set(),
      selectedCount: 0,
    };
  }
  if (selectedTasks.length > LIMITS.batchItems) {
    return {
      valid: false,
      error: `Select at most ${LIMITS.batchItems} Tasks in one request.`,
      willChange: [],
      alreadySet: [],
      alreadySetIds: new Set(),
      selectedCount: selectedTasks.length,
    };
  }
  const validation = validateBatchDraft(draft);
  if (!validation.ok) {
    return {
      valid: false,
      error: validation.error,
      willChange: selectedTasks,
      alreadySet: [],
      alreadySetIds: new Set(),
      selectedCount: selectedTasks.length,
    };
  }
  const willChange: Task[] = [];
  const alreadySet: Task[] = [];
  const alreadySetIds = new Set<Task["id"]>();
  for (const task of selectedTasks) {
    if (taskAlreadyMatchesChange(task, validation.changes, drawn)) {
      alreadySet.push(task);
      alreadySetIds.add(task.id);
    } else {
      willChange.push(task);
    }
  }
  return {
    valid: true,
    changes: validation.changes,
    willChange,
    alreadySet,
    alreadySetIds,
    selectedCount: selectedTasks.length,
  };
}

export function buildBatchEditRequest(
  drawn: BatchDrawnState,
  selectedIds: ReadonlySet<Task["id"]>,
  draft: BatchDraftValue,
  dryRun: boolean,
):
  | { readonly ok: true; readonly request: BatchEditRequest }
  | { readonly ok: false; readonly error: string } {
  const touches = analyzeBatchTouches(drawn, selectedIds, draft);
  if (!touches.valid) return { ok: false, error: touches.error };
  const items = drawn.tasks
    .filter((task) => selectedIds.has(task.id))
    .map((task) => ({
      task_id: task.id,
      // Writes send the Version the person saw in the dialog's drawn snapshot.
      from_version: task.version,
    }));
  return {
    ok: true,
    request: {
      items,
      changes: touches.changes,
      dry_run: dryRun,
    },
  };
}

export function batchReportSummary(report: BatchEditReport): string {
  if (report.dry_run)
    return `Preview: ${report.totals.updated} ready to update, ${report.totals.rejected} rejected.`;
  return `${report.totals.updated} updated, ${report.totals.rejected} rejected.`;
}

export function batchRowsById(
  report: BatchEditReport | undefined,
): ReadonlyMap<Task["id"], BatchEditRow> {
  if (!report) return new Map();
  return new Map(report.items.map((row) => [row.task_id, row]));
}

export function formatTaskMeta(task: Task, drawn: BatchDrawnState): string {
  const parts: string[] = [task.status, task.priority, `v${task.version}`];
  const projectName =
    task.project_id === null
      ? undefined
      : drawn.projectNames.get(task.project_id);
  if (projectName) parts.push(projectName);
  return parts.join(" · ");
}
