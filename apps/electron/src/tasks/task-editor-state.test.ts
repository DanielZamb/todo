import { expect, it } from "@effect/vitest";
import type { TaskDraft } from "./commands.ts";
import {
  drillReturnField,
  type EditorAction,
  editorDirty,
  editorReducer,
  editorView,
  energyFromChange,
  energyFromClick,
  footerState,
  initialEditorState,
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
