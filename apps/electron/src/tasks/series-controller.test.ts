import { expect, it } from "@effect/vitest";
import { editTask, type TaskCall, type TaskDraft } from "./commands.ts";
import { valuesOf } from "./conflict-merge.ts";
import {
  atOpened,
  dialogVersion,
  seriesController,
} from "./series-controller.ts";
import { draftValues, type EditorDraft } from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";
import type { Settled } from "./task-write.ts";

const task = fixtureTask({ version: 5 as never });
const values: TaskDraft = {
  title: task.title,
  description: task.description,
  priority: task.priority,
  energy: task.energy,
};
const recurrence = {
  dtstart: { kind: "date", date: "2026-11-18" },
  rrule: "FREQ=DAILY",
  exdate: [],
} as never;
const event = new Event("click");
const settled = (created?: string): Settled => ({
  kind: "settled",
  operation_position: { generation: "G", seq: 12 } as never,
  ...(created === undefined ? {} : { created: created as never }),
});

function route(call: TaskCall) {
  const sent: [string, unknown][] = [];
  const api = new Proxy(
    {},
    {
      get: (_, group) =>
        group === "tasks"
          ? new Proxy(
              {},
              {
                get: (_, name) => (input: unknown) => {
                  sent.push([String(name), input]);
                  return "sent";
                },
              },
            )
          : undefined,
    },
  );
  call(api as never, "profile-1" as never);
  return sent;
}

// A write that has not settled: the editor's submit only runs `complete` after
// the Intent settled, so these tests decide when that happens.
function harness(
  overrides: Partial<Parameters<typeof seriesController>[0]> = {},
) {
  const writes: {
    call: TaskCall;
    task: string;
    category: unknown;
    complete?: (outcome: Settled) => void;
  }[] = [];
  const log: string[] = [];
  const controller = seriesController({
    task,
    draft: undefined,
    rule: undefined,
    values,
    conflict: undefined,
    compact: false,
    names: { projects: [], tags: [] },
    today: "2026-11-22",
    locked: false,
    busy: false,
    submit: (call, id, category, _event, complete) =>
      writes.push({ call, task: id, category, complete }),
    saved: () => log.push("saved"),
    openCreated: (id) => log.push(`open ${id}`),
    park: () => {},
    request: 0,
    resolved: (resolution) => log.push(`kept ${resolution}`),
    ...overrides,
  });
  return { controller, writes, log };
}

it("creates a Series as I17 createSeries, from the editor's values, and closes only when it settled", () => {
  const { controller, writes, log } = harness({
    values: { ...values, title: "Weekly review" },
  });
  controller.create(recurrence, event, () => log.push("done"));
  expect(writes).toHaveLength(1);
  expect(writes[0]?.category).toEqual({
    inventory_id: "I17",
    subtype: "createSeries",
  });
  expect(writes[0]?.task).toBe(task.id);
  const [[name, input]] = route(writes[0]?.call as TaskCall);
  expect(name).toBe("createSeries");
  expect(
    (input as { payload: { task: { title: string } } }).payload.task.title,
  ).toBe("Weekly review");
  expect(log).toEqual([]);
  writes[0]?.complete?.(settled());
  expect(log).toEqual(["done"]);
});

it("opens the Task Create Series made, after closing the dialog, and only when the outcome names one", () => {
  const { controller, writes, log } = harness();
  controller.create(recurrence, event, () => log.push("done"));
  expect(log).toEqual([]);
  writes[0]?.complete?.(settled("created-by-series"));
  expect(log).toEqual(["done", "open created-by-series"]);
});

it("opens nothing after Save Series or Skip Occurrence", () => {
  const { controller, writes, log } = harness();
  controller.save(recurrence, event, () => log.push("done"));
  controller.skip(event, () => log.push("done"));
  writes[0]?.complete?.(settled());
  writes[1]?.complete?.(settled());
  expect(log).toEqual(["saved", "done", "done"]);
});

