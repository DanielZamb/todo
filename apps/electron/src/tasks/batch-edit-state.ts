import type { ProfileSnapshot } from "@todo/client-core";
import type { BatchEditReport, BatchEditRequest } from "@todo/contract";
import {
  type BatchDraftValue,
  type BatchDrawnState,
  type BatchEditField,
  type BatchEditMode,
  batchFieldChoices,
  defaultBatchDraft,
  isValidCalendarDate,
} from "./batch-edit-format.ts";
import type { Task } from "./commands.ts";

export {
  advanceBatchItems,
  type BatchCompactStage,
  type BatchDraftValue,
  type BatchDrawnState,
  type BatchEditField,
  type BatchEditMode,
  type BatchFieldChoice,
  type BatchTaskDiff,
  batchFieldChoices,
  batchReportSummary,
  batchRowOutcomeLabel,
  batchRowsById,
  defaultBatchDraft,
  describeTaskDiffs,
  formatShortCalendarDate,
  formatTaskMeta,
  isValidCalendarDate,
  mergeStepReports,
  parseTagNamesInput,
  type QuickDueDate,
  quickDueDates,
  type TaskFieldDiff,
} from "./batch-edit-format.ts";

export type BatchFormDraft = {
  readonly draft: BatchDraftValue;
  readonly enabledFields: ReadonlySet<BatchEditField>;
};

export function createBatchFormDraft(
  initialField?: BatchEditField,
): BatchFormDraft {
  return {
    draft: { ...defaultBatchDraft, field: initialField ?? "priority" },
    enabledFields: initialField ? new Set([initialField]) : new Set(),
  };
}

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

export function validateBatchField(
  draft: BatchDraftValue,
  field: BatchEditField,
): BatchValidation {
  switch (field) {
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
      if (!trimmed || !/^\d+$/u.test(trimmed))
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

export function validateBatchDraft(draft: BatchDraftValue): BatchValidation {
  return validateBatchField(draft, draft.field);
}

export function activeFieldsForMode(
  mode: BatchEditMode,
  form: BatchFormDraft,
  pickedField: BatchEditField | undefined,
): readonly BatchEditField[] {
  if (mode === "one") {
    return pickedField ? [pickedField] : [];
  }
  return batchFieldChoices
    .map((choice) => choice.id)
    .filter((id) => form.enabledFields.has(id));
}

export function validateFormFields(form: BatchFormDraft):
  | {
      readonly ok: true;
      readonly fieldChanges: readonly {
        readonly field: BatchEditField;
        readonly changes: BatchEditRequest["changes"];
      }[];
      readonly mergedPatch: BatchEditRequest["changes"];
    }
  | { readonly ok: false; readonly error: string } {
  const active = activeFieldsForMode("form", form, undefined);
  if (active.length === 0) {
    return {
      ok: false,
      error: "Choose at least one field to change, or Keep as is.",
    };
  }
  const fieldChanges: {
    readonly field: BatchEditField;
    readonly changes: BatchEditRequest["changes"];
  }[] = [];
  let mergedPatch: BatchEditRequest["changes"] = {};
  for (const field of active) {
    const validated = validateBatchField(form.draft, field);
    if (!validated.ok) return validated;
    fieldChanges.push({ field, changes: validated.changes });
    mergedPatch = { ...mergedPatch, ...validated.changes };
  }
  return { ok: true, fieldChanges, mergedPatch };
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
  const checks: boolean[] = [];
  if ("title" in changes && changes.title !== undefined)
    checks.push(task.title === changes.title);
  if ("description" in changes && changes.description !== undefined)
    checks.push(task.description === changes.description);
  if ("priority" in changes && changes.priority !== undefined)
    checks.push(task.priority === changes.priority);
  if ("project_name" in changes && changes.project_name !== undefined) {
    const currentName =
      task.project_id === null
        ? ""
        : (drawn.projectNames.get(task.project_id) ?? "");
    checks.push(
      currentName.toLowerCase() === changes.project_name.trim().toLowerCase(),
    );
  }
  if ("tag_names" in changes && changes.tag_names !== undefined) {
    const currentTags = task.tags
      .map((id) => (drawn.tagNames.get(id) ?? "").trim().toLowerCase())
      .filter(Boolean)
      .sort();
    const nextTags = [...new Set(changes.tag_names)].sort();
    checks.push(
      currentTags.length === nextTags.length &&
        currentTags.every((tag, index) => tag === nextTags[index]),
    );
  }
  if ("energy" in changes && changes.energy !== undefined)
    checks.push(task.energy === changes.energy);
  if ("estimate_min" in changes && changes.estimate_min !== undefined)
    checks.push(task.estimate_min === changes.estimate_min);
  if ("due_at" in changes && changes.due_at !== undefined)
    checks.push(sameTaskTime(task.due_at, changes.due_at));
  if ("scheduled_at" in changes && changes.scheduled_at !== undefined)
    checks.push(sameTaskTime(task.scheduled_at, changes.scheduled_at));
  return checks.length > 0 && checks.every(Boolean);
}

function splitTouches(
  drawn: BatchDrawnState,
  selectedIds: ReadonlySet<Task["id"]>,
  validate: () => BatchValidation,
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
  const validation = validate();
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

export function analyzeBatchTouches(
  drawn: BatchDrawnState,
  selectedIds: ReadonlySet<Task["id"]>,
  draft: BatchDraftValue,
): BatchTouchSummary {
  return splitTouches(drawn, selectedIds, () => validateBatchDraft(draft));
}

export function analyzeFormTouches(
  drawn: BatchDrawnState,
  selectedIds: ReadonlySet<Task["id"]>,
  form: BatchFormDraft,
): BatchTouchSummary {
  return splitTouches(drawn, selectedIds, () => {
    const validated = validateFormFields(form);
    return validated.ok
      ? { ok: true, changes: validated.mergedPatch }
      : validated;
  });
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
      // Writes send the Version the person saw in the panel's drawn snapshot.
      from_version: task.version,
    }));
  return {
    ok: true,
    request: { items, changes: touches.changes, dry_run: dryRun },
  };
}

