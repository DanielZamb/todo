import type { ProfileSnapshot } from "@todo/client-core";
import { taskDisplayFields } from "@todo/contract";
import type { IconName } from "../shell/icons.tsx";
import type { Task, TaskDraft } from "./commands.ts";
import type { CompactField } from "./task-editor-state.ts";
import { timeLabel } from "./task-time.ts";

type Catalog = Pick<ProfileSnapshot["catalog"], "projects" | "tags">;

const labels = new Map<string, string>(
  taskDisplayFields.map(({ key, label }) => [key, label]),
);
const label = (key: string) => labels.get(key) ?? key;

// Compact asks one question per option. Each option names the descriptors it
// shows, so a descriptor added to the contract must map to an option here.
const options = {
  title: { label: label("title"), icon: "title", keys: ["title"] },
  description: {
    label: label("description"),
    icon: "description",
    keys: ["description"],
  },
  when: { label: "Dates", icon: "dates", keys: ["due_at", "scheduled_at"] },
  recurrence: {
    label: label("occurrence"),
    icon: "recurrence",
    keys: ["occurrence"],
  },
  priority: { label: label("priority"), icon: "priority", keys: ["priority"] },
  project: { label: label("project_id"), icon: "folder", keys: ["project_id"] },
  tags: { label: label("tags"), icon: "tags", keys: ["tags"] },
  energy: { label: label("energy"), icon: "energy", keys: ["energy"] },
  estimate: {
    label: label("estimate_min"),
    icon: "estimate",
    keys: ["estimate_min"],
  },
  external_id: {
    label: label("external_id"),
    icon: "hidden",
    keys: ["external_id"],
  },
  attachments: {
    label: label("attachments"),
    icon: "attachment",
    keys: ["attachments"],
  },
  // Sections of the detail panel that are no descriptor of the Task: Wide draws them as tabs, Compact as drill rows
  // (Dependencies as a view of the editor, History as the full History view).
  dependencies: { label: "Dependencies", icon: "network", keys: [] },
  history: { label: "History", icon: "history", keys: [] },
} as const satisfies Record<
  CompactField,
  { label: string; icon: IconName; keys: readonly string[] }
>;

// The fields the renderer can write today. Every other option opens read only.
// Recurrence writes through the Series dialog (Create, Save and Skip), and Attachments writes through the Attachments panel.
export const writableFields: ReadonlySet<CompactField> = new Set([
  "title",
  "description",
  "when",
  "recurrence",
  "priority",
  "project",
  "tags",
  "energy",
  "estimate",
  "external_id",
  "attachments",
]);

export const compactOptions = (Object.keys(options) as CompactField[]).map(
  (key) => ({ key, ...options[key] }),
);

// An empty External id is not drawn: it has no value to show and no write here.
export function compactOptionsFor(task: Pick<Task, "external_id">) {
  return compactOptions.filter(
    ({ key }) => key !== "external_id" || Boolean(task.external_id),
  );
}

export const compactFieldOf = new Map<string, CompactField>(
  compactOptions.flatMap(({ key, keys }) =>
    keys.map((descriptor) => [descriptor, key] as const),
  ),
);

// The sections that are not a field of the Task. The editor never writes them, and History opens its own view.
export const sectionFields: ReadonlySet<CompactField> = new Set([
  "dependencies",
  "history",
]);

// The drilled view that is a section, not a field: Compact gives it candidate 16's header (the Task's title as the way
// back, the section's name, the menu) instead of the field chips.
export const drilledSection = (compact: boolean, field: CompactField | null) =>
  compact && field !== null && sectionFields.has(field) ? field : null;

// What that header says: the way back is named for the Task (its title is drawn beside the arrow) and the section is
// named on the right.
export function sectionHeading(
  compact: boolean,
  field: CompactField | null,
  title: string,
) {
  const section = drilledSection(compact, field);
  if (section === null) return null;
  return {
    section,
    backLabel: "Back to Task",
    backTitle: title,
    name: compactOptions.find(({ key }) => key === section)?.label ?? section,
  };
}

// History is not a view of the editor: its row opens the full History view, and Back returns to the row.
export const opensHistoryView = (field: CompactField) => field === "history";

export function compactSummary(
  field: CompactField,
  task: Task,
  values: TaskDraft,
  catalog: Catalog,
  time: Parameters<typeof timeLabel>[1] = {},
  relations = 0,
): string {
  switch (field) {
    case "title":
      return values.title || "Empty";
    case "description":
      return values.description?.split("\n")[0] || "Empty";
    case "when": {
      const due = values.due_at !== undefined ? values.due_at : task.due_at;
      const scheduled =
        values.scheduled_at !== undefined
          ? values.scheduled_at
          : task.scheduled_at;
      return due
        ? `Due ${timeLabel(due, time)}`
        : scheduled
          ? timeLabel(scheduled, time)
          : "No dates";
    }
    case "recurrence":
      return task.occurrence ? "Series" : "Once";
    case "priority":
      return values.priority;
    case "project": {
      if (values.project_name && values.project_name.trim() !== "") {
        return values.project_name.trim();
      }
      const projectId =
        values.project_id !== undefined ? values.project_id : task.project_id;
      return projectId === null
        ? "No Project"
        : (catalog.projects.find(({ id }) => id === projectId)?.name ??
            projectId);
    }
    case "tags": {
      const tagIds = values.tags !== undefined ? values.tags : task.tags;
      const named = values.tag_names ?? [];
      const labels = [
        ...tagIds.map(
          (id) => `#${catalog.tags.find((tag) => tag.id === id)?.name ?? id}`,
        ),
        ...named.map((name) => `#${name}`),
      ];
      return labels.join(" ") || "None";
    }
    case "energy":
      return values.energy === null ? "None" : String(values.energy);
    case "estimate": {
      const estimate =
        values.estimate_min !== undefined
          ? values.estimate_min
          : task.estimate_min;
      return estimate === null ? "None" : `${estimate} min`;
    }
    case "external_id": {
      const externalId =
        values.external_id !== undefined
          ? values.external_id
          : task.external_id;
      return externalId ? "Hidden" : "None";
    }
    case "attachments":
      return task.attachments?.length
        ? `${task.attachments.length} attached`
        : "None";
    case "dependencies":
      return relations > 0 ? String(relations) : "None";
    case "history":
      return "";
  }
}
