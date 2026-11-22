import { expect, it } from "@effect/vitest";
import { conflictNotice, saveGate, savePlan } from "./conflict-guard.ts";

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
  expect(conflictNotice({ version: 9 } as never)).toBe(
    "Version 9 was accepted since you opened this Task. Your changes are kept and not sent. Review the conflict first.",
  );
});
