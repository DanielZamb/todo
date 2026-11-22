import { expect, it } from "@effect/vitest";
import type { Task } from "./commands.ts";
import { conflictLatest, resolutionCall, savePlan } from "./conflict-guard.ts";
import { type Choices, mergeChoices, valuesOf } from "./conflict-merge.ts";
import {
  choicesAt,
  conflictRows,
  overlapping,
  refreshedNotice,
  resultRows,
} from "./conflict-view-model.ts";
import { route } from "./task-call-route.ts";
import {
  type EditorAction,
  type EditorState,
  editorDirty,
  editorReducer,
  initialEditorState,
} from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";

// The scene: a person starts editing Version 3 and retitles it and sets the priority to P4; another
// writer's change is accepted as Version 5 (a new title and a longer description), and later a third
// writer's as Version 6 (the priority P2).
const opened = fixtureTask({ version: 3 as never });
const latest5 = fixtureTask({
  version: 5 as never,
  title: "Review the release metrics",
  description: "Changed elsewhere.",
});
const latest6 = { ...latest5, version: 6 as never, priority: "P2" as const };
const context = {
  projects: [],
  tags: [],
  time: () => "a time",
  rule: (value: { rrule: string }) => value.rrule,
};
const edit = (state: EditorState, key: "title" | "priority", value: string) =>
  editorReducer(state, {
    type: "change",
    task: opened,
    key,
    value,
  } as EditorAction);
const dirty = edit(
  edit(initialEditorState(undefined), "title", "Reviewed metrics"),
  "priority",
  "P4",
);
const sidesAgainst = (latest: Task) => {
  const draft = dirty.draft;
  if (!draft) throw new Error("the scene starts with a draft");
  return {
    draft: valuesOf({ ...draft.base, ...draft.values }),
    base: valuesOf(draft.base),
    latest: valuesOf(latest),
    context,
  };
};
const open = {
  canWrite: true,
  busy: false,
  unknown: false,
  conflict: true,
  attemptedTransition: false,
};

it("keeps the draft and sends nothing when the refusal names Version 5: Save only opens the view", () => {
  expect(editorDirty(dirty.draft)).toBe(true);
  expect(savePlan({ ...open, dirty: true })).toBe("review");
  expect(dirty.draft?.base.version).toBe(3);
  expect(dirty.draft?.values).toMatchObject({
    title: "Reviewed metrics",
    priority: "P4",
  });
});

it("shows what changed against Version 5, and only the title overlaps", () => {
  const rows = conflictRows(sidesAgainst(latest5));
  expect(rows.map(({ key, status }) => [key, status])).toEqual([
    ["title", "conflict"],
    ["description", "theirs"],
    ["priority", "yours"],
  ]);
  expect(overlapping(rows)).toEqual(["title"]);
});

it("Save resolution sends Version 5 as from_version with the merged values and nothing else", () => {
  const sides = sidesAgainst(latest5);
  const choices: Choices = { title: "mine" };
  const merged = mergeChoices(sides.draft, sides.base, sides.latest, choices);
  const [[name, input]] = route(resolutionCall(latest5, merged));
  expect(name).toBe("edit");
  expect((input as { payload: unknown }).payload).toEqual({
    from_version: 5,
    changes: { title: "Reviewed metrics", priority: "P4" },
  });
  // The other writer's description merged: it is the latest's own, so it is not in the changes.
  expect(merged.description).toBe("Changed elsewhere.");
});

it("choosing theirs for the title keeps the person's priority and takes their title", () => {
  const sides = sidesAgainst(latest5);
  expect(
    resultRows(sides, { title: "latest" }).map(({ key, text }) => [key, text]),
  ).toEqual([
    ["title", "Review the release metrics"],
    ["description", "Changed elsewhere."],
    ["priority", "P4"],
  ]);
  const merged = mergeChoices(sides.draft, sides.base, sides.latest, {
    title: "latest",
  });
  const [[, input]] = route(resolutionCall(latest5, merged));
  expect((input as { payload: unknown }).payload).toEqual({
    from_version: 5,
    changes: { priority: "P4" },
  });
});

it("a second refusal names Version 6: the choices start over and the next write is at Version 6", () => {
  const made = { version: 5, choices: { title: "mine" as const } };
  expect(choicesAt(made, 5)).toEqual({ title: "mine" });
  expect(choicesAt(made, 6)).toEqual({});
  // Version 6 changed the priority the person also changed: a second overlap, a second choice owed.
  const rows = conflictRows(sidesAgainst(latest6));
  expect(overlapping(rows)).toEqual(["title", "priority"]);
  const sides = sidesAgainst(latest6);
  const merged = mergeChoices(sides.draft, sides.base, sides.latest, {
    title: "mine",
    priority: "latest",
  });
  const [[, input]] = route(resolutionCall(latest6, merged));
  expect((input as { payload: unknown }).payload).toEqual({
    from_version: 6,
    changes: { title: "Reviewed metrics" },
  });
});

it("a write that settled clears the draft, and the view closes with it", () => {
  const saved = editorReducer(dirty, { type: "saved" } as EditorAction);
  expect(saved.draft).toBeUndefined();
  expect(editorDirty(saved.draft)).toBe(false);
});

it("an event while choosing changes no choice and keeps the Version being chosen against; only the refusal of Save resolution starts over", () => {
  const made = { version: 5, choices: { title: "mine" as const } };
  // Version 6 reaches the snapshot while the person is choosing: the view still shows Version 5.
  const event = conflictLatest(latest5, latest6);
  expect(event.latest?.version).toBe(5);
  expect(event.newer).toBe(true);
  expect(choicesAt(made, event.latest?.version ?? 0)).toEqual({
    title: "mine",
  });
  expect(
    conflictRows(sidesAgainst(event.latest ?? latest5)).map(({ key }) => key),
  ).toEqual(["title", "description", "priority"]);
  // Save resolution is written at Version 5, is refused, and the refusal names Version 6.
  const refusal = conflictLatest(latest6, latest6);
  expect(refusal.latest?.version).toBe(6);
  expect(refusal.newer).toBe(false);
  expect(choicesAt(made, refusal.latest?.version ?? 0)).toEqual({});
});

it("says why the view refreshed after a refused Save resolution, until the person chooses again", () => {
  // Version 5 was the first one shown; the refusal named Version 6.
  expect(refreshedNotice("edit", 5, 6, 0)).toBe(
    "Version 6 was accepted before your save. Choose again.",
  );
  expect(refreshedNotice("retry", 5, 9, 0)).toBe(
    "Version 9 was accepted before your retry. Review it and retry.",
  );
  // Nothing refreshed yet, or the person has chosen again: nothing to say.
  expect(refreshedNotice("edit", 5, 5, 0)).toBeUndefined();
  expect(refreshedNotice("edit", 5, 6, 1)).toBeUndefined();
  // A third refusal names the newest Version, still against the first one shown.
  expect(refreshedNotice("edit", 5, 7, 0)).toBe(
    "Version 7 was accepted before your save. Choose again.",
  );
});
