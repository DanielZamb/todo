import { expect, it } from "@effect/vitest";
import type { Transition } from "./commands.ts";
import {
  conflictLatest,
  conflictNotice,
  conflictPanelShown,
  escapeIsBack,
  focusTarget,
  resolutionCall,
  saveGate,
  savePlan,
  standingConflict,
} from "./conflict-guard.ts";
import { valuesOf } from "./conflict-merge.ts";
import { route } from "./task-call-route.ts";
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

it("opens the Conflict resolution view instead of resending a draft against a Task that moved on", () => {
  expect(savePlan({ ...open, conflict: true })).toBe("review");
  expect(saveGate({ ...open, conflict: true })).toEqual({ canSave: true });
  // Nothing to review when there is no draft and no refused action.
  expect(savePlan({ ...open, conflict: true, dirty: false })).toBe("none");
});

it("reviews a refused transition too, which carries no draft", () => {
  expect(
    savePlan({
      ...open,
      dirty: false,
      conflict: true,
      attemptedTransition: true,
    }),
  ).toBe("review");
});

it("waits while the Task is busy, offline or its outcome unknown", () => {
  for (const wait of [{ busy: true }, { canWrite: false }, { unknown: true }]) {
    expect(savePlan({ ...open, ...wait })).toBe("none");
    expect(
      savePlan({ ...open, ...wait, conflict: true, attemptedTransition: true }),
    ).toBe("none");
    expect(saveGate({ ...open, ...wait, conflict: true })).toEqual({
      canSave: false,
    });
  }
});

it("names the Version that was accepted and says nothing was sent", () => {
  expect(conflictNotice({ version: 9 })).toBe(
    "Version 9 was accepted since you opened this Task. Your changes are kept and not sent. Review the conflict to choose what to keep.",
  );
  // N comes from the data, never a literal.
  expect(conflictNotice({ version: 41 })).toContain("Version 41 was accepted");
});

const started = fixtureTask({ version: 3 as never });
const latest = fixtureTask({
  version: 8 as never,
  title: "Review the release metrics",
  priority: "P3",
});

it("sends the resolution at the latest Version, never at the one the draft started from", () => {
  const merged = valuesOf({ ...latest, title: "Reviewed metrics" });
  const [[name, input]] = route(resolutionCall(latest, merged));
  expect(name).toBe("edit");
  expect(input).toMatchObject({
    params: { task: latest.id },
    payload: { from_version: 8, changes: { title: "Reviewed metrics" } },
  });
  expect((input as { payload: { changes: object } }).payload.changes).toEqual({
    title: "Reviewed metrics",
  });
});

it("sends only what the merge changed from the latest: taking theirs for every field sends no change", () => {
  const [[, input]] = route(resolutionCall(latest, valuesOf(latest)));
  expect((input as { payload: { changes: object } }).payload.changes).toEqual(
    {},
  );
});

it("retries a refused transition at the latest Version, with no draft", () => {
  for (const action of ["complete", "cancel", "reopen"] as Transition[]) {
    const [[name, input]] = route(
      resolutionCall(latest, valuesOf(started), action),
    );
    expect(name).toBe("transition");
    expect((input as { payload: unknown }).payload).toEqual({
      from_version: 8,
      action,
    });
  }
});

it("takes Escape as Back only while the view is open and focus is inside it", () => {
  expect(escapeIsBack(true, true)).toBe(true);
  expect(escapeIsBack(true, false)).toBe(false);
  expect(escapeIsBack(false, true)).toBe(false);
  expect(escapeIsBack(false, false)).toBe(false);
});

it("gives focus back to the control that opened the view, or to the editor when that control is gone", () => {
  const opener = { isConnected: true, name: "Review conflict" };
  const editor = { isConnected: true, name: "editor" };
  expect(focusTarget(opener, editor)).toBe(opener);
  expect(focusTarget({ ...opener, isConnected: false }, editor)).toBe(editor);
  expect(focusTarget(null, editor)).toBe(editor);
  expect(focusTarget(null, null)).toBeNull();
});

it("freezes the latest Task at the refusal: a newer Version in the snapshot is only noted, never swapped in", () => {
  const refused = fixtureTask({
    version: 5 as never,
    title: "Named by the refusal",
  });
  const same = conflictLatest(refused, { version: 5 as never });
  expect(same).toEqual({ latest: refused, newer: false });
  const older = conflictLatest(refused, { version: 3 as never });
  expect(older.newer).toBe(false);
  const arrived = conflictLatest(refused, { version: 6 as never });
  expect(arrived.latest).toBe(refused);
  expect(arrived.latest?.version).toBe(5);
  expect(arrived.newer).toBe(true);
  expect(conflictLatest(undefined, { version: 6 as never })).toEqual({
    latest: undefined,
    newer: false,
  });
});

it("keeps the conflict the person is choosing against while the answering write is in flight or did not settle, so the view is there for the next refusal or the error", () => {
  const named = fixtureTask({ version: 5 as never });
  const kept = fixtureTask({ version: 4 as never });
  // A refusal names one: it is the conflict, whatever was kept.
  expect(standingConflict(named, kept, "refused")).toBe(named);
  // No refusal now: the kept one stands while the write is pending, failed, unknown or out of scope.
  for (const state of ["pending", "failed", "unknown", "stale_scope"] as const)
    expect(standingConflict(undefined, kept, state)).toBe(kept);
  // It ends when a write settled, when nothing is in flight, and when a refusal named no Version.
  for (const state of ["settled", "idle", "refused"] as const)
    expect(standingConflict(undefined, kept, state)).toBeUndefined();
  // Nothing kept, nothing to stand.
  expect(standingConflict(undefined, undefined, "pending")).toBeUndefined();
});

it("says the conflict once: the editor's note is not shown while the Series dialog, which owns the refusal, is open", () => {
  const latest = fixtureTask({ version: 3 as never });
  // The dialog is closed: the editor's own note is shown for a standing conflict.
  expect(conflictPanelShown(latest, false)).toBe(true);
  // The dialog is open: the dialog says it, and the editor behind the modal does not say it again.
  expect(conflictPanelShown(latest, true)).toBe(false);
  // No conflict, no note, with the dialog open or not.
  expect(conflictPanelShown(undefined, false)).toBe(false);
  expect(conflictPanelShown(undefined, true)).toBe(false);
});

it("opens the Series dialog on a parked rule that has no field to send, and writes or reviews otherwise", () => {
  // Only a rule is parked: Save cannot send it, so it opens the dialog on it.
  expect(savePlan({ ...open, ruleOnly: true })).toBe("series");
  // Fields are dirty as well (or alone): the edit goes out, at the draft's base.
  expect(savePlan({ ...open, ruleOnly: false })).toBe("edit");
  // A standing conflict is reviewed first, whatever is parked.
  expect(savePlan({ ...open, ruleOnly: true, conflict: true })).toBe("review");
  // Nothing parked, nothing to do; and a locked editor does nothing.
  expect(savePlan({ ...open, dirty: false, ruleOnly: false })).toBe("none");
  expect(savePlan({ ...open, ruleOnly: true, canWrite: false })).toBe("none");
});
