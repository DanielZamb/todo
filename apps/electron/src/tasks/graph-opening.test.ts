import { expect, it } from "@effect/vitest";
import type { Task } from "./commands.ts";
import { focusAfterGraph, launchGraph, leaveGraph } from "./graph-opening.ts";

const post = "post" as Task["id"];
const roadmap = "roadmap" as Task["id"];
const draft = { title: "Publish the launch post, again" };

it("opens the stage on the selected Task with its draft", () => {
  expect(launchGraph(post, false, draft)).toEqual({ root: post, draft });
  expect(launchGraph(post, false, undefined)).toEqual({
    root: post,
    draft: undefined,
  });
});

it("does not open the stage while Quick add is open, or with no Task selected", () => {
  expect(launchGraph(post, true, draft)).toBeUndefined();
  expect(launchGraph(undefined, false, draft)).toBeUndefined();
});

it("closes onto the editor under the stage when no Task is named, and focus goes back to the trigger", () => {
  expect(leaveGraph({ root: post, draft }, post, undefined)).toEqual({
    kind: "close",
  });
});

it("closes onto the editor when the Task named is the one already open", () => {
  expect(leaveGraph({ root: post, draft }, post, post)).toEqual({
    kind: "close",
  });
});

it("opens another Task with the draft of the Task being left, to park it, and Back returns to that Task's row", () => {
  const leave = leaveGraph({ root: post, draft }, post, roadmap);
  expect(leave).toEqual({
    kind: "open",
    id: roadmap,
    draft,
    returnTo: { id: roadmap, group: undefined },
  });
});

it("opens another Task even when the Task being left had no draft", () => {
  const leave = leaveGraph({ root: post, draft: undefined }, post, roadmap);
  expect(leave).toMatchObject({ kind: "open", id: roadmap, draft: undefined });
});

it("opens another Task when the Task under the stage is gone", () => {
  expect(leaveGraph({ root: post, draft }, undefined, roadmap)).toMatchObject({
    kind: "open",
    id: roadmap,
  });
});

it("returns focus to the control that opened the stage while it is there, and to Quick add when it is not", () => {
  const arrow = { name: "arrow", usable: true };
  const gone = { name: "arrow", usable: false };
  const add = { name: "add", usable: true };
  const usable = (control: { usable: boolean }) => control.usable;
  expect(focusAfterGraph(arrow, usable, add)).toBe(arrow);
  expect(focusAfterGraph(gone, usable, add)).toBe(add);
  expect(focusAfterGraph(null, usable, add)).toBe(add);
  expect(focusAfterGraph(undefined, usable, add)).toBe(add);
  expect(focusAfterGraph(null, usable, null)).toBeNull();
});
