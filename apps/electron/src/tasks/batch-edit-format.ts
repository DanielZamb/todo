import type { ProfileSnapshot } from "@todo/client-core";
import type {
  BatchEditReport,
  BatchEditRequest,
  BatchEditRow,
} from "@todo/contract";
import type { Task } from "./commands.ts";

export type BatchEditField = keyof BatchEditRequest["changes"];
export type BatchEditMode = "one" | "form";
export type BatchCompactStage = "select" | "edit";

export type BatchFieldChoice = {
  readonly id: BatchEditField;
  readonly label: string;
  readonly shortLabel: string;
  readonly hint: string;
};

export const batchFieldChoices: readonly BatchFieldChoice[] = [
  {
    id: "priority",
    label: "Priority",
    shortLabel: "Priority",
    hint: "P1–P4 urgency level",
  },
  {
    id: "energy",
    label: "Energy",
    shortLabel: "Energy",
    hint: "1–5 or cleared",
  },
  {
    id: "project_name",
    label: "Project",
    shortLabel: "Project",
    hint: "Move to a Project or clear",
  },
  {
    id: "tag_names",
    label: "Tags",
    shortLabel: "Tags",
    hint: "Replace Tag names",
  },
  {
    id: "due_at",
    label: "Due date",
    shortLabel: "Due",
    hint: "YYYY-MM-DD or cleared",
  },
  {
    id: "scheduled_at",
    label: "Scheduled",
    shortLabel: "Scheduled",
    hint: "YYYY-MM-DD or cleared",
  },
  {
    id: "estimate_min",
    label: "Estimate",
    shortLabel: "Estimate",
    hint: "Minutes (> 0) or cleared",
  },
  {
    id: "title",
    label: "Title",
    shortLabel: "Title",
    hint: "Single-line Task title",
  },
  {
    id: "description",
    label: "Description",
    shortLabel: "Description",
    hint: "Task notes or cleared",
  },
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

export type TaskFieldDiff = {
  readonly field: BatchEditField;
  readonly label: string;
  readonly before: string;
  readonly after: string;
  readonly changed: boolean;
};

export type BatchTaskDiff = {
  readonly task: Task;
  readonly diffs: readonly TaskFieldDiff[];
  readonly changed: boolean;
};

export type QuickDueDate = {
  readonly id: string;
  readonly label: string;
  readonly date: string;
  readonly shortLabel: string;
};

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

const shortDateFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function addUtcDays(dayIso: string, delta: number): string {
  const date = new Date(`${dayIso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

export function formatShortCalendarDate(dayIso: string): string {
  if (!isValidCalendarDate(dayIso)) return dayIso || "No date";
  return shortDateFmt.format(new Date(`${dayIso}T12:00:00Z`));
}

export function quickDueDates(todayDay: string): readonly QuickDueDate[] {
  const baseDay = isValidCalendarDate(todayDay) ? todayDay : "2026-01-01";
  const weekday = new Date(`${baseDay}T12:00:00Z`).getUTCDay();
  const daysToFriday = (5 - weekday + 7) % 7 || 7;
  const daysToMonday = (1 - weekday + 7) % 7 || 7;
  const specs: readonly [string, string, number][] = [
    ["today", "Today", 0],
    ["tomorrow", "Tomorrow", 1],
    ["friday", daysToFriday <= 4 ? "This Friday" : "Next Friday", daysToFriday],
    ["monday", "Next Monday", daysToMonday],
    ["week", "+7 days", 7],
  ];
  return specs.map(([id, label, offset]) => {
    const date = addUtcDays(baseDay, offset);
    return {
      id,
      label,
      date,
      shortLabel: formatShortCalendarDate(date),
    };
  });
}

function formatCurrentValue(
  task: Task,
  field: BatchEditField,
  drawn: BatchDrawnState,
): string {
  switch (field) {
    case "priority":
      return task.priority;
    case "project_name":
      return task.project_id === null
        ? "No Project"
        : (drawn.projectNames.get(task.project_id) ?? "No Project");
    case "tag_names":
      return (
        task.tags.map((id) => `#${drawn.tagNames.get(id) ?? id}`).join(" ") ||
        "None"
      );
    case "due_at":
    case "scheduled_at": {
      const time = task[field];
      if (!time) return "None";
      return formatShortCalendarDate(
        time.kind === "date" ? time.date : time.utc.slice(0, 10),
      );
    }
    case "energy":
      return task.energy === null ? "None" : `${task.energy}`;
    case "estimate_min":
      return task.estimate_min === null ? "None" : `${task.estimate_min} min`;
    case "title":
      return task.title;
    case "description":
      return task.description ? task.description : "None";
  }
}

