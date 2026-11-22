import { expect, it } from "@effect/vitest";
import { HttpRefusal, type IntentOutcome } from "@todo/client-core";
import type { Task } from "./commands.ts";
import { drawnVersions } from "./dependency-choices.ts";
import {
  changeDirection,
  changeQuery,
  dismissFailure,
  type Finished,
  finishWrite,
  isAttempted,
  openDependencyDialog,
  pressWrite,
  readOnlyNotice,
  reload,
  rowDisabled,
  startWrite,
  writesHeld,
} from "./dependency-dialog-state.ts";
import { route } from "./task-call-route.ts";
import { fixtureTask } from "./task-fixture.ts";

// The Dependency dialog's steps (P1 8ee817a3), each from the state it leaves: candidate 16's controller without its requests.
const id = (name: string) => name as Task["id"];
const root = id("root");
const post = fixtureTask({ id: id("post"), title: "Publish the launch post" });
const checklist = fixtureTask({
  id: id("checklist"),
  title: "Write the checklist",
});
const warning = {
  code: "redundant_dependency",
  message: "x",
  dependent_id: id("root"),
  blocker_id: id("post"),
  path: [id("root"), id("checklist"), id("post")],
} as never;
const settled = (warnings?: readonly never[]): IntentOutcome => ({
  kind: "settled",
  operation_position: { generation: "G", seq: 1 },
  ...(warnings ? { warnings } : {}),
});
const refused = (status: number): IntentOutcome => ({
  kind: "refused",
  reason: "x",
  current: null,
  refusal: new HttpRefusal(status, {}),
});
const finished = (
  outcome: IntentOutcome,
  over: Partial<Finished> = {},
): Finished => ({
  candidate: id("post"),
  checked: true,
  dependent: root,
  task: post,
  outcome,
  tasks: [post],
  ...over,
});

it("opens on the direction it is given, with nothing pending or said", () => {
  expect(openDependencyDialog()).toEqual({
    direction: "dependsOn",
    query: "",
    pending: new Map(),
    conflicts: new Set(),
    failure: undefined,
    attempted: undefined,
    warnings: [],
    notice: "",
  });
  expect(openDependencyDialog("blocks").direction).toBe("blocks");
});

it("clears what was said when the direction changes, and keeps the held rows", () => {
  const said = finishWrite(
    startWrite(openDependencyDialog(), id("post"), true),
    finished(refused(409)),
  );
  const next = changeDirection(said, "blocks");
  expect(next).toMatchObject({
    direction: "blocks",
    failure: undefined,
    attempted: undefined,
    warnings: [],
    notice: "",
  });
  expect(next.conflicts).toEqual(new Set([root]));
});

it("clears the notice and the warnings of a settled write when the direction changes", () => {
  const said = finishWrite(
    startWrite(openDependencyDialog(), id("post"), true),
    finished(settled([warning])),
  );
  expect(said).toMatchObject({
    notice: "Dependency added",
    warnings: [warning],
  });
  expect(changeDirection(said, "blocks")).toMatchObject({
    notice: "",
    warnings: [],
  });
});

it("keeps the search text", () => {
  expect(changeQuery(openDependencyDialog(), "launch").query).toBe("launch");
});

it("marks the row pending with the state it is being given, and clears what was said", () => {
  const said = finishWrite(
    startWrite(openDependencyDialog(), id("post"), true),
    finished(settled([warning])),
  );
  expect(said.notice).not.toBe("");
  const next = startWrite(said, id("checklist"), false);
  expect(next.pending).toEqual(new Map([[id("checklist"), false]]));
  expect(next).toMatchObject({ notice: "", warnings: [], failure: undefined });
});

it("holds every row while a write to the root is in flight, in the direction where the root is the dependent", () => {
  const writing = startWrite(
    openDependencyDialog("dependsOn"),
    id("post"),
    true,
  );
  expect(rowDisabled(writing, root, id("post"))).toBe(true);
  expect(rowDisabled(writing, root, id("checklist"))).toBe(true);
  expect(rowDisabled(openDependencyDialog("dependsOn"), root, id("post"))).toBe(
    false,
  );
});

it("holds only the row being written where each row is its own dependent", () => {
  const writing = startWrite(openDependencyDialog("blocks"), id("post"), true);
  expect(rowDisabled(writing, root, id("post"))).toBe(true);
  expect(rowDisabled(writing, root, id("checklist"))).toBe(false);
});

it("says what a settled write did, with the warnings it carried", () => {
  const added = finishWrite(
    startWrite(openDependencyDialog(), id("post"), true),
    finished(settled([warning])),
  );
  expect(added).toMatchObject({
    notice: "Dependency added",
    warnings: [warning],
  });
  expect(added.pending.size).toBe(0);
  const removed = finishWrite(
    startWrite(openDependencyDialog(), id("post"), false),
    finished(settled(), { checked: false }),
  );
  expect(removed).toMatchObject({ notice: "Dependency removed", warnings: [] });
});

it("says an edge that was already there, or already gone, and frees the row", () => {
  const linked = finishWrite(
    startWrite(openDependencyDialog(), id("post"), true),
    finished({ kind: "unchanged" }),
  );
  expect(linked).toMatchObject({ notice: "Already linked", warnings: [] });
  expect(linked.pending.size).toBe(0);
  expect(
    finishWrite(
      startWrite(openDependencyDialog(), id("post"), false),
      finished({ kind: "unchanged" }, { checked: false }),
    ).notice,
  ).toBe("Already removed");
});

