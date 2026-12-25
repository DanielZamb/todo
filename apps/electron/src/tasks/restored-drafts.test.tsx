import { expect, it } from "@effect/vitest";
import { vi } from "vitest";
import type { Task } from "./commands.ts";
import { hookedReact, mountTree } from "./hook-harness.ts";
import type { KeptEditorDrafts } from "./restored-drafts.ts";
import type { EditorDraft } from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";

vi.mock("react", async (importOriginal) =>
  hookedReact(await importOriginal<typeof import("react")>()),
);

const { restoreDrafts, useRestoredWorkspace } = await import(
  "./restored-drafts.ts"
);
const { useCrossProfileDrafts } = await import("./use-cross-profile-drafts.ts");

const task = fixtureTask();
const version = (value: number) => value as Task["version"];
const edited = (title: string): EditorDraft => ({
  base: task,
  values: { ...task, title } as unknown as EditorDraft["values"],
});
const keep = (draft?: EditorDraft): KeptEditorDrafts => ({
  editors: new Map(draft ? [[draft.base.id, draft]] : []),
  opened: draft?.base.id,
  quickAdd: undefined,
});
const holding = (...tasks: readonly Task[]) =>
  ({ tasks: new Map(tasks.map((each) => [each.id, each])) }) as never;

it("opens the kept draft again on the Version that it started from", () => {
  const draft = edited("Call the bank today");
  const newer = fixtureTask({ version: version(5), title: "Call the bank" });
  const restored = restoreDrafts(keep(draft), holding(newer));
  expect(restored.opened).toBe(task.id);
  expect(restored.parked.get(task.id)).toBe(draft);
  expect(restored.parked.get(task.id)?.base.version).toBe(task.version);
  expect(restored.saved).toEqual([]);
});

it("drops a draft that was saved although its answer got lost", () => {
  const saved = fixtureTask({ version: version(3), title: "Call the bank" });
  const restored = restoreDrafts(keep(edited("Call the bank")), holding(saved));
  expect(restored.saved).toEqual([task.id]);
  expect(restored.parked.size).toBe(0);
  expect(restored.opened).toBeUndefined();
});

it("keeps the draft for a Task that is not there any more, and opens nothing", () => {
  const restored = restoreDrafts(keep(edited("Call the bank")), holding());
  expect(restored.parked.size).toBe(1);
  expect(restored.opened).toBeUndefined();
});

it("hands an editor draft from one workspace to the next until it is saved", async () => {
  const kept = keep();
  const session = { draftsFor: () => kept } as never;
  const snapshot = {
    profile_id: task.profile_id,
    tasks: new Map([[task.id, task]]),
  } as never;
  let drafts: ReturnType<typeof useCrossProfileDrafts> | undefined;
  let workspace: ReturnType<typeof useRestoredWorkspace> | undefined;
  function Workspace() {
    workspace = useRestoredWorkspace(session, snapshot, undefined);
    drafts = useCrossProfileDrafts({
      bridge: {},
      profileId: task.profile_id,
      profiles: [],
      quickOpen: false,
      parked: workspace.parked,
      selected: workspace.selected,
      kept: workspace.kept,
    });
    return null;
  }

  const first = mountTree(Workspace, {}, new Set());
  expect(workspace?.selected).toBeUndefined();
  const draft = edited("Call the bank today");
  drafts?.reportDirtyDraft(draft);
  first.unmount();

  const second = mountTree(Workspace, {}, new Set());
  expect(workspace?.selected).toBe(task.id);
  expect(workspace?.parked.get(task.id)).toBe(draft);

  // The editor drew the draft again, and then it was saved.
  drafts?.reportDirtyDraft(draft);
  drafts?.reportDirtyDraft(undefined);
  await Promise.resolve();
  second.unmount();
  mountTree(Workspace, {}, new Set());
  expect(workspace?.selected).toBeUndefined();
  expect(workspace?.parked.size).toBe(0);
});
