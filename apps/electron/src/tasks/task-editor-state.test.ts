import { expect, it } from "@effect/vitest";
import { ruleDraft } from "@todo/client-core";
import type { TaskDraft } from "./commands.ts";
import {
  closeRequest,
  draftValues,
  drillReturnField,
  type EditorAction,
  editorDirty,
  editorReducer,
  editorView,
  energyFromChange,
  energyFromClick,
  escapeAction,
  fieldPart,
  focusWithin,
  footerState,
  hasFieldPart,
  initialEditorState,
  parkedAfterClose,
  taskActionsState,
} from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";

const task = fixtureTask();
const run = (actions: readonly EditorAction[]) =>
  actions.reduce(editorReducer, initialEditorState(undefined));
const change = <Key extends keyof TaskDraft>(
  key: Key,
  value: TaskDraft[Key],
  from = task,
) => ({ type: "change", task: from, key, value }) as EditorAction;

it("keeps one draft through overview, field, next field, Back and a resize", () => {
  const state = run([
    change("title", "Prepare launch notes for the pilot group"),
    { type: "open", field: "title" },
    change("priority", "P2"),
    { type: "next", field: "priority" },
  ]);
  expect(editorView(state, true)).toEqual({ kind: "field", field: "priority" });
  expect(editorView(state, false)).toEqual({ kind: "wide" });
  expect(editorView(state, true)).toEqual({ kind: "field", field: "priority" });

  const back = editorReducer(state, { type: "back" });
  expect(editorView(back, true)).toEqual({ kind: "overview" });
  expect(back.draft).toEqual({
    base: task,
    values: {
      title: "Prepare launch notes for the pilot group",
      description: "Summarize the three headline changes.",
      priority: "P2",
      energy: 4,
    },
  });
});

it("returns focus to the last field visited, once, in Compact only", () => {
  let state = run([
    { type: "open", field: "title" },
    { type: "next", field: "priority" },
    { type: "next", field: "energy" },
  ]);
  expect(drillReturnField(state, true)).toBeNull();

  state = editorReducer(state, { type: "back" });
  expect(drillReturnField(state, true)).toBe("energy");
  expect(drillReturnField(state, false)).toBeNull();

  state = editorReducer(state, { type: "focusReturned" });
  expect(drillReturnField(state, true)).toBeNull();
});

it("keeps the Version the draft started from", () => {
  const newer = fixtureTask({ version: 3 as typeof task.version });
  const state = run([
    change("title", "First"),
    change("energy", 2, newer),
    change("priority", "P4", newer),
  ]);
  expect(state.draft?.base.version).toBe(2);
  expect(state.draft?.values).toEqual({
    title: "First",
    description: "Summarize the three headline changes.",
    priority: "P4",
    energy: 2,
  });
});

it("drops the draft on save and keeps the drill", () => {
  const state = run([
    { type: "open", field: "energy" },
    change("energy", 5),
    { type: "saved" },
  ]);
  expect(state.draft).toBeUndefined();
  expect(editorView(state, true)).toEqual({ kind: "field", field: "energy" });
});

it("is dirty only while a draft value differs from its base Task", () => {
  expect(editorDirty(undefined)).toBe(false);
  const draft = (key: keyof TaskDraft, value: never) =>
    run([change(key, value)]).draft;
  expect(editorDirty(draft("title", "Other" as never))).toBe(true);
  expect(editorDirty(draft("description", null as never))).toBe(true);
  expect(editorDirty(draft("priority", "P2" as never))).toBe(true);
  expect(editorDirty(draft("energy", null as never))).toBe(true);
  expect(editorDirty(run([change("priority", "P1")]).draft)).toBe(false);
  expect(
    editorDirty(run([change("energy", 2), change("energy", 4)]).draft),
  ).toBe(false);
});

// What one press does to a draft, whether or not the group also reports the
// checked step again: each event answers only its own case.
function edits(
  current: number | null,
  events: readonly ({ change: string | null } | { click: number })[],
) {
  return events.flatMap((event) => {
    const edit =
      "change" in event
        ? energyFromChange(current, event.change)
        : energyFromClick(current, event.click);
    return edit === undefined ? [] : [edit];
  });
}

it("clears Energy with exactly one edit when its checked step is pressed", () => {
  expect(edits(4, [{ click: 4 }])).toEqual([null]);
  expect(edits(4, [{ change: "4" }, { click: 4 }])).toEqual([null]);
  expect(edits(4, [{ click: 4 }, { change: "4" }])).toEqual([null]);
});

it("sets Energy with exactly one edit when another step is pressed", () => {
  expect(edits(4, [{ change: "2" }, { click: 2 }])).toEqual([2]);
  expect(edits(null, [{ change: "3" }, { click: 3 }])).toEqual([3]);
  expect(edits(4, [{ change: "5" }])).toEqual([5]);
});

it("ignores an empty group change", () => {
  expect(edits(4, [{ change: null }])).toEqual([]);
});