it("holds the dependent a Conflict refused until Reload, and names the Task", () => {
  const state = finishWrite(
    startWrite(openDependencyDialog("blocks"), id("post"), true),
    finished(refused(409), { dependent: id("post") }),
  );
  expect(state.failure?.kind).toBe("conflict");
  expect(state.attempted).toEqual({ task: post, action: "add" });
  expect(state.conflicts).toEqual(new Set([id("post")]));
  expect(rowDisabled(state, root, id("post"))).toBe(true);
  expect(rowDisabled(state, root, id("checklist"))).toBe(false);
  expect(state.pending.size).toBe(0);
});

it("does not hold a row for a refusal that is not a Conflict, and names what was being done", () => {
  const state = finishWrite(
    startWrite(openDependencyDialog(), id("post"), false),
    finished(refused(403), { checked: false }),
  );
  expect(state.failure?.kind).toBe("message");
  expect(state.attempted).toEqual({ task: post, action: "remove" });
  expect(state.conflicts.size).toBe(0);
  expect(rowDisabled(state, root, id("post"))).toBe(false);
});

it("answers a Conflict only with Reload, which frees the rows and clears the refusal", () => {
  const state = finishWrite(
    startWrite(openDependencyDialog(), id("post"), true),
    finished(refused(409)),
  );
  expect(dismissFailure(state)).toBe(state);
  expect(reload(state)).toMatchObject({
    failure: undefined,
    attempted: undefined,
  });
  expect(reload(state).conflicts.size).toBe(0);
});

it("dismisses a refusal that is not a Conflict", () => {
  const state = finishWrite(
    startWrite(openDependencyDialog(), id("checklist"), true),
    finished(refused(422), { candidate: id("checklist"), task: checklist }),
  );
  expect(state.failure).toBeDefined();
  expect(dismissFailure(state)).toMatchObject({
    failure: undefined,
    attempted: undefined,
  });
});

// What a press does (P1 8ee817a3): the write at the Version drawn, on the right dependent, or nothing.
const drawn = drawnVersions(root_(), [{ task: post, checked: false }]);
function root_() {
  return fixtureTask({
    id: root,
    title: "Prepare launch notes",
    version: 3 as never,
  });
}
const press = (
  state = openDependencyDialog(),
  over: Partial<Parameters<typeof pressWrite>[1]> = {},
) =>
  pressWrite(state, {
    canWrite: true,
    drawn,
    root,
    candidate: id("post"),
    checked: true,
    ...over,
  });

it("writes a press at the Version drawn, on the root in dependsOn and on the row in blocks", () => {
  const depends = press();
  expect(depends?.dependent).toBe(root);
  expect(depends && route(depends.call)).toEqual([
    [
      "depend",
      {
        params: { profile: "profile-1", task: "root" },
        payload: { blocker_id: "post", from_version: 3 },
      },
    ],
  ]);
  const blocks = press(openDependencyDialog("blocks"), { checked: false });
  expect(blocks?.dependent).toBe(id("post"));
  expect(blocks && route(blocks.call)).toEqual([
    [
      "undepend",
      {
        params: { profile: "profile-1", task: "post" },
        payload: { blocker_id: "root", from_version: post.version },
      },
    ],
  ]);
});

it("writes nothing when the Task cannot be written to, the row is held, or the dependent was not drawn", () => {
  expect(press(undefined, { canWrite: false })).toBeUndefined();
  expect(
    press(startWrite(openDependencyDialog(), id("checklist"), true)),
  ).toBeUndefined();
  expect(press(undefined, { drawn: new Map() })).toBeUndefined();
  expect(press(undefined, { candidate: id("ghost"), drawn })).toMatchObject({
    dependent: root,
  });
  expect(
    press(openDependencyDialog("blocks"), { candidate: id("ghost") }),
  ).toBeUndefined();
});

// What the editor tells the dialog about writing: `canWrite` (the Task can be written to from here at all) and `busy` (a write on it is
// in flight, the dialog's own included). A write in flight holds the rows; it is not a reason to say the Task is read-only or offline.
it("says read-only only when the Task cannot be written to, never for a write in flight", () => {
  expect(readOnlyNotice({ canWrite: true, busy: false })).toBe(false);
  expect(readOnlyNotice({ canWrite: true, busy: true })).toBe(false);
  expect(readOnlyNotice({ canWrite: false, busy: false })).toBe(true);
  expect(readOnlyNotice({ canWrite: false, busy: true })).toBe(true);
});

it("holds the rows when the Task cannot be written to or while a write on it is in flight", () => {
  expect(writesHeld({ canWrite: true, busy: false })).toBe(false);
  expect(writesHeld({ canWrite: true, busy: true })).toBe(true);
  expect(writesHeld({ canWrite: false, busy: false })).toBe(true);
  expect(writesHeld({ canWrite: false, busy: true })).toBe(true);
});

it("marks the row whose write was refused for as long as its refusal stands", () => {
  const refusedState = finishWrite(
    startWrite(openDependencyDialog(), id("post"), true),
    finished(refused(422)),
  );
  expect(refusedState.failure).toBeDefined();
  expect(isAttempted(refusedState, id("post"))).toBe(true);
  expect(isAttempted(refusedState, id("checklist"))).toBe(false);
  expect(isAttempted(dismissFailure(refusedState), id("post"))).toBe(false);
  // The mark needs both the refusal and the Task it is about.
  expect(
    isAttempted(
      { failure: undefined, attempted: refusedState.attempted },
      id("post"),
    ),
  ).toBe(false);
  expect(
    isAttempted(
      { failure: refusedState.failure, attempted: undefined },
      id("post"),
    ),
  ).toBe(false);
  expect(isAttempted(openDependencyDialog(), id("post"))).toBe(false);
});
