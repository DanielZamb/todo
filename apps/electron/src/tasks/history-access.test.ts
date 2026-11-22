import { expect, it } from "@effect/vitest";
import {
  type Access,
  closeView,
  idle,
  openView,
  reconcile,
  release,
  tabSettled,
  viewSettled,
  watch,
} from "./history-access.ts";

const a = "task-a" as never;
const b = "task-b" as never;
const facts = (overrides: Partial<Parameters<typeof watch>[1]> = {}) => ({
  target: a,
  allowed: true,
  ...overrides,
});
const watching: Access = { ...idle, watching: a };
const watchingAndReading: Access = { ...idle, watching: a, tabReading: true };
const opened: Access = { ...idle, opened: a, viewReading: true };

it("starts a read when the History tab is chosen and nothing holds the entries", () => {
  expect(watch(idle, facts())).toEqual({
    access: { watching: a, tabReading: true, viewReading: false },
    effects: [{ type: "read", task: a, for: "tab" }],
  });
});

it("reads nothing when the entries are already held for the Task, and watches", () => {
  expect(watch(idle, facts({ held: { task: a } }))).toEqual({
    access: { watching: a, tabReading: false, viewReading: false },
    effects: [],
  });
});

it("reads when the held entries are another Task's", () => {
  expect(watch(idle, facts({ held: { task: b } })).effects).toEqual([
    { type: "read", task: a, for: "tab" },
  ]);
});

it("does nothing when there is no Task, the session cannot read, or the tab already watches", () => {
  expect(watch(idle, facts({ target: undefined }))).toEqual({
    access: idle,
    effects: [],
  });
  expect(watch(idle, facts({ allowed: false }))).toEqual({
    access: idle,
    effects: [],
  });
  expect(watch(watching, facts())).toEqual({ access: watching, effects: [] });
});

it("aborts the tab's read and clears the entries when the tab is left and the view is not open", () => {
  expect(release(watchingAndReading)).toEqual({
    access: idle,
    effects: [
      { type: "abort", reader: "tab" },
      { type: "clear", task: a },
    ],
  });
});

it("clears the entries without aborting when the tab's read already settled", () => {
  expect(release(watching).effects).toEqual([{ type: "clear", task: a }]);
});

it("keeps the read and the entries for the view when the tab is left while the view is open on the same Task", () => {
  expect(
    release({ ...watchingAndReading, opened: a, viewReading: true }),
  ).toEqual({
    access: { opened: a, tabReading: false, viewReading: true },
    effects: [],
  });
});

it("clears what the tab held even when the view is open on another Task", () => {
  expect(release({ ...watching, opened: b }).effects).toEqual([
    { type: "clear", task: a },
  ]);
});

it("does nothing to release a tab that was not watching", () => {
  expect(release(idle)).toEqual({ access: idle, effects: [] });
});

it("opens the view with a read of its own when nothing holds the entries", () => {
  expect(openView(idle, facts())).toEqual({
    access: { opened: a, tabReading: false, viewReading: true },
    effects: [{ type: "read", task: a, for: "view" }],
  });
});

it("opens the view on the tab's entries, loaded or loading, without a second read", () => {
  expect(openView(watching, facts({ held: { task: a } }))).toEqual({
    access: { watching: a, opened: a, tabReading: false, viewReading: true },
    effects: [],
  });
  expect(
    openView(watchingAndReading, facts({ held: { task: a } })).effects,
  ).toEqual([]);
});

it("reads for the view when the tab watches but the entries are not held yet", () => {
  expect(openView(watching, facts()).effects).toEqual([
    { type: "read", task: a, for: "view" },
  ]);
});

it("ignores a second request while the view is opening or open, and when History cannot be read", () => {
  expect(openView(opened, facts())).toEqual({ access: opened, effects: [] });
  expect(openView({ ...idle, opened: a }, facts()).effects).toEqual([]);
  expect(openView(idle, facts({ allowed: false })).effects).toEqual([]);
  expect(openView(idle, facts({ target: undefined })).effects).toEqual([]);
});

it("aborts the view's read and clears the entries on Back when the tab is not watching", () => {
  expect(closeView(opened)).toEqual({
    access: idle,
    effects: [
      { type: "abort", reader: "view" },
      { type: "clear", task: a },
    ],
  });
});

it("leaves the read and the entries to the tab on Back when it still watches that Task", () => {
  expect(closeView({ ...watching, opened: a, viewReading: true })).toEqual({
    access: { watching: a, tabReading: false, viewReading: false },
    effects: [],
  });
});

it("does nothing on Back when the view is not open", () => {
  expect(closeView(watching)).toEqual({ access: watching, effects: [] });
});

it("closes the view when the entries it drew went away, and clears them unless the tab watches", () => {
  expect(reconcile(opened, facts())).toEqual({
    access: idle,
    effects: [
      { type: "abort", reader: "view" },
      { type: "clear", task: a },
    ],
  });
  expect(
    reconcile({ ...watching, opened: a, viewReading: true }, facts()).effects,
  ).toEqual([{ type: "abort", reader: "view" }]);
});

it("closes the view when History can no longer be read or the Task is another", () => {
  expect(
    reconcile(opened, facts({ held: { task: a }, allowed: false })).access
      .opened,
  ).toBeUndefined();
  expect(
    reconcile(opened, facts({ held: { task: a }, target: b })).access.opened,
  ).toBeUndefined();
});

it("keeps the view while its entries are held, loading or loaded", () => {
  expect(reconcile(opened, facts({ held: { task: a } }))).toEqual({
    access: opened,
    effects: [],
  });
});

it("reads again for a watching tab whose entries went away, once, and not while a read is in flight", () => {
  expect(reconcile(watching, facts())).toEqual({
    access: watchingAndReading,
    effects: [{ type: "read", task: a, for: "retry" }],
  });
  expect(reconcile(watchingAndReading, facts()).effects).toEqual([]);
  expect(reconcile(watching, facts({ held: { task: a } })).effects).toEqual([]);
  expect(reconcile(watching, facts({ allowed: false })).effects).toEqual([]);
  expect(reconcile(watching, facts({ target: b })).effects).toEqual([]);
});

it("marks a settled read", () => {
  expect(tabSettled(watchingAndReading)).toEqual(watching);
  expect(tabSettled(watching)).toBe(watching);
  expect(viewSettled(opened)).toEqual({ ...idle, opened: a });
  expect(viewSettled(idle)).toBe(idle);
});