function formatProposedValue(
  draft: BatchDraftValue,
  field: BatchEditField,
): string {
  switch (field) {
    case "priority":
      return draft.priority;
    case "project_name":
      return draft.projectName.trim() || "No Project";
    case "tag_names": {
      const parsed = parseTagNamesInput(draft.tagNamesText);
      return parsed.map((tag) => `#${tag}`).join(" ") || "None";
    }
    case "due_at":
      return draft.clearDueDate || !draft.dueDateText.trim()
        ? "None"
        : formatShortCalendarDate(draft.dueDateText.trim());
    case "scheduled_at":
      return draft.clearScheduledDate || !draft.scheduledDateText.trim()
        ? "None"
        : formatShortCalendarDate(draft.scheduledDateText.trim());
    case "energy":
      return draft.energy === "clear" ? "None" : draft.energy;
    case "estimate_min":
      return draft.clearEstimate || !draft.estimateText.trim()
        ? "None"
        : `${draft.estimateText.trim()} min`;
    case "title":
      return draft.title.trim() || "(Blank)";
    case "description":
      return draft.clearDescription || !draft.description
        ? "None"
        : draft.description;
  }
}

export function describeTaskDiffs(
  tasks: readonly Task[],
  activeFields: readonly BatchEditField[],
  draft: BatchDraftValue,
  drawn: BatchDrawnState,
): readonly BatchTaskDiff[] {
  return tasks.map((task) => {
    const diffs = activeFields.map((field) => {
      const choice = batchFieldChoices.find((entry) => entry.id === field);
      const before = formatCurrentValue(task, field, drawn);
      const after = formatProposedValue(draft, field);
      return {
        field,
        label: choice?.shortLabel ?? field,
        before,
        after,
        changed: before !== after,
      };
    });
    return {
      task,
      diffs,
      changed: diffs.some((entry) => entry.changed),
    };
  });
}

export function batchReportSummary(report: BatchEditReport): string {
  if (report.dry_run)
    return `Preview: ${report.totals.updated} ready to update, ${report.totals.rejected} rejected.`;
  if (report.totals.rejected > 0) {
    return `Updated ${report.totals.updated}, ${report.totals.rejected} could not be applied.`;
  }
  return `${report.totals.updated} updated, ${report.totals.rejected} rejected.`;
}

export function batchRowOutcomeLabel(
  row: BatchEditRow,
  dryRun: boolean,
): string {
  if (row.outcome === "updated") {
    return dryRun
      ? `Ready (v${row.from_version})`
      : `Updated (v${row.current_version ?? row.from_version})`;
  }
  if (row.error.code === "occ_conflict") {
    return row.current_version === null
      ? "Conflict · Reload Tasks"
      : `Conflict (v${row.current_version}) · Reload`;
  }
  return row.error.message.replace(/^error \d+\s*-\s*/iu, "");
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

export function mergeStepReports(
  previous: BatchEditReport | undefined,
  next: BatchEditReport,
  dryRun: boolean,
): BatchEditReport {
  if (!previous) return next;
  const byId = new Map<Task["id"], BatchEditRow>();
  for (const row of previous.items) byId.set(row.task_id, row);
  for (const row of next.items) {
    const prior = byId.get(row.task_id);
    if (dryRun && prior?.outcome === "rejected" && row.outcome === "updated") {
      continue;
    }
    if (!dryRun && prior?.outcome === "updated" && row.outcome === "rejected") {
      const prefix = "Earlier field changes saved; later step failed: ";
      const message = row.error.message.startsWith(prefix)
        ? row.error.message
        : `${prefix}${row.error.message}`;
      byId.set(row.task_id, {
        ...row,
        error: { ...row.error, message },
      });
      continue;
    }
    byId.set(row.task_id, row);
  }
  const items = [...byId.values()];
  const updated = items.filter((row) => row.outcome === "updated").length;
  const rejected = items.length - updated;
  return {
    ...next,
    dry_run: dryRun,
    items,
    totals: { updated, rejected },
  };
}

export function advanceBatchItems(
  requests: readonly BatchEditRequest[],
  stepIndex: number,
  report: BatchEditReport,
  dryRun: boolean,
): BatchEditRequest | undefined {
  const next = requests[stepIndex];
  if (!next) return undefined;
  if (dryRun) {
    const rejectedIds = new Set(
      report.items
        .filter((row) => row.outcome === "rejected")
        .map((row) => row.task_id),
    );
    const items = next.items.filter((item) => !rejectedIds.has(item.task_id));
    if (items.length === 0) return undefined;
    return { ...next, items, dry_run: true };
  }
  const updatedRows = new Map(
    report.items
      .filter((row) => row.outcome === "updated")
      .map((row) => [row.task_id, row.current_version ?? row.from_version]),
  );
  const items = next.items
    .filter((item) => updatedRows.has(item.task_id))
    .map((item) => ({
      task_id: item.task_id,
      from_version: updatedRows.get(item.task_id) ?? item.from_version,
    }));
  if (items.length === 0) return undefined;
  return { ...next, items, dry_run: false };
}
