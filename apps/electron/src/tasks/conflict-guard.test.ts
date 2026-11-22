import { expect, it } from "@effect/vitest";
import {
  conflictFields,
  conflictNotice,
  saveGate,
  savePlan,
  startLabel,
} from "./conflict-guard.ts";
import { draftValues } from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";

const open = {
  canWrite: true,
  busy: false,
  unknown: false,
  dirty: true,
  conflict: false,
  attemptedTransition: false,
};

it("writes a dirty draft only when no conflict stands", () => {
  expect(savePlan(open)).toBe("edit");
  expect(savePlan({ ...open, dirty: false })).toBe("none");
});

it("never resends a draft against a Task that moved on, however dirty", () => {
  expect(savePlan({ ...open, conflict: true })).toBe("none");
  expect(saveGate({ ...open, conflict: true })).toEqual({
    canSave: false,
    blockedByConflict: true,
  });
});

it("still retries a transition after a conflict, which carries no draft", () => {
  expect(savePlan({ ...open, conflict: true, attemptedTransition: true })).toBe(
    "transition",
  );
  expect(
    saveGate({ ...open, conflict: true, attemptedTransition: true }),
  ).toEqual({ canSave: true, blockedByConflict: false });
});

it("waits while the Task is busy, offline or its outcome unknown", () => {
  for (const wait of [{ busy: true }, { canWrite: false }, { unknown: true }]) {
    expect(savePlan({ ...open, ...wait })).toBe("none");
    expect(
      savePlan({ ...open, ...wait, conflict: true, attemptedTransition: true }),
    ).toBe("none");
  }
});

it("names the Version that was accepted and says nothing was sent", () => {
  expect(conflictNotice({ version: 9 })).toBe(
    "Version 9 was accepted since you opened this Task. Your changes are kept and not sent. Review the conflict first.",
  );
  // N comes from the data, never a literal.
  expect(conflictNotice({ version: 41 })).toContain("Version 41 was accepted");
});

it("once reviewed, replaces the last sentence with the next step, Start from Version N", () => {
  expect(conflictNotice({ version: 9 }, true)).toBe(
    "Version 9 was accepted since you opened this Task. Your changes are kept and not sent. Start from Version 9 to apply your changes again.",
  );
  expect(conflictNotice({ version: 9 }, true)).not.toContain(
    "Review the conflict",
  );
  expect(startLabel({ version: 12 })).toBe("Start from Version 12");
});

const base = fixtureTask({
  version: 3 as never,
  description: "Notes",
  energy: 4,
});
const latest = fixtureTask({
  version: 5 as never,
  title: "Review the release metrics",
  description: "Changed elsewhere.",
  energy: 4,
});

it("lists a row for each field the draft would write that the latest accepted Task holds differently", () => {
  const values = {
    ...draftValues(base),
    title: "Reviewed metrics",
    priority: "P3" as const,
  };
  expect(conflictFields(base, values, latest)).toEqual([
    {
      key: "title",
      label: "Title",
      yours: "Reviewed metrics",
      latest: "Review the release metrics",
      hidden: false,
    },
    {
      key: "priority",
      label: "Priority",
      yours: "P3",
      latest: "P1",
      hidden: false,
    },
  ]);
});

it("leaves out a field the draft did not change, even if the other writer did, and one both sides set alike", () => {
  // The description differs from the latest only because the other writer changed it.
  expect(conflictFields(base, draftValues(base), latest)).toEqual([]);
  const same = { ...draftValues(base), title: latest.title };
  expect(conflictFields(base, same, latest)).toEqual([]);
});

it("keeps the description a hidden value and writes an empty or unset field as words", () => {
  const values = {
    ...draftValues(base),
    description: "My notes",
    energy: null,
  };
  const rows = conflictFields(base, values, latest);
  expect(rows.find(({ key }) => key === "description")).toMatchObject({
    hidden: true,
    yours: "My notes",
    latest: "Changed elsewhere.",
  });
  expect(rows.find(({ key }) => key === "energy")).toMatchObject({
    yours: "None",
    latest: "4",
    hidden: false,
  });
  const emptied = { ...draftValues(base), description: "" };
  expect(conflictFields(base, emptied, latest)[0]).toMatchObject({
    yours: "Empty",
  });
});
