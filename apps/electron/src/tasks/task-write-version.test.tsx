import { expect, it } from "@effect/vitest";
import type { IntentOutcome } from "@todo/client-core";
import { vi } from "vitest";
import type { Task } from "./commands.ts";
import { hookedReact, mountTree } from "./hook-harness.ts";
import type { EditorDraft } from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";
import type { WriteState } from "./task-write.ts";

vi.mock("react", async (importOriginal) =>
  hookedReact(await importOriginal<typeof import("react")>()),
);

const { settledByVersion, useTaskListWrites, useTaskWrite } = await import(
  "./task-write.ts"
);
const { useVersionSettles } = await import("./use-version-settles.ts");

const at = (version: number) =>
  fixtureTask({ version: version as Task["version"] });
const unknown = {
  kind: "unknown",
  code: "write_outcome_unknown",
  reason: "Check History before trying again.",
} as unknown as IntentOutcome;
const refused = {
  kind: "refused",
  code: "conflict",
} as unknown as IntentOutcome;
const category = { inventory_id: "I09", subtype: "editTask" } as never;

function answering(outcome: IntentOutcome) {
  const calls: unknown[] = [];
  return {
    calls,
    session: {
      submitTaskIntent: (_profile: unknown, call: unknown) => {
        calls.push(call);
        return { id: calls.length, result: Promise.resolve(outcome) };
      },
    } as never,
  };
}
const answered = async () => {
  for (let turn = 0; turn < 3; turn++) await Promise.resolve();
};

it("only a higher Version than the one that was sent settles a lost answer", () => {
  expect(settledByVersion(unknown, 2, 2)).toBe(unknown);
  expect(settledByVersion(unknown, 2, 1)).toBe(unknown);
  expect(settledByVersion(unknown, 2, 3)).toEqual({ kind: "idle" });
  expect(settledByVersion({ kind: "stale_scope" }, 2, 3)).toEqual({
    kind: "idle",
  });
  expect(settledByVersion(unknown, undefined, 3)).toBe(unknown);
  expect(settledByVersion(unknown, 2, undefined)).toBe(unknown);
  expect(settledByVersion(refused, 2, 3)).toBe(refused);
});

it("unlocks the open Task when its higher Version arrives", async () => {
  const { calls, session } = answering(unknown);
  let write: ReturnType<typeof useTaskWrite> | undefined;
  function Editor({ task }: { task: Task }) {
    write = useTaskWrite(session, task.profile_id, undefined, {
      version: task.version,
    });
    return null;
  }
  const editor = mountTree(Editor, { task: at(2) }, new Set());
  const send = () =>
    write?.submit({} as never, at(2).id, category, undefined) ?? false;
  expect(send()).toBe(true);
  await answered();
  expect(write?.state.kind).toBe("unknown");
  expect(send()).toBe(false);

  editor.rerender({ task: at(3) });
  expect(write?.state.kind).toBe("idle");
  expect(send()).toBe(true);
  expect(calls).toHaveLength(2);

  // The second write was sent at Version 3, so Version 3 says nothing about it.
  await answered();
  expect(write?.state.kind).toBe("unknown");
});

it("unlocks a row in the list the same way", async () => {
  const { calls, session } = answering(unknown);
  let writes: ReturnType<typeof useTaskListWrites> | undefined;
  function List() {
    writes = useTaskListWrites(session, undefined, { current: null });
    return null;
  }
  mountTree(List, {}, new Set());
  const send = (task: Task) =>
    writes?.submit(task, {} as never, category, undefined as never, null);
  expect(send(at(2))).toBe(true);
  await answered();
  expect(writes?.stateFor(at(2).id, 2)).toBe(unknown);
  expect(send(at(2))).toBe(false);
  expect(writes?.stateFor(at(3).id, 3)).toEqual({ kind: "idle" });
  expect(send(at(3))).toBe(true);
  expect(calls).toHaveLength(2);
});

it("takes a saved field out of the draft after the lost answer, and leaves one that differs", () => {
  const draft = (title: string): EditorDraft => ({
    base: at(2),
    values: { ...at(2), title } as unknown as EditorDraft["values"],
  });
  function settle(task: Task, fields: EditorDraft) {
    const actions: unknown[] = [];
    let forgotten = 0;
    function Editor({ state, now }: { state: WriteState; now: Task }) {
      useVersionSettles({
        state,
        task: now,
        fields,
        dispatch: (action) => actions.push(action),
        forgetAttempt: () => {
          forgotten++;
        },
      });
      return null;
    }
    const editor = mountTree<{ state: WriteState; now: Task }>(
      Editor,
      { state: unknown, now: at(2) },
      new Set(),
    );
    expect(forgotten).toBe(0);
    editor.rerender({ state: { kind: "idle" }, now: task });
    editor.rerender({ state: { kind: "idle" }, now: task });
    expect(forgotten).toBe(1);
    return actions;
  }
  const saved = fixtureTask({
    version: 3 as Task["version"],
    title: "Call the bank",
  });
  expect(settle(saved, draft("Call the bank"))).toEqual([
    { type: "savedFields" },
  ]);
  expect(settle(saved, draft("Call the bank today"))).toEqual([]);
});
