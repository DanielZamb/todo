import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskCall } from "./commands.ts";
import { editSeries, editTask } from "./commands.ts";
import {
  type ConflictReference,
  conflictFields,
  conflictNotice,
  saveGate,
  savePlan,
} from "./conflict-guard.ts";
import { SeriesConflictBlock } from "./series-conflict.tsx";
import { seriesController } from "./series-controller.ts";
import {
  initialSeriesDraft,
  restartSeries,
  type SeriesAction,
  seriesChanged,
  seriesControls,
} from "./series-dialog-state.ts";
import { route } from "./task-call-route.ts";
import { TaskReference } from "./task-conflict.tsx";
import {
  draftValues,
  type EditorAction,
  type EditorState,
  editorDirty,
  editorReducer,
  initialEditorState,
  restartAction,
} from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";

// The scene: a person starts editing Version 3; another writer's change is accepted as Version 5.
const opened = fixtureTask({ version: 3 as never });
const latest = fixtureTask({
  version: 5 as never,
  title: "Review the release metrics",
  description: "Changed elsewhere.",
});
const open = {
  canWrite: true,
  busy: false,
  unknown: false,
  attemptedTransition: false,
};
const edit = (state: EditorState, title: string, from = opened) =>
  editorReducer(state, {
    type: "change",
    task: from,
    key: "title",
    value: title,
  } as EditorAction);
const dirtyDraft = () =>
  edit(initialEditorState(undefined), "Reviewed metrics");
const started = (state = dirtyDraft(), to = latest, rule = undefined) =>
  editorReducer(
    state,
    restartAction({
      latest: to,
      earlier: state.draft?.base ?? opened,
      values: state.draft?.values ?? draftValues(opened),
      rule,
    }),
  );

const recurrence = {
  dtstart: { kind: "date", date: "2026-11-18" },
  rrule: "FREQ=DAILY",
  exdate: [],
} as never;
const event = new Event("click");
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

it("Start from Version N sends nothing: it only rebuilds the form's draft and the reference", () => {
  const sent: unknown[] = [];
  let editor = dirtyDraft();
  const draft = initialSeriesDraft(undefined, {
    kind: "date",
    date: "2026-11-18",
  } as never);
  const controller = seriesController({
    task: latest,
    draft: editor.draft,
    values: editor.draft?.values ?? draftValues(latest),
    conflict: {
      version: 5,
      reviewed: true,
      review: () => {},
      fields: [],
      startFrom: (rule) => {
        editor = started(editor, latest, rule as never);
      },
    },
    dirty: true,
    today: "2026-11-22",
    locked: false,
    busy: false,
    submit: (...call) => sent.push(call),
    saved: () => sent.push("saved"),
    openCreated: () => sent.push("opened"),
  });
  const actions: SeriesAction[] = [];
  restartSeries({
    conflict: controller.conflict as never,
    rule: undefined,
    initial: draft,
    dispatch: (action) => actions.push(action),
  });
  expect(sent).toEqual([]);
  expect(actions).toEqual([{ type: "restart", draft }]);
  expect(editor.draft?.base.version).toBe(5);
});

it("loads the latest accepted Task as the form's base and values, and carries nothing of the stale draft", () => {
  const state = started();
  expect(state.draft?.base).toBe(latest);
  expect(state.draft?.values).toEqual(draftValues(latest));
  expect(state.draft?.values.title).toBe("Review the release metrics");
  expect(editorDirty(state.draft)).toBe(false);
});

it("keeps the earlier draft on screen, read only, as the reference", () => {
  const state = started();
  expect(state.reference).toMatchObject({
    version: 5,
    fields: [
      {
        key: "title",
        yours: "Reviewed metrics",
        latest: "Review the release metrics",
      },
    ],
  });
  const html = renderToStaticMarkup(
    <TaskReference reference={state.reference as never} headingRef={null} />,
  );
  expect(text(html)).toContain("Started from Version 5");
  expect(text(html)).toContain("Your earlier Reviewed metrics");
  expect(text(html)).toContain("Version 5 Review the release metrics");
  // Nothing in it can be changed or sent.
  expect(html).not.toMatch(/<(button|input|select|textarea)/);
  const dialog = renderToStaticMarkup(
    <SeriesConflictBlock
      conflict={undefined}
      reference={{
        ...(state.reference as ConflictReference),
        rule: {
          yours: { name: "Daily", rrule: "FREQ=DAILY" },
          latest: {
            name: "Weekly on chosen days",
            rrule: "FREQ=WEEKLY;BYDAY=MO",
          },
        },
      }}
      rule={undefined}
      onStart={() => {}}
    />,
  );
  expect(text(dialog)).toContain("Your earlier rule Daily FREQ=DAILY");
  expect(dialog).not.toMatch(/<(button|input|select|textarea)/);
});