it("saves a Series as I17 saveSeries at the Task's Version, then clears the field draft and closes", () => {
  const { controller, writes, log } = harness();
  controller.save(recurrence, event, () => log.push("done"));
  expect(writes[0]?.category).toEqual({
    inventory_id: "I17",
    subtype: "saveSeries",
  });
  const [[name, input]] = route(writes[0]?.call as TaskCall);
  expect(name).toBe("editSeries");
  expect(
    (input as { payload: { from_version: number; changes: object } }).payload,
  ).toMatchObject({ from_version: 5, changes: {} });
  expect(log).toEqual([]);
  writes[0]?.complete?.(settled());
  expect(log).toEqual(["saved", "done"]);
});

// A refusal named Version 8: the draft started from Version 3 and changed the title.
const standing = (action: "save" | "skip" = "save") => {
  const base = fixtureTask({ version: 3 as never });
  return {
    latest: fixtureTask({
      version: 8 as never,
      title: "Changed elsewhere",
      priority: "P1",
    }),
    base,
    values: { ...draftValues(base), title: "Renamed" },
    newer: false,
    action,
  };
};
// The merge kept the other writer's priority and the person's title; the rest is the latest's.
const merged = () => {
  const { description, energy } = standing().latest;
  return { title: "Renamed", description, priority: "P1" as const, energy };
};

it("saves a Series at the draft's base Version with the draft's changes", () => {
  const base = fixtureTask({ version: 3 as never });
  const draft: EditorDraft = {
    base,
    values: { ...draftValues(base), title: "Renamed", priority: "P4" },
  };
  const first = harness({ draft, values: draft.values });
  first.controller.save(recurrence, event, () => {});
  const [[, firstInput]] = route(first.writes[0]?.call as TaskCall);
  expect((firstInput as { payload: unknown }).payload).toMatchObject({
    from_version: 3,
    changes: { title: "Renamed", priority: "P4" },
  });
});

it("writes the resolution at the latest accepted Version, and only what differs from it", () => {
  const { controller, writes, log } = harness({ conflict: standing() });
  controller.resolve(recurrence, merged() as never, event, () =>
    log.push("done"),
  );
  expect(writes).toHaveLength(1);
  expect(writes[0]?.category).toEqual({
    inventory_id: "I17",
    subtype: "saveSeries",
  });
  const [[name, input]] = route(writes[0]?.call as TaskCall);
  expect(name).toBe("editSeries");
  expect((input as { payload: unknown }).payload).toEqual({
    from_version: 8,
    changes: { title: "Renamed" },
    recurrence,
  });
  expect(log).toEqual([]);
  writes[0]?.complete?.(settled());
  expect(log).toEqual(["saved", "done"]);
});

it("retries a refused Skip at the latest accepted Version and sends no draft", () => {
  const { controller, writes, log } = harness({ conflict: standing("skip") });
  controller.resolve(recurrence, merged() as never, event, () =>
    log.push("done"),
  );
  expect(writes[0]?.category).toEqual({
    inventory_id: "I17",
    subtype: "skipOccurrence",
  });
  const [[name, input]] = route(writes[0]?.call as TaskCall);
  expect(name).toBe("skipOccurrence");
  expect((input as { payload: unknown }).payload).toEqual({ from_version: 8 });
  writes[0]?.complete?.(settled());
  expect(log).toEqual(["done"]);
});

it("sends nothing from resolve when no conflict stands", () => {
  const { controller, writes } = harness();
  controller.resolve(recurrence, merged() as never, event, () => {});
  expect(writes).toEqual([]);
});

it("hands the standing conflict to the dialog as it is, and still creates a Series beside it", () => {
  const conflict = standing();
  const conflicted = harness({ conflict });
  expect(conflicted.controller.conflict).toBe(conflict);
  conflicted.controller.create(recurrence, event, () => {});
  expect(conflicted.writes).toHaveLength(1);
});

