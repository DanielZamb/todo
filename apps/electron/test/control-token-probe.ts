import assert from "node:assert/strict";
import { type authWindow, object } from "./auth-window.ts";

export async function expectControlRadius(
  win: Awaited<ReturnType<typeof authWindow>>,
  stage: string,
  expected: readonly string[],
  report: (fields: object) => void,
  checked?: string,
) {
  const observed = await win.evaluate(`Array.from(
    document.querySelectorAll('button, [role="button"], [role="switch"]')
  ).flatMap(element => {
    const style = getComputedStyle(element);
    if (!element.getClientRects().length ||
      style.visibility !== 'visible' ||
      element.closest('[hidden], [inert]') ||
      element.closest('.task-editor-ask, .task-editor-drills, .task-editor-nav, .task-check')) return [];
    return [{
      name: element.getAttribute('aria-label') ?? element.textContent.trim(),
      slot: element.getAttribute('data-slot'),
      checked: element.getAttribute('aria-checked'),
      radii: [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomRightRadius,
        style.borderBottomLeftRadius,
      ],
    }];
  })`);
  assert.ok(Array.isArray(observed) && observed.length > 0);
  const controls = observed.map(object);
  for (const name of expected)
    assert.ok(
      controls.some((control) => control.name === name),
      `${stage} includes ${name}`,
    );
  for (const { name, radii } of controls)
    assert.deepEqual(
      radii,
      ["7.2px", "7.2px", "7.2px", "7.2px"],
      `${stage} control ${name}`,
    );
  if (checked !== undefined)
    assert.equal(
      controls.find(({ name }) => name === checked)?.checked,
      "true",
      `${stage} switch checked`,
    );
  report({ kind: "shared-control-token", stage, controls });
}
