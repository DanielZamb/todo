import { expect, it } from "@effect/vitest";
import type { QuickAddDraft, SeriesRule, Task } from "@todo/contract";
import { interactionBudgets } from "@todo/profiler";
import { Dialog } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import { AddTask, QuickAddPreview } from "./add-task.tsx";
import { createSeries, type TaskDraft } from "./commands.ts";
import {
  quickAddInteraction,
  quickAddSubmitCategory,
} from "./quick-add-interactions.ts";
import {
  adjustQuickAddPriority,
  QUICK_ADD_PRIORITIES,
} from "./quick-add-state.ts";
import { SeriesDialogBody, type SeriesDialogProps } from "./series-dialog.tsx";
import {
  addExclusionDate,
  initialSeriesDraft,
  isValidCalendarDate,
  isValidTimeZone,
  MAX_EXCLUSIONS,
  MAX_INITIAL_DEPENDENCIES,
  removeExclusionAt,
  seriesDraftDiffers,
  seriesRecurrence,
  seriesReducer,
  toggleInitialDependency,
  withSeriesTimeZone,
} from "./series-dialog-state.ts";
import { route } from "./task-call-route.ts";
import type { TaskEditorHost } from "./task-editor.tsx";
import {
  inspectorInteraction,
  seriesInteraction,
} from "./task-editor-interactions.ts";
import { fixtureTask } from "./task-fixture.ts";

const budget = (inventory_id: string, subtype: string) =>
  interactionBudgets.find(
    (row) => row.inventory_id === inventory_id && row.subtype === subtype,
  );

it("registers I07 openInspector, I11 quick-add controls, and new I17 subtypes with budgets", () => {
  expect(inspectorInteraction.open).toEqual({
    inventory_id: "I07",
    subtype: "openInspector",
  });
  expect(quickAddInteraction).toEqual({
    quickAdd: { inventory_id: "I11", subtype: "quickAdd" },
    parse: { inventory_id: "I11", subtype: "parseQuickAdd" },
    adjust: { inventory_id: "I11", subtype: "adjustQuickAdd" },
    removeChip: { inventory_id: "I11", subtype: "removeChip" },
    addAndEdit: { inventory_id: "I11", subtype: "addAndEdit" },
    close: { inventory_id: "I11", subtype: "closeQuickAdd" },
  });
  const required = [
    inspectorInteraction.open,
    ...Object.values(quickAddInteraction),
    seriesInteraction.editTimeZone,
    seriesInteraction.editExclusions,
    seriesInteraction.initialDependencies,
  ];
  for (const category of required) {
    expect(budget(category.inventory_id, category.subtype)).toMatchObject({
      inventory_id: category.inventory_id,
      subtype: category.subtype,
    });
  }
});

it("selects I11 submit categories for quickAdd, sheetAdd, and addAndEdit, plus inline priority adjustment", () => {
  const plainCategory = {
    inventory_id: "I11",
    subtype: "sheetAdd",
  } as const;
  expect(quickAddSubmitCategory("parsed", false, plainCategory)).toEqual(
    quickAddInteraction.quickAdd,
  );
  expect(quickAddSubmitCategory("plain", false, plainCategory)).toEqual(
    plainCategory,
  );
  expect(quickAddSubmitCategory("parsed", true, plainCategory)).toEqual(
    quickAddInteraction.addAndEdit,
  );
  expect(quickAddSubmitCategory("plain", true, plainCategory)).toEqual(
    quickAddInteraction.addAndEdit,
  );

  const draft: QuickAddDraft = {
    title: "Draft quarterly review" as QuickAddDraft["title"],
    priority: "P2" as QuickAddDraft["priority"],
    project: null,
    tags: [] as unknown as QuickAddDraft["tags"],
    due_at: null,
    scheduled_at: null,
  };
  const adjusted = adjustQuickAddPriority(draft, "P1");
  expect(adjusted.priority).toBe("P1");
  expect(QUICK_ADD_PRIORITIES).toEqual(["P1", "P2", "P3", "P4"]);

  const previewHtml = renderToStaticMarkup(
    <QuickAddPreview draft={draft} onAdjust={() => {}} onRemove={() => {}} />,
  );
  expect(previewHtml).toContain('aria-label="Adjust priority"');
  expect(previewHtml).toContain(">P1</button>");
  expect(previewHtml).toContain('aria-pressed="true"');

  const addHtml = renderToStaticMarkup(
    <AddTask
      profile={"profile-1" as never}
      profileName="Work"
      session={
        {
          submitTaskIntent: () => undefined,
        } as unknown as TaskEditorHost["session"]
      }
      canWrite
      pending={false}
      dismiss={() => {}}
      open
      onAdded={() => {}}
      onAddedAndEdit={() => {}}
      returnFocus={() => null}
    />,
  );
  expect(addHtml).toContain(">Add &amp; edit</button>");
  const footer = addHtml.slice(addHtml.indexOf("<footer>"));
  expect(footer).toContain("Cancel");
  expect(footer).toContain("Add task");
  expect(footer).not.toContain("Add &amp; edit");
});