it("skips an Occurrence as I17 skipOccurrence at the Task's Version", () => {
  const plain = harness();
  plain.controller.skip(event, () => plain.log.push("done"));
  expect(plain.writes[0]?.category).toEqual({
    inventory_id: "I17",
    subtype: "skipOccurrence",
  });
  const [[name, input]] = route(plain.writes[0]?.call as TaskCall);
  expect(name).toBe("skipOccurrence");
  expect((input as { payload: unknown }).payload).toEqual({ from_version: 5 });
});

it("leaves both drafts and the dialog alone while a write has not settled, or when it was refused", () => {
  const { controller, writes, log } = harness();
  controller.save(recurrence, event, () => log.push("done"));
  controller.skip(event, () => log.push("done"));
  controller.create(recurrence, event, () => log.push("done"));
  expect(writes).toHaveLength(3);
  // A refusal, an unknown outcome and a stale scope never call `complete`.
  expect(log).toEqual([]);
});

it("passes the editor's lock, pending state, alert and the Task's start through", () => {
  const scheduled = { kind: "date", date: "2026-11-30" } as never;
  const { controller } = harness({
    task: fixtureTask({ scheduled_at: scheduled }),
    locked: true,
    busy: true,
    alert: "Offline",
  });
  expect(controller).toMatchObject({
    start: scheduled,
    today: "2026-11-22",
    locked: true,
    busy: true,
    alert: "Offline",
  });
  expect(harness().controller.start).toEqual({
    kind: "date",
    date: "2026-11-22",
  });
});

it("creates the Series from the draft's base, not the Task as it is now", () => {
  const base = fixtureTask({
    version: 3 as never,
    project_id: "project-9" as never,
  });
  const draft: EditorDraft = { base, values: draftValues(base) };
  const { controller, writes } = harness({ draft, values: draft.values });
  controller.create(recurrence, event, () => {});
  const [[, input]] = route(writes[0]?.call as TaskCall);
  expect(
    (input as { payload: { task: { project_id: string } } }).payload.task
      .project_id,
  ).toBe("project-9");
});

it("sends the Version the dialog opened on, not the live one: a Save Series is a change to that Version", () => {
  // The dialog opened at Version 3; the Task is at Version 5 now (another client moved on).
  const stale = harness();
  stale.controller.save(recurrence, event, () => {}, 3 as never);
  const [[, input]] = route(stale.writes[0]?.call as TaskCall);
  expect(
    (input as { payload: { from_version: number } }).payload.from_version,
  ).toBe(3);
  // Without it (a caller that does not know) the live Version stands, as before.
  const plain = harness();
  plain.controller.save(recurrence, event, () => {});
  const [[, plainInput]] = route(plain.writes[0]?.call as TaskCall);
  expect(
    (plainInput as { payload: { from_version: number } }).payload.from_version,
  ).toBe(5);
});

it("sends the older of the dialog's Version and a field draft's base, and never a newer one", () => {
  expect(dialogVersion(5 as never, undefined)).toBe(5);
  expect(dialogVersion(5 as never, 3 as never)).toBe(3);
  expect(dialogVersion(3 as never, 5 as never)).toBe(3);
  expect(dialogVersion(4 as never, 4 as never)).toBe(4);
  const base = fixtureTask({ version: 3 as never });
  const draft: EditorDraft = { base, values: draftValues(base) };
  const { controller, writes } = harness({ draft, values: draft.values });
  controller.save(recurrence, event, () => {}, 5 as never);
  const [[, input]] = route(writes[0]?.call as TaskCall);
  expect(
    (input as { payload: { from_version: number } }).payload.from_version,
  ).toBe(3);
});

it("exposes the Task's live Version for the dialog to remember when it opens", () => {
  expect(harness().controller.opened.version).toBe(5);
});