it("Save stays disabled until the form differs from the latest, so a bare Save never sends a no-op", () => {
  const state = started();
  const gate = (dirty: boolean) =>
    saveGate({ ...open, dirty, conflict: false });
  expect(gate(editorDirty(state.draft))).toMatchObject({ canSave: false });
  expect(savePlan({ ...open, dirty: false, conflict: false })).toBe("none");
  const changed = edit(state, "Reviewed metrics", latest);
  expect(gate(editorDirty(changed.draft))).toMatchObject({ canSave: true });
  // The dialog: waiting for a change after Start, never before a conflict (c16 has no wait).
  const stored = { stored: true, custom: false, valid: true, locked: false };
  expect(seriesControls({ ...stored, pristine: true }).save).toBe(false);
  expect(seriesControls({ ...stored, pristine: false }).save).toBe(true);
  expect(seriesControls(stored).save).toBe(true);
  const from = initialSeriesDraft(undefined, {
    kind: "date",
    date: "2026-11-18",
  } as never);
  expect(seriesChanged(from, from)).toBe(false);
  expect(
    seriesChanged(
      { ...from, rule: { ...from.rule, preset: "weekdays" } },
      from,
    ),
  ).toBe(true);
});

it("Save then sends from_version N with the re-applied value, from the editor and from the Series dialog", () => {
  const changed = edit(started(), "Reviewed metrics", latest);
  expect(
    savePlan({ ...open, dirty: editorDirty(changed.draft), conflict: false }),
  ).toBe("edit");
  const draft = changed.draft as NonNullable<typeof changed.draft>;
  const [[name, input]] = route(
    editTask(draft.base, draft.values, draft.base.version),
  );
  expect(name).toBe("edit");
  expect((input as { payload: unknown }).payload).toEqual({
    from_version: 5,
    changes: { title: "Reviewed metrics" },
  });
  const [[seriesName, seriesInput]] = route(
    editSeries(draft.base, draft.values, draft.base.version, recurrence),
  );
  expect(seriesName).toBe("editSeries");
  expect((seriesInput as { payload: unknown }).payload).toMatchObject({
    from_version: 5,
    changes: { title: "Reviewed metrics" },
  });
  // Through the controller the dialog uses: the same Version, the same change.
  const calls: TaskCall[] = [];
  seriesController({
    task: latest,
    draft,
    values: draft.values,
    conflict: undefined,
    dirty: true,
    today: "2026-11-22",
    locked: false,
    busy: false,
    submit: (call) => calls.push(call),
    saved: () => {},
    openCreated: () => {},
  }).save(recurrence, event, () => {});
  const [[, sentInput]] = route(calls[0] as TaskCall);
  expect((sentInput as { payload: unknown }).payload).toMatchObject({
    from_version: 5,
    changes: { title: "Reviewed metrics" },
  });
});

it("a second conflict on that Save repeats the whole flow, from the new Version", () => {
  const changed = edit(started(), "Reviewed metrics", latest);
  const draft = changed.draft as NonNullable<typeof changed.draft>;
  // A third writer is accepted as Version 7 before the Save lands.
  const newest = fixtureTask({
    version: 7 as never,
    title: "Metrics, third edit",
  });
  const gate = saveGate({ ...open, dirty: true, conflict: true });
  expect(gate).toEqual({ canSave: false, blockedByConflict: true });
  expect(conflictNotice(newest)).toContain("Version 7 was accepted");
  const rows = conflictFields(draft.base, draft.values, newest);
  expect(rows).toEqual([
    expect.objectContaining({
      key: "title",
      yours: "Reviewed metrics",
      latest: "Metrics, third edit",
    }),
  ]);
  const again = started(changed, newest);
  expect(again.draft?.base).toBe(newest);
  expect(again.reference?.version).toBe(7);
  expect(again.reference?.fields).toEqual(rows);
  expect(editorDirty(again.draft)).toBe(false);
});

it("a Save that settled clears the reference and the draft", () => {
  const state = editorReducer(started(), { type: "saved" });
  expect(state.reference).toBeUndefined();
  expect(state.draft).toBeUndefined();
});

it("Skip Occurrence follows the same rule: off while the conflict stands, on again from Version N", () => {
  const stored = { stored: true, custom: false, valid: true, locked: false };
  expect(seriesControls({ ...stored, conflict: true }).skip).toBe("disabled");
  expect(seriesControls({ ...stored, conflict: false }).skip).toBe("enabled");
  const draft = started().draft;
  const skipped = (task: typeof latest) => {
    const calls: TaskCall[] = [];
    seriesController({
      task,
      draft,
      values: draft?.values ?? draftValues(task),
      conflict: undefined,
      dirty: false,
      today: "2026-11-22",
      locked: false,
      busy: false,
      submit: (call) => calls.push(call),
      saved: () => {},
      openCreated: () => {},
    }).skip(event, () => {});
    return route(calls[0] as TaskCall);
  };
  // Whether the snapshot has reached Version 5 or still shows 4, Skip goes against Version 5.
  for (const task of [latest, fixtureTask({ version: 4 as never })]) {
    const [[name, input]] = skipped(task);
    expect(name).toBe("skipOccurrence");
    expect((input as { payload: unknown }).payload).toEqual({
      from_version: 5,
    });
  }
});