it("validates I17 time zones, calendar exclusion dates, initial dependency caps, and createSeries payload", () => {
  expect(isValidTimeZone("UTC")).toBe(true);
  expect(isValidTimeZone("Pacific/Kiritimati")).toBe(true);
  expect(isValidTimeZone("")).toBe(false);
  expect(isValidTimeZone("Mars/Olympus")).toBe(false);
  expect(isValidTimeZone("+05:00")).toBe(false);

  const converted = withSeriesTimeZone(
    { kind: "date", date: "2026-11-22" } as never,
    "Pacific/Kiritimati",
  );
  expect(converted).toMatchObject({
    kind: "instant",
    time_zone: "Pacific/Kiritimati",
  });
  expect(withSeriesTimeZone(converted, "")).toEqual({
    kind: "date",
    date: "2026-11-22",
  } as never);
  expect(withSeriesTimeZone(null, "UTC")).toBeNull();

  expect(isValidCalendarDate("2026-12-25")).toBe(true);
  expect(isValidCalendarDate("2026-02-30")).toBe(false);
  expect(isValidCalendarDate("invalid")).toBe(false);

  const start = {
    kind: "instant",
    utc: "2026-11-18T15:00:00Z",
    time_zone: "America/Bogota",
  } as const;
  const exdates1 = addExclusionDate([], "2026-11-25", start as never);
  const exdatesDedup = addExclusionDate(exdates1, "2026-11-25", start as never);
  expect(exdates1).toHaveLength(1);
  expect(exdatesDedup).toBe(exdates1);
  const exdates2 = addExclusionDate(exdates1, "2026-11-26", start as never);
  expect(removeExclusionAt(exdates2, 0)).toHaveLength(1);
  expect(removeExclusionAt(exdates2, 99)).toBe(exdates2);

  const fullExclusions = Array.from({ length: MAX_EXCLUSIONS }, (_, index) => ({
    kind: "date" as const,
    date: `2027-01-${String((index % 28) + 1).padStart(2, "0")}`,
  }));
  expect(addExclusionDate(fullExclusions as never, "2028-01-01", null)).toBe(
    fullExclusions,
  );

  let deps: readonly Task["id"][] = [];
  for (let i = 0; i < MAX_INITIAL_DEPENDENCIES + 3; i += 1) {
    deps = toggleInitialDependency(deps, `task-${i}` as Task["id"]);
  }
  expect(deps).toHaveLength(MAX_INITIAL_DEPENDENCIES);
  expect(toggleInitialDependency(deps, "task-0" as Task["id"])).toHaveLength(
    MAX_INITIAL_DEPENDENCIES - 1,
  );

  const openedRule = {
    id: "series-1",
    recurrence: {
      dtstart: start,
      rrule: "FREQ=DAILY",
      exdate: [],
    },
  } as unknown as SeriesRule;
  const initialDraft = initialSeriesDraft(openedRule, start as never);
  expect("exdates" in initialDraft).toBe(false);
  expect("dependsOn" in initialDraft).toBe(false);
  const withStoredExdate = initialSeriesDraft(
    {
      ...openedRule,
      recurrence: { ...openedRule.recurrence, exdate: [start] },
    } as unknown as SeriesRule,
    start as never,
  );
  expect(withStoredExdate.exdates).toEqual([start]);
  expect(
    seriesDraftDiffers(
      initialDraft,
      openedRule.recurrence as never,
      start as never,
    ),
  ).toBe(false);
  const editedDraft = seriesReducer(initialDraft, {
    type: "addExclusion",
    date: "2026-12-01",
  });
  expect(
    seriesDraftDiffers(
      editedDraft,
      openedRule.recurrence as never,
      start as never,
    ),
  ).toBe(true);
  const recurrence = seriesRecurrence(editedDraft, openedRule);
  expect(recurrence?.exdate).toHaveLength(1);

  const task = fixtureTask({});
  const values: TaskDraft = {
    title: task.title,
    description: task.description ?? "",
    priority: task.priority,
    energy: task.energy,
  };
  const [withDeps] = route(
    createSeries(task, values, recurrence as never, [
      "dep-1" as Task["id"],
      "dep-2" as Task["id"],
    ]),
  );
  expect(withDeps).toEqual([
    "createSeries",
    expect.objectContaining({
      payload: expect.objectContaining({
        task: expect.objectContaining({ depends_on: ["dep-1", "dep-2"] }),
      }),
    }),
  ]);
  const [withoutDeps] = route(createSeries(task, values, recurrence as never));
  const [, withoutDepsInput] = withoutDeps as [
    string,
    { payload: { task: Record<string, unknown> } },
  ];
  expect("depends_on" in withoutDepsInput.payload.task).toBe(false);
});

it("renders SeriesDialogBody with time zone, exclusions preview, and initial dependencies in SSR", () => {
  const start = {
    kind: "instant",
    utc: "2026-11-18T15:00:00Z",
    time_zone: "America/Bogota",
  } as const;
  const props: SeriesDialogProps = {
    stored: undefined,
    start: start as never,
    today: "2026-11-22",
    locked: false,
    busy: false,
    compact: false,
    names: { projects: [], tags: [] },
    candidates: [
      { id: "t-2" as Task["id"], title: "Prepare agenda", status: "open" },
    ],
    resolving: false,
    onResolving: () => {},
    onCreate: () => {},
    onSave: () => {},
    onSkip: () => {},
    onResolve: () => {},
    finalFocus: () => null,
  };
  const html = renderToStaticMarkup(
    <Dialog open>
      <SeriesDialogBody {...props} />
    </Dialog>,
  );
  expect(html).toContain('id="series-timezone-select"');
  expect(html).toContain("America/Bogota");
  expect(html).toContain('aria-label="Exclude date"');
  expect(html).toContain('aria-label="Add initial dependency"');
});