it("skips at the Version the dialog opened on, not the live one: a Skip Occurrence is a change to that Version", () => {
  // The dialog opened at Version 3 on this Occurrence; the Task is at Version 5 now (another client skipped it, or moved it).
  const stale = harness();
  stale.controller.skip(event, () => {}, 3 as never);
  const [[name, input]] = route(stale.writes[0]?.call as TaskCall);
  expect(name).toBe("skipOccurrence");
  expect((input as { payload: unknown }).payload).toEqual({ from_version: 3 });
  // A field draft that started older than the dialog holds it back to its own Version, never forward.
  const base = fixtureTask({ version: 2 as never });
  const draft: EditorDraft = { base, values: draftValues(base) };
  const drafted = harness({ draft, values: draft.values });
  drafted.controller.skip(event, () => {}, 4 as never);
  const [[, draftedInput]] = route(drafted.writes[0]?.call as TaskCall);
  expect((draftedInput as { payload: unknown }).payload).toEqual({
    from_version: 2,
  });
  // A draft newer than the dialog does not move it forward.
  const newer = fixtureTask({ version: 5 as never });
  const ahead = harness({
    draft: { base: newer, values: draftValues(newer) },
  });
  ahead.controller.skip(event, () => {}, 4 as never);
  const [[, aheadInput]] = route(ahead.writes[0]?.call as TaskCall);
  expect((aheadInput as { payload: unknown }).payload).toEqual({
    from_version: 4,
  });
});

it("binds Save Series and Skip Occurrence to the Version the dialog opened on, read when the person presses", () => {
  const calls: [string, unknown][] = [];
  const opened: { current: { version: never } } = {
    current: { version: 3 as never },
  };
  const bound = atOpened(
    {
      save: (_recurrence, _event, _done, openedAt) =>
        calls.push(["save", openedAt]),
      skip: (_event, _done, openedAt) => calls.push(["skip", openedAt]),
    },
    opened,
  );
  bound.save(recurrence, event, () => {});
  bound.skip(event, () => {});
  // The dialog opens again at Version 7: the next press carries it.
  opened.current = { version: 7 as never };
  bound.skip(event, () => {});
  bound.save(recurrence, event, () => {});
  expect(calls).toEqual([
    ["save", 3],
    ["skip", 3],
    ["skip", 7],
    ["save", 7],
  ]);
});

it("passes the dialog's open and close report through to the dialog wrapper", () => {
  const told: boolean[] = [];
  const report = (open: boolean) => told.push(open);
  const { controller } = harness({ dialog: report });
  controller.dialog?.(true);
  controller.dialog?.(false);
  expect(controller.dialog).toBe(report);
  expect(told).toEqual([true, false]);
  // Without a report (nothing behind the dialog to tell) there is none.
  expect(harness().controller.dialog).toBeUndefined();
});

it("says what a settled resolution kept, once the write settled and not before, for a Save and for a retried Skip", () => {
  const saved = harness({ conflict: standing() });
  saved.controller.resolve(
    recurrence,
    merged() as never,
    event,
    () => saved.log.push("done"),
    "yours",
  );
  expect(saved.log).toEqual([]);
  saved.writes[0]?.complete?.(settled());
  expect(saved.log).toEqual(["saved", "kept yours", "done"]);
  const skipped = harness({ conflict: standing("skip") });
  skipped.controller.resolve(
    recurrence,
    merged() as never,
    event,
    () => skipped.log.push("done"),
    "none",
  );
  expect(skipped.log).toEqual([]);
  skipped.writes[0]?.complete?.(settled());
  expect(skipped.log).toEqual(["kept none", "done"]);
  // A caller that does not say (no resolution) says nothing.
  const quiet = harness({ conflict: standing() });
  quiet.controller.resolve(recurrence, merged() as never, event, () =>
    quiet.log.push("done"),
  );
  quiet.writes[0]?.complete?.(settled());
  expect(quiet.log).toEqual(["saved", "done"]);
});

