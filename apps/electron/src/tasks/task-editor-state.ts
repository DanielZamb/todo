import type { Task, TaskDraft } from "./commands.ts";

export type EditorDraft = { base: Task; values: TaskDraft };

export const compactFieldKeys = [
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
] as const;
export type CompactField = (typeof compactFieldKeys)[number];

export type EditorState = {
  draft: EditorDraft | undefined;
  field: CompactField | null;
  opener: CompactField | null;
};

type ChangeAction = {
  [Key in keyof TaskDraft]: {
    type: "change";
    task: Task;
    key: Key;
    value: TaskDraft[Key];
  };
}[keyof TaskDraft];

export type EditorAction =
  | ChangeAction
  | { type: "open"; field: CompactField }
  | { type: "next"; field: CompactField }
  | { type: "back" }
  | { type: "focusReturned" }
  | { type: "saved" };

export type EditorView =
  | { kind: "wide" }
  | { kind: "overview" }
  | { kind: "field"; field: CompactField };

const draftKeys = ["title", "description", "priority", "energy"] as const;

export function initialEditorState(
  draft: EditorDraft | undefined,
): EditorState {
  return { draft, field: null, opener: null };
}

export function draftValues(task: Task): TaskDraft {
  return {
    title: task.title,
    description: task.description,
    priority: task.priority,
    energy: task.energy,
  };
}

export function editorDirty(draft: EditorDraft | undefined): boolean {
  return (
    draft !== undefined &&
    draftKeys.some((key) => draft.values[key] !== draft.base[key])
  );
}

// Wide shows every group. Compact asks which field to change, then shows
// that field alone. The same state answers both, so a resize keeps the
// draft, the field and the opener.
export function editorView(state: EditorState, compact: boolean): EditorView {
  if (!compact) return { kind: "wide" };
  return state.field === null
    ? { kind: "overview" }
    : { kind: "field", field: state.field };
}

// The overview option that must take focus after Back, once.
export function drillReturnField(
  state: EditorState,
  compact: boolean,
): CompactField | null {
  return compact && state.field === null ? state.opener : null;
}

export function editorReducer(
  state: EditorState,
  action: EditorAction,
): EditorState {
  switch (action.type) {
    case "change":
      return {
        ...state,
        draft: {
          base: state.draft?.base ?? action.task,
          values: {
            ...(state.draft?.values ?? draftValues(action.task)),
            [action.key]: action.value,
          },
        },
      };
    case "open":
      return { ...state, field: action.field, opener: action.field };
    case "next":
      return { ...state, field: action.field };
    case "back":
      return { ...state, field: null };
    case "focusReturned":
      return { ...state, opener: null };
    case "saved":
      return { ...state, draft: undefined };
  }
}

export type FooterState = {
  kind: "pending" | "offline" | "dirty" | "saved";
  text: string;
};

export function footerState({
  busy,
  canWrite,
  dirty,
  version,
}: {
  busy: boolean;
  canWrite: boolean;
  dirty: boolean;
  version: Task["version"];
}): FooterState {
  if (busy) return { kind: "pending", text: "Saving…" };
  if (!canWrite) return { kind: "offline", text: "Read only while offline" };
  if (dirty) return { kind: "dirty", text: "Unsaved changes · ⌘S" };
  return { kind: "saved", text: `Saved · Version ${version}` };
}

// Pressing the checked Energy step again clears it, as candidate 16 does.
// Priority never clears.
export function energyAfterPress(
  current: Task["energy"],
  pressed: number,
): Task["energy"] {
  return current === pressed ? null : pressed;
}