it("says pending, offline, unsaved or saved with the Version", () => {
  const version = task.version;
  expect(
    footerState({ busy: true, canWrite: false, dirty: true, version }),
  ).toEqual({ kind: "pending", text: "Saving…" });
  expect(
    footerState({ busy: false, canWrite: false, dirty: true, version }),
  ).toEqual({ kind: "offline", text: "Read only while offline" });
  expect(
    footerState({ busy: false, canWrite: true, dirty: true, version }),
  ).toEqual({ kind: "dirty", text: "Unsaved changes · ⌘S" });
  expect(
    footerState({ busy: false, canWrite: true, dirty: false, version }),
  ).toEqual({ kind: "saved", text: "Saved · Version 2" });
});

const menu = (overrides: Partial<Parameters<typeof taskActionsState>[0]>) =>
  taskActionsState({
    busy: false,
    unknown: false,
    conflict: false,
    canWrite: true,
    dirty: false,
    ...overrides,
  });

it("offers Discard only while dirty and keeps status changes for a clean Task", () => {
  expect(menu({})).toEqual({
    triggerDisabled: false,
    transitionsDisabled: false,
    canDiscard: false,
  });
  expect(menu({ dirty: true })).toEqual({
    triggerDisabled: false,
    transitionsDisabled: true,
    canDiscard: true,
  });
});

it("waits while busy or unknown, and lets a dirty draft be discarded offline or in conflict", () => {
  expect(menu({ busy: true, dirty: true })).toEqual({
    triggerDisabled: true,
    transitionsDisabled: true,
    canDiscard: false,
  });
  expect(menu({ unknown: true }).triggerDisabled).toBe(true);
  expect(menu({ conflict: true }).triggerDisabled).toBe(true);
  expect(menu({ canWrite: false }).triggerDisabled).toBe(true);
  expect(menu({ conflict: true, dirty: true })).toEqual({
    triggerDisabled: false,
    transitionsDisabled: true,
    canDiscard: true,
  });
  expect(menu({ canWrite: false, dirty: true }).canDiscard).toBe(true);
});

it("holds the editor's shortcuts anywhere inside it, footer included", () => {
  const footer = {} as Node;
  const outside = {} as Node;
  const root = { contains: (node: Node | null) => node === footer };
  expect(focusWithin(root, footer)).toBe(true);
  expect(focusWithin(root, outside)).toBe(false);
  expect(focusWithin(root, null)).toBe(false);
  expect(focusWithin(null, footer)).toBe(false);
});

it("drops a parked draft when closed without one, and parks it when closed with one", () => {
  const draft = { base: task, values: draftValues(task) };
  const parked = new Map([[task.id, draft]]);
  expect(parkedAfterClose(parked, task.id, undefined).has(task.id)).toBe(false);
  expect(parkedAfterClose(new Map(), task.id, draft).get(task.id)).toBe(draft);
  expect(parkedAfterClose(parked, task.id, draft).get(task.id)).toBe(draft);
  const empty = new Map();
  expect(parkedAfterClose(empty, task.id, undefined)).toBe(empty);
});

it("parks a dirty draft on Back and on Escape through the host's back", () => {
  const draft = { base: task, values: draftValues(task) };
  expect(closeRequest("back", draft, true)).toEqual({ via: "back", draft });
  expect(closeRequest("escape", draft, true)).toEqual({ via: "back", draft });
});

it("drops the draft only on Discard, through dismiss", () => {
  const draft = { base: task, values: draftValues(task) };
  expect(closeRequest("discard", draft, true)).toEqual({ via: "dismiss" });
});

it("has nothing to park when the editor is clean", () => {
  const draft = { base: task, values: draftValues(task) };
  for (const trigger of ["back", "escape"] as const)
    expect(closeRequest(trigger, draft, false)).toEqual({
      via: "back",
      draft: undefined,
    });
  expect(closeRequest("escape", undefined, true)).toEqual({
    via: "back",
    draft: undefined,
  });
});

it("gives Escape to the open Task actions menu before the drill or the editor", () => {
  const table = [
    [true, { kind: "wide" }, "close-menu"],
    [true, { kind: "overview" }, "close-menu"],
    [true, { kind: "field", field: "title" }, "close-menu"],
    [false, { kind: "wide" }, "close-editor"],
    [false, { kind: "overview" }, "close-editor"],
    [false, { kind: "field", field: "title" }, "leave-field"],
  ] as const;
  for (const [menuOpen, view, expected] of table)
    expect(escapeAction({ menuOpen, view })).toBe(expected);
});

// A Series rule draft the dialog parked: Tue added to Mon Wed Fri Sun, based on the Task the dialog opened on.
const parkedAt = (base: ReturnType<typeof fixtureTask>) =>
  ({
    draft: {
      rule: ruleDraft("FREQ=WEEKLY;BYDAY=MO,TU,WE,FR,SU"),
      start: { kind: "date", date: "2026-11-23" },
    },
    openedOn: {
      dtstart: { kind: "date", date: "2026-11-23" },
      rrule: "FREQ=WEEKLY;BYDAY=MO,WE,FR,SU",
      exdate: [],
    },
    base,
  }) as never;