it("opens the dialog on the base of what is parked: the rule's, else the fields', else the Task as it is; every write goes out at the older one", () => {
  // Fields parked at Version 3, and the Task is at Version 5 now.
  const fieldsBase = fixtureTask({ version: 3 as never });
  const draft: EditorDraft = {
    base: fieldsBase,
    values: { ...draftValues(fieldsBase), title: "Renamed" },
  };
  const onFields = harness({ draft, values: draft.values });
  expect(onFields.controller.opened).toBe(fieldsBase);
  // Save Series and Skip Occurrence, bound to what the dialog opened on, and the editor's own Save, all at the one base.
  const bound = atOpened(onFields.controller, {
    current: onFields.controller.opened,
  });
  bound.save(recurrence, event, () => {});
  bound.skip(event, () => {});
  const versions = [
    ...onFields.writes.map(({ call }) => route(call as TaskCall)[0]?.[1]),
    route(editTask(draft.base, draft.values, draft.base.version))[0]?.[1],
  ].map(
    (input) =>
      (input as { payload: { from_version: number } }).payload.from_version,
  );
  expect(versions).toEqual([3, 3, 3]);
  // A rule parked at Version 1 (the Task is at 5, a field part at 3): the dialog opens on the rule's own base, and Save
  // Series goes out at the older of that and the field part's, never re-based onto either.
  const ruleBase = fixtureTask({ version: 1 as never });
  const parkedRule = {
    draft: {},
    openedOn: undefined,
    base: ruleBase,
  } as never;
  const both = harness({ draft, rule: parkedRule, values: draft.values });
  expect(both.controller.opened).toBe(ruleBase);
  atOpened(both.controller, { current: both.controller.opened }).save(
    recurrence,
    event,
    () => {},
  );
  const [[, saved]] = route(both.writes[0]?.call as TaskCall);
  expect(
    (saved as { payload: { from_version: number } }).payload.from_version,
  ).toBe(1);
  // With nothing parked the dialog opens on the Task as it is.
  expect(harness().controller.opened).toBe(task);
});

it("carries the parked field edits with the rule in the one write, for a Save Series and for a resolution, so a settled one leaves nothing unsent", () => {
  const base = fixtureTask({ version: 3 as never });
  const draft: EditorDraft = {
    base,
    values: { ...draftValues(base), title: "Renamed" },
  };
  const parkedRule = { draft: {}, openedOn: undefined, base } as never;
  const saved = harness({ draft, rule: parkedRule, values: draft.values });
  saved.controller.save(recurrence, event, () => {});
  const [[, input]] = route(saved.writes[0]?.call as TaskCall);
  expect((input as { payload: unknown }).payload).toMatchObject({
    from_version: 3,
    changes: { title: "Renamed" },
    recurrence,
  });
  // Its settling is what says the draft was written (the editor then clears it whole).
  saved.writes[0]?.complete?.(settled());
  expect(saved.log).toEqual(["saved"]);
});

it("passes the editor's parked rule, the way to park one and its request count through to the dialog", () => {
  const base = fixtureTask({ version: 3 as never });
  const parkedRule = { draft: {}, openedOn: undefined, base } as never;
  const parked: string[] = [];
  const { controller } = harness({
    rule: parkedRule,
    park: (rule) => parked.push(rule === parkedRule ? "rule" : "none"),
    request: 4,
  });
  expect(controller.parked).toBe(parkedRule);
  expect(controller.request).toBe(4);
  controller.park(parkedRule);
  controller.park(undefined);
  expect(parked).toEqual(["rule", "none"]);
  expect(harness().controller.parked).toBeUndefined();
});

