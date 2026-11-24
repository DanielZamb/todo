import { expect, it } from "@effect/vitest";
import type { ProfileSnapshot } from "@todo/client-core";
import type { Task } from "../tasks/commands.ts";
import { dependencyWrite, drawnVersions } from "../tasks/dependency-choices.ts";
import {
  openDependencyDialog,
  pressWrite,
} from "../tasks/dependency-dialog-state.ts";
import { route } from "../tasks/task-call-route.ts";
import type { EditorDraft } from "../tasks/task-editor-state.ts";
import { fixtureTask } from "../tasks/task-fixture.ts";
import {
  dirtyDraftTaskIds,
  GRAPH_EDIT_BUSY_REASON,
  GRAPH_EDIT_DIRTY_REASON,
  GRAPH_EDIT_MISSING_REASON,
  GRAPH_EDIT_READ_ONLY_REASON,
  graphEditGate,
  openGraphEditTarget,
  pendingTaskIds,
  resolveGraphTask,
  shouldCloseStageOnEscape,
} from "./graph-dependency-edit.ts";
import { cut, graphOf, id } from "./graph-fixture.ts";

const rootTask = fixtureTask({
  id: id("root"),
  title: "Root task",
  version: 9 as never,
});
const leftTask = fixtureTask({
  id: id("left"),
  title: "Left dependency",
  version: 3 as never,
});
const rightTask = fixtureTask({
  id: id("right"),
  title: "Right dependency",
  version: 5 as never,
});
const movedLeftTask = { ...leftTask, version: 12 as never };

const graph = graphOf(
  [rootTask, leftTask, rightTask],
  [
    ["root", "left"],
    ["left", "right"],
  ],
  "root",
);
const snapshot = {
  ...cut(
    [rootTask, leftTask, rightTask],
    [
      ["root", "left"],
      ["left", "right"],
    ],
  ),
  catalog: { projects: [] },
} as unknown as ProfileSnapshot;

const dirtyDraft = (task: Task, nextTitle: string): EditorDraft => ({
  base: task,
  values: {
    title: nextTitle,
    description: task.description,
    priority: task.priority,
    energy: task.energy,
  },
});

const cleanDraft = (task: Task): EditorDraft => ({
  base: task,
  values: {
    title: task.title,
    description: task.description,
    priority: task.priority,
    energy: task.energy,
  },
});

it("resolves target Tasks strictly by chosen ID and writes on the chosen Task's drawn Version", () => {
  const chosen = openGraphEditTarget(id("left"), snapshot, graph.report, {
    canWrite: true,
    online: true,
    hasSession: true,
  });
  if (!chosen) throw new Error("Expected left target");
  expect(chosen.id).toBe(id("left"));
  expect(chosen.version).toBe(3);

  // Opening for a non-root node draws THAT node's Version (3), never root's (9) or a newer snapshot (12).
  const drawn = drawnVersions(chosen, [{ task: rightTask, checked: true }]);
  expect(drawn.get(id("left"))).toBe(3);
  expect(drawn.get(id("right"))).toBe(5);

  const dependsPress = pressWrite(openDependencyDialog("dependsOn"), {
    canWrite: true,
    drawn,
    root: chosen.id,
    candidate: rightTask.id,
    checked: false,
  });
  expect(dependsPress?.dependent).toBe(id("left"));
  expect(dependsPress && route(dependsPress.call)).toEqual([
    [
      "undepend",
      {
        params: { profile: "profile-1", task: "left" },
        payload: { blocker_id: "right", from_version: 3 },
      },
    ],
  ]);

  // Switching direction to `blocks` writes on candidate (`right`) at its drawn Version (`5`).
  const blocksPress = pressWrite(openDependencyDialog("blocks"), {
    canWrite: true,
    drawn,
    root: chosen.id,
    candidate: rightTask.id,
    checked: true,
  });
  expect(blocksPress?.dependent).toBe(id("right"));
  expect(blocksPress && route(blocksPress.call)).toEqual([
    [
      "depend",
      {
        params: { profile: "profile-1", task: "right" },
        payload: { blocker_id: "left", from_version: 5 },
      },
    ],
  ]);

  // Even when live snapshot advances `left` to version 12, writes from the drawn map still use 3.
  const staleSnap = {
    ...snapshot,
    tasks: new Map([
      [rootTask.id, rootTask],
      [leftTask.id, movedLeftTask],
      [rightTask.id, rightTask],
    ]),
  } as unknown as ProfileSnapshot;
  expect(resolveGraphTask(id("left"), staleSnap, graph.report)?.version).toBe(
    12,
  );
  const drawnWrite = dependencyWrite(
    drawn,
    "dependsOn",
    chosen.id,
    rightTask.id,
    false,
  );
  expect(drawnWrite && route(drawnWrite)).toEqual(
    dependsPress && route(dependsPress.call),
  );
  expect(
    resolveGraphTask(id("missing"), snapshot, graph.report),
  ).toBeUndefined();
});

