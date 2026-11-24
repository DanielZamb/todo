import type { InteractionCategory } from "@todo/profiler";
import type { TaskDraft } from "./commands.ts";
import { editInteraction } from "./task-editor-interactions.ts";

export const extendedEditInteraction = {
  project: { inventory_id: "I09", subtype: "editProject" },
  tags: { inventory_id: "I09", subtype: "editTags" },
  dates: { inventory_id: "I09", subtype: "editDates" },
  estimate: { inventory_id: "I09", subtype: "editEstimate" },
  source: { inventory_id: "I09", subtype: "editSource" },
  externalId: { inventory_id: "I09", subtype: "editExternalId" },
  newProject: { inventory_id: "I09", subtype: "newProject" },
  newTag: { inventory_id: "I09", subtype: "newTag" },
  dateChooser: { inventory_id: "I09", subtype: "dateChooser" },
} as const satisfies Record<string, InteractionCategory>;

export const draftProtectionInteraction = {
  navigate: { inventory_id: "I10", subtype: "draftNavigate" },
  save: { inventory_id: "I10", subtype: "draftSave" },
  discard: { inventory_id: "I10", subtype: "draftDiscard" },
  cancel: { inventory_id: "I10", subtype: "draftCancel" },
} as const satisfies Record<string, InteractionCategory>;

export const saveDatesInteraction = {
  inventory_id: "I12",
  subtype: "saveDates",
} as const satisfies InteractionCategory;

export function editCategoryForKey(key: keyof TaskDraft): InteractionCategory {
  switch (key) {
    case "title":
    case "description":
    case "priority":
    case "energy":
      return editInteraction[key];
    case "project_id":
      return extendedEditInteraction.project;
    case "project_name":
      return extendedEditInteraction.newProject;
    case "tags":
      return extendedEditInteraction.tags;
    case "tag_names":
      return extendedEditInteraction.newTag;
    case "due_at":
    case "scheduled_at":
      return extendedEditInteraction.dates;
    case "estimate_min":
      return extendedEditInteraction.estimate;
    case "source":
      return extendedEditInteraction.source;
    case "external_id":
      return extendedEditInteraction.externalId;
  }
}
