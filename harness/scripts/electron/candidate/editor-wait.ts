import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import {
  editorVersionExpression,
  evaluate,
  readEditorVersion,
} from "../rewrite-history-observation.ts";

// An `editor-version` step: the rewrite editor's header reads `<status> · Version N` and its Task actions menu is
// enabled once the write settled. The step waits for both, and fails if the selected Task changed meanwhile.
// The Task id is the editor's record at the end of the details (`TaskIdRecord`), not its header: commit 756c73b moved it.
export const editorState = `(() => {
  const editor = document.querySelector('section[aria-labelledby="task-editor-title"]');
  const header = editor?.querySelector(":scope > header");
  const buttons = Array.from(header?.querySelectorAll("button") ?? [])
    .filter(button => button.getAttribute("aria-label") === "Task actions" || button.textContent?.trim() === "Task actions");
  const button = buttons.length === 1 ? buttons[0] : null;
  return {
    text: ${editorVersionExpression},
    taskId: editor?.querySelector(".task-id-record code")?.textContent ?? null,
    enabled: button !== null && !button.disabled && button.getAttribute("aria-disabled") !== "true",
  };
})()`;

export async function waitForEditorCommit({
  context,
  page,
  driver,
  taskId,
  waitMs = 6000,
}: {
  context: { input: unknown; signal: AbortSignal };
  page: { command: Parameters<typeof evaluate>[0] };
  driver: (context: never) => Promise<unknown>;
  taskId: string;
  waitMs?: number;
}) {
  const { text } = readEditorVersion(context.input);
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(waitMs)]);
  for (const [role, name] of [
    ["region", "Edit task"],
    ["button", "Task actions"],
  ])
    await driver({
      ...context,
      signal,
      input: { kind: "read", role, name },
    } as never);
  for (;;) {
    const state = (await evaluate(page.command, editorState, signal)) as {
      text: string;
      taskId: string | null;
      enabled: boolean;
    };
    assert.equal(
      state.taskId,
      taskId,
      "The selected Task changed during the write",
    );
    if (state.text === text && state.enabled === true)
      return { kind: "editor-version", text, enabled: true, taskId };
    await delay(25, undefined, { signal });
  }
}
