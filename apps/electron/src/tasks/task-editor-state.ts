import type { Task, TaskDraft } from "./commands.ts";
import {
  type ConflictReference,
  type ConflictRule,
  conflictFields,
} from "./conflict-guard.ts";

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
  // After "Start from Version N": the earlier draft, kept read only until the next Save.
  reference?: ConflictReference | undefined;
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
  | { type: "restart"; latest: Task; reference: ConflictReference }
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

// Start from Version N: the latest accepted Task becomes the form's base and values, and the
// draft it replaces (its fields against the Task it was made on) becomes the read-only
// reference. It only builds the action; nothing here, and nothing the action does, sends.
export function restartAction({
  latest,
  earlier,
  values,
  rule,
}: {
  latest: Task;
  // The Task the replaced draft was made on.
  earlier: Task;
  values: TaskDraft;
  rule?: ConflictRule | undefined;
}): EditorAction {
  return {
    type: "restart",
    latest,
    reference: {
      version: latest.version,
      fields: conflictFields(earlier, values, latest),
      rule,
    },
  };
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
      return { ...state, field: action.field, opener: action.field };
    case "back":
      return { ...state, field: null };
    case "focusReturned":
      return { ...state, opener: null };
    case "restart":
      return {
        ...state,
        draft: { base: action.latest, values: draftValues(action.latest) },
        reference: action.reference,
      };
    case "saved":
      return { ...state, draft: undefined, reference: undefined };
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