it("attaches and detaches task recurrence at dialogVersion with parked field changes and resolves via setRecurrence", () => {
  const opened = fixtureTask({ version: 2 as never });
  const draft: EditorDraft = {
    base: opened,
    values: { ...draftValues(opened), title: "Repeat weekly" },
  };
  const liveTask = fixtureTask({ version: 9 as never });
  const attached = harness({ task: liveTask, draft, values: draft.values });
  const bound = atOpened(attached.controller, { current: opened });
  bound.attach?.(recurrence, event, () => {});
  const [[attachName, attachInput]] = route(
    attached.writes[0]?.call as TaskCall,
  );
  expect(attachName).toBe("setRecurrence");
  expect((attachInput as { payload: unknown }).payload).toEqual({
    from_version: 2,
    changes: { title: "Repeat weekly" },
    recurrence,
  });
  attached.writes[0]?.complete?.(settled());
  expect(attached.log).toEqual(["saved"]);

  bound.detach?.(event, () => {});
  const [[detachName, detachInput]] = route(
    attached.writes[1]?.call as TaskCall,
  );
  expect(detachName).toBe("setRecurrence");
  expect((detachInput as { payload: unknown }).payload).toEqual({
    from_version: 2,
    changes: { title: "Repeat weekly" },
    recurrence: null,
  });

  const latest = fixtureTask({ version: 10 as never, title: "Latest" });
  const attachConflict = harness({
    conflict: {
      latest,
      base: opened,
      values: draft.values,
      newer: false,
      action: "attach",
    },
  });
  attachConflict.controller.resolve(
    recurrence,
    { ...valuesOf(latest), rule: null },
    event,
    () => {},
  );
  const [[resNullName, resNullInput]] = route(
    attachConflict.writes[0]?.call as TaskCall,
  );
  expect(resNullName).toBe("setRecurrence");
  expect((resNullInput as { payload: unknown }).payload).toEqual({
    from_version: 10,
    changes: {},
    recurrence: null,
  });

  attachConflict.controller.resolve(
    recurrence,
    { ...valuesOf(latest), rule: recurrence },
    event,
    () => {},
  );
  const [[resAttachName, resAttachInput]] = route(
    attachConflict.writes[1]?.call as TaskCall,
  );
  expect(resAttachName).toBe("setRecurrence");
  expect((resAttachInput as { payload: unknown }).payload).toEqual({
    from_version: 10,
    changes: {},
    recurrence,
  });

  const detachConflict = harness({
    conflict: {
      latest,
      base: opened,
      values: draft.values,
      newer: false,
      action: "detach",
    },
  });
  detachConflict.controller.resolve(
    null,
    { ...valuesOf(latest), rule: null },
    event,
    () => {},
  );
  const [[resDetachName, resDetachInput]] = route(
    detachConflict.writes[0]?.call as TaskCall,
  );
  expect(resDetachName).toBe("setRecurrence");
  expect((resDetachInput as { payload: unknown }).payload).toEqual({
    from_version: 10,
    changes: {},
    recurrence: null,
  });

  const rawSaveConflict = harness({
    conflict: {
      latest,
      base: opened,
      values: draft.values,
      newer: false,
      action: "save",
    },
  });
  rawSaveConflict.controller.resolve(
    recurrence,
    { ...valuesOf(latest), rule: recurrence },
    event,
    () => {},
    undefined,
    "attach",
  );
  const [[overrideAttachName, overrideAttachInput]] = route(
    rawSaveConflict.writes[0]?.call as TaskCall,
  );
  expect(overrideAttachName).toBe("setRecurrence");
  expect((overrideAttachInput as { payload: unknown }).payload).toEqual({
    from_version: 10,
    changes: {},
    recurrence,
  });

  rawSaveConflict.controller.resolve(
    recurrence,
    { ...valuesOf(latest), rule: recurrence },
    event,
    () => {},
    undefined,
    "detach",
  );
  const [[overrideDetachKeepName]] = route(
    rawSaveConflict.writes[1]?.call as TaskCall,
  );
  expect(overrideDetachKeepName).toBe("setRecurrence");

  rawSaveConflict.controller.resolve(
    recurrence,
    { ...valuesOf(latest), rule: recurrence },
    event,
    () => {},
  );
  const [[plainSaveName]] = route(rawSaveConflict.writes[2]?.call as TaskCall);
  expect(plainSaveName).toBe("editSeries");
});