const v1 = fixtureTask({ version: 1 as never });
const v3 = fixtureTask({ version: 3 as never });
const park = (base = v1) =>
  ({ type: "park", rule: parkedAt(base) }) as EditorAction;
const unpark = { type: "park", rule: undefined } as EditorAction;
const longTitle = "Prepare launch notes for the pilot group";

it("parks a Series rule draft with the Task: it makes the editor dirty, so the footer says Unsaved, never Saved", () => {
  const state = run([park()]);
  expect(state.draft?.rule?.base).toBe(v1);
  expect(editorDirty(state.draft)).toBe(true);
  // No field differs, and the footer still reads Unsaved changes for the rule.
  expect(
    footerState({
      busy: false,
      canWrite: true,
      dirty: editorDirty(state.draft),
      version: v1.version,
    }),
  ).toEqual({ kind: "dirty", text: "Unsaved changes · ⌘S" });
  // A rule parked alone is not a field part: the editor shows the Task as it is.
  expect(hasFieldPart(state.draft)).toBe(false);
  expect(fieldPart(state.draft)).toBeUndefined();
  expect(editorDirty({ base: v1, values: draftValues(v1) })).toBe(false);
});

it("keeps each parked part on the Version it was based on: fields parked, then a rule parked on the same base, and both survive Back and the reopen", () => {
  const state = run([change("title", longTitle, v1), park(v1)]);
  expect(state.draft?.base.version).toBe(1);
  expect(state.draft?.values.title).toBe(longTitle);
  expect(state.draft?.rule?.base.version).toBe(1);
  expect(hasFieldPart(state.draft)).toBe(true);
  const request = closeRequest("back", state.draft, editorDirty(state.draft));
  expect(request).toEqual({ via: "back", draft: state.draft });
  const reopened = initialEditorState(
    parkedAfterClose(new Map(), v1.id, state.draft).get(v1.id),
  );
  expect(reopened.draft?.values.title).toBe(longTitle);
  expect(reopened.draft?.base.version).toBe(1);
  expect(reopened.draft?.rule?.base.version).toBe(1);
});

it("starts a field edit made beside a parked rule on the Task as it is, and never re-bases the rule", () => {
  // The rule was parked at Version 1; the Task is at Version 3 now.
  const state = run([park(v1), change("title", longTitle, v3)]);
  expect(state.draft?.base.version).toBe(3);
  expect(state.draft?.values.title).toBe(longTitle);
  expect(state.draft?.rule?.base.version).toBe(1);
});

it("writing the fields drops only the field part: a rule parked at V1 stays at V1, and the editor shows the Task as it is, not V1's values", () => {
  // The rule is parked at Version 1; a field conflict is resolved at Version 3 and the write settles.
  const state = run([park(v1), change("title", longTitle, v3)]);
  const after = editorReducer(state, { type: "savedFields" });
  expect(after.draft?.rule?.base.version).toBe(1);
  expect(after.draft?.base.version).toBe(1);
  expect(editorDirty(after.draft)).toBe(true);
  expect(
    footerState({
      busy: false,
      canWrite: true,
      dirty: editorDirty(after.draft),
      version: v3.version,
    }),
  ).toEqual({ kind: "dirty", text: "Unsaved changes · ⌘S" });
  // The editor shows the live Task (Version 3 and what was just saved), never the draft's stale Version 1 values.
  expect(fieldPart(after.draft)).toBeUndefined();
  // The next field edit starts from the Task as it is.
  const next = editorReducer(after, change("priority", "P4", v3));
  expect(next.draft?.base.version).toBe(3);
  expect(next.draft?.values).toEqual({ ...draftValues(v3), priority: "P4" });
  expect(next.draft?.rule?.base.version).toBe(1);
  // With no rule parked a field write leaves nothing.
  expect(
    editorReducer(run([change("title", longTitle, v3)]), {
      type: "savedFields",
    }).draft,
  ).toBeUndefined();
});

it("clears the whole draft once a Series write settles, because a Save Series and a Series resolution carry the field edits with the rule", () => {
  const both = run([change("title", longTitle, v1), park(v1)]);
  expect(editorReducer(both, { type: "saved" }).draft).toBeUndefined();
});

it("drops a parked rule with Discard, and takes it away without taking the fields edited beside it", () => {
  const both = run([change("title", longTitle, v1), park(v1)]);
  expect(closeRequest("discard", both.draft, true)).toEqual({ via: "dismiss" });
  const fieldsOnly = editorReducer(both, unpark);
  expect(fieldsOnly.draft?.rule).toBeUndefined();
  expect(fieldsOnly.draft?.values.title).toBe(longTitle);
  // A rule alone, taken away, leaves no draft.
  expect(run([park(), unpark]).draft).toBeUndefined();
});