it("tracks parked and live unsaved drafts per Task and supersedes stale parked state on the open root", () => {
  const parked = new Map<Task["id"], EditorDraft>([
    [leftTask.id, dirtyDraft(leftTask, "Edited left")],
    [rightTask.id, cleanDraft(rightTask)],
    [rootTask.id, dirtyDraft(rootTask, "Stale parked root")],
  ]);
  // Live editor on `root` has a clean draft (e.g. just saved/discarded), superseding `parked.get(root)`.
  const dirtySet = dirtyDraftTaskIds(parked, {
    root: rootTask.id,
    draft: cleanDraft(rootTask),
  });
  expect(dirtySet.has(leftTask.id)).toBe(true);
  expect(dirtySet.has(rightTask.id)).toBe(false);
  expect(dirtySet.has(rootTask.id)).toBe(false);

  // Parked Series rule draft alone still marks that Task dirty.
  const ruleDraft: EditorDraft = {
    ...cleanDraft(rightTask),
    rule: { draft: {} as never, openedOn: undefined, base: rightTask },
  };
  expect(
    dirtyDraftTaskIds(new Map([[rightTask.id, ruleDraft]])).has(rightTask.id),
  ).toBe(true);

  // Live active dirty draft on `root` marks `root` dirty even when `parked` is empty.
  expect(
    dirtyDraftTaskIds(new Map(), {
      root: rootTask.id,
      draft: dirtyDraft(rootTask, "Live dirty"),
    }).has(rootTask.id),
  ).toBe(true);
});

it("gates graph Dependency editing cleanly for dirty drafts, pending writes, offline/read-only, and missing Tasks", () => {
  const dirtyDrafts = new Set([leftTask.id]);
  const pendingTasks = pendingTaskIds([
    { task: rightTask.id },
    { task: undefined },
  ]);

  const dirtyGate = graphEditGate({
    task: leftTask,
    canWrite: true,
    online: true,
    dirtyDrafts,
    pendingTasks,
    hasSession: true,
  });
  expect(dirtyGate).toEqual({
    allowed: false,
    kind: "dirty",
    reason: GRAPH_EDIT_DIRTY_REASON,
  });
  expect(
    openGraphEditTarget(leftTask.id, snapshot, graph.report, {
      canWrite: true,
      online: true,
      dirtyDrafts,
      pendingTasks,
      hasSession: true,
    }),
  ).toBeNull();

  // Sibling (`root`) without a dirty draft remains editable!
  expect(
    graphEditGate({
      task: rootTask,
      canWrite: true,
      online: true,
      dirtyDrafts,
      pendingTasks,
      hasSession: true,
    }),
  ).toEqual({ allowed: true, task: rootTask });

  expect(
    graphEditGate({
      task: rightTask,
      canWrite: true,
      online: true,
      dirtyDrafts,
      pendingTasks,
      hasSession: true,
    }),
  ).toEqual({
    allowed: false,
    kind: "busy",
    reason: GRAPH_EDIT_BUSY_REASON,
  });

  expect(
    graphEditGate({
      task: rootTask,
      canWrite: false,
      online: true,
      hasSession: true,
    }),
  ).toEqual({
    allowed: false,
    kind: "read_only",
    reason: GRAPH_EDIT_READ_ONLY_REASON,
  });

  expect(
    graphEditGate({
      task: undefined,
      canWrite: true,
      online: true,
      hasSession: true,
    }),
  ).toEqual({
    allowed: false,
    kind: "missing",
    reason: GRAPH_EDIT_MISSING_REASON,
  });
});

it("blocks stage Escape closing while the Dependency dialog or menu is open", () => {
  expect(
    shouldCloseStageOnEscape({
      key: "Escape",
      defaultPrevented: false,
      menuOpen: false,
      editOpen: true,
    }),
  ).toBe(false);
  expect(
    shouldCloseStageOnEscape({
      key: "Escape",
      defaultPrevented: false,
      menuOpen: true,
      editOpen: false,
    }),
  ).toBe(false);
  expect(
    shouldCloseStageOnEscape({
      key: "Escape",
      defaultPrevented: false,
      menuOpen: false,
      editOpen: false,
    }),
  ).toBe(true);
});