export function buildBatchEditRequests(
  drawn: BatchDrawnState,
  selectedIds: ReadonlySet<Task["id"]>,
  mode: BatchEditMode,
  form: BatchFormDraft,
  dryRun: boolean,
):
  | { readonly ok: true; readonly requests: readonly BatchEditRequest[] }
  | { readonly ok: false; readonly error: string } {
  if (mode === "one") {
    const single = buildBatchEditRequest(
      drawn,
      selectedIds,
      form.draft,
      dryRun,
    );
    return single.ok ? { ok: true, requests: [single.request] } : single;
  }
  const selectedTasks = drawn.tasks.filter((task) => selectedIds.has(task.id));
  if (selectedTasks.length === 0) {
    return { ok: false, error: "Select at least one Task to edit." };
  }
  if (selectedTasks.length > LIMITS.batchItems) {
    return {
      ok: false,
      error: `Select at most ${LIMITS.batchItems} Tasks in one request.`,
    };
  }
  const validated = validateFormFields(form);
  if (!validated.ok) return validated;
  const items = selectedTasks.map((task) => ({
    task_id: task.id,
    // Always seed from frozen drawn Version; never read live snapshot.
    from_version: task.version,
  }));
  return {
    ok: true,
    requests: validated.fieldChanges.map(({ changes }) => ({
      items,
      changes,
      dry_run: dryRun,
    })),
  };
}

export function canApplyBatch({
  report,
  canWrite,
  busy,
  unknown,
  applied,
  valid,
  dirtySincePreview,
}: {
  readonly report: BatchEditReport | undefined;
  readonly canWrite: boolean;
  readonly busy: boolean;
  readonly unknown: boolean;
  readonly applied: boolean;
  readonly valid: boolean;
  readonly dirtySincePreview: boolean;
}): boolean {
  return (
    canWrite &&
    !busy &&
    !unknown &&
    !applied &&
    valid &&
    !dirtySincePreview &&
    report !== undefined &&
    report.dry_run === true &&
    report.totals.updated > 0
  );
}
