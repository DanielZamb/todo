import type { SeriesRecurrence, Task, TaskDraft } from "./commands.ts";
import type { SeriesDraft } from "./series-dialog-state.ts";

// The Series dialog's draft, parked with the Task: the rule draft and the rule it started from (the Version it was
// based on is the EditorDraft's own `base`, so a parked rule and parked fields always share one).
export type ParkedRule = {
  draft: SeriesDraft;
  openedOn: SeriesRecurrence | undefined;
};
export type EditorDraft = {
  base: Task;
  values: TaskDraft;
  rule?: ParkedRule;
};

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
  // The Series dialog closed on a draft the conflict kept (or reopened from one and changed it): park its rule with the
  // Task, on the draft's own base, or take it away. `base` is the Task the dialog opened on.
  | { type: "park"; base: Task; rule: ParkedRule | undefined }
  // Everything the draft held was written (a Save Series, or a resolution in the Series dialog).
  | { type: "saved" }
  // The fields were written; a parked rule was not, and stays.
  | { type: "savedFields" };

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

export function fieldsDirty(draft: EditorDraft | undefined): boolean {
  return (
    draft !== undefined &&
    draftKeys.some((key) => draft.values[key] !== draft.base[key])
  );
}

// A parked rule is an unsent change like an edited field: the footer says Unsaved changes, never Saved.
export function editorDirty(draft: EditorDraft | undefined): boolean {
  return (
    draft !== undefined && (draft.rule !== undefined || fieldsDirty(draft))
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
      return { ...state, field: action.field, opener: action.field };
    case "back":
      return { ...state, field: null };
    case "focusReturned":
      return { ...state, opener: null };
    case "park": {
      const { draft } = state;
      if (action.rule === undefined) {
        // Only the rule goes; fields the person edited stay.
        return draft && fieldsDirty(draft)
          ? { ...state, draft: { base: draft.base, values: draft.values } }
          : { ...state, draft: undefined };
      }
      const base = draft?.base ?? action.base;
      return {
        ...state,
        draft: {
          base,
          values: draft?.values ?? draftValues(base),
          rule: action.rule,
        },
      };
    }
    case "saved":
      return { ...state, draft: undefined };
    case "savedFields": {
      const { draft } = state;
      return draft?.rule
        ? {
            ...state,
            draft: {
              base: draft.base,
              values: draftValues(draft.base),
              rule: draft.rule,
            },
          }
        : { ...state, draft: undefined };
    }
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
// Priority never clears. The group reports a change to another step and a
// click reports the press, so each answers only its own case: one press is
// one edit even if the group also reports the checked step again.
export function energyFromChange(
  current: Task["energy"],
  next: string | null,
): number | undefined {
  if (next === null) return undefined;
  const energy = Number(next);
  return energy === current ? undefined : energy;
}

export function energyFromClick(
  current: Task["energy"],
  pressed: number,
): null | undefined {
  return pressed === current ? null : undefined;
}

// What the Task actions menu offers. Status changes would lose an open draft,
// so they wait while it is dirty; Discard drops the draft (candidate 16 has
// no discard control: closing keeps the draft and only editing the fields
// back to the saved values drops it). With nothing to discard, the menu
// waits while the Task is busy, offline or in conflict.
export function taskActionsState({
  busy,
  unknown,
  conflict,
  canWrite,
  dirty,
}: {
  busy: boolean;
  unknown: boolean;
  conflict: boolean;
  canWrite: boolean;
  dirty: boolean;
}) {
  return {
    triggerDisabled: busy || unknown || (!dirty && (conflict || !canWrite)),
    transitionsDisabled: dirty || !canWrite,
    canDiscard: dirty && !busy,
  };
}

// The editor's shortcuts hold anywhere inside it, including the footer.
export function focusWithin(
  root: { contains(node: Node | null): boolean } | null,
  active: Node | null,
): boolean {
  return Boolean(root?.contains(active));
}

// Closing with Back parks the draft for that Task. Closing without one, which
// is what Discard and Escape do, drops whatever was parked.
export function parkedAfterClose(
  parked: ReadonlyMap<Task["id"], EditorDraft>,
  task: Task["id"],
  draft: EditorDraft | undefined,
): ReadonlyMap<Task["id"], EditorDraft> {
  if (!draft && !parked.has(task)) return parked;
  const next = new Map(parked);
  if (draft) next.set(task, draft);
  else next.delete(task);
  return next;
}

export type EscapeAction = "close-menu" | "leave-field" | "close-editor";

// Escape belongs to the open Task actions menu first, whatever the timing: the
// menu is part of the editor, so the editor's shortcut also hears the key while
// focus is still on the trigger and the menu has not seen it. Only with the menu
// closed does Escape leave a drilled field, or close the editor.
export function escapeAction({
  menuOpen,
  view,
}: {
  menuOpen: boolean;
  view: EditorView;
}): EscapeAction {
  if (menuOpen) return "close-menu";
  return view.kind === "field" ? "leave-field" : "close-editor";
}

export type CloseTrigger = "back" | "escape" | "discard";
export type CloseRequest =
  | { via: "back"; draft: EditorDraft | undefined }
  | { via: "dismiss" };

// Closing never drops a draft silently: Back and Escape park it, as candidate 16's
// close does (renderer.tsx:318-326, STATES.md:14). Discard changes is the one
// explicit drop, and it goes through dismiss, which also forgets a parked draft.
export function closeRequest(
  trigger: CloseTrigger,
  draft: EditorDraft | undefined,
  dirty: boolean,
): CloseRequest {
  return trigger === "discard"
    ? { via: "dismiss" }
    : { via: "back", draft: dirty ? draft : undefined };
}
