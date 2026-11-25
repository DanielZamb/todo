import { Schema } from "effect";
import { withCleanup } from "../../../src/cleanup-error.mjs";
import type { ElectronWindow } from "../../../src/electron/driver.ts";

export type PageCommand = (
  method: string,
  args: Schema.Json,
  signal: AbortSignal,
) => Promise<unknown>;

export type TaskGroupRowSnapshot = {
  readonly title: string;
  readonly closed: boolean;
  readonly blocked: boolean;
};

export type TaskGroupSnapshot = {
  readonly name: string;
  readonly rows: readonly TaskGroupRowSnapshot[];
};

export type AdaptedElectronWindow = ElectronWindow & {
  readonly command: PageCommand;
  readText(node: number, signal: AbortSignal): Promise<string | undefined>;
  select(node: number, value: string, signal: AbortSignal): Promise<void>;
  press(
    key: string,
    node: number | undefined,
    signal: AbortSignal,
  ): Promise<void>;
  readTaskGroups(signal: AbortSignal): Promise<TaskGroupSnapshot[]>;
};

export const keySpecs: Readonly<
  Record<
    string,
    { readonly code: string; readonly windowsVirtualKeyCode: number }
  >
> = {
  Escape: { code: "Escape", windowsVirtualKeyCode: 27 },
  Enter: { code: "Enter", windowsVirtualKeyCode: 13 },
  Backspace: { code: "Backspace", windowsVirtualKeyCode: 8 },
  Tab: { code: "Tab", windowsVirtualKeyCode: 9 },
  ArrowDown: { code: "ArrowDown", windowsVirtualKeyCode: 40 },
  ArrowUp: { code: "ArrowUp", windowsVirtualKeyCode: 38 },
  ArrowLeft: { code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  ArrowRight: { code: "ArrowRight", windowsVirtualKeyCode: 39 },
  " ": { code: "Space", windowsVirtualKeyCode: 32 },
  Space: { code: "Space", windowsVirtualKeyCode: 32 },
};

const resolvedNode = Schema.decodeUnknownSync(
  Schema.Struct({
    object: Schema.Struct({ objectId: Schema.optionalKey(Schema.String) }),
  }),
);
const readResult = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({
      value: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
    }),
  }),
);
const evalJsonResult = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({ value: Schema.Json }),
  }),
);

/** Reads form control values via CDP when AX omits `.value`, including spinbuttons and native `<select>` elements. */
export async function readControlValue(
  command: PageCommand,
  backendNodeId: number,
  active: AbortSignal,
): Promise<string | undefined> {
  const signal = AbortSignal.any([active, AbortSignal.timeout(5000)]);
  const { object } = resolvedNode(
    await command("DOM.resolveNode", { backendNodeId }, signal),
  );
  const { objectId } = object;
  if (objectId === undefined) return undefined;
  return withCleanup(
    async () => {
      const { result } = readResult(
        await command(
          "Runtime.callFunctionOn",
          {
            objectId,
            returnByValue: true,
            functionDeclaration: `function () {
              if (this instanceof HTMLInputElement && this.type !== "password")
                return this.value;
              if (this instanceof HTMLSelectElement) {
                const option = this.options[this.selectedIndex];
                return option ? (option.textContent ?? "").trim() || this.value : this.value;
              }
              if (this instanceof HTMLTextAreaElement) return this.value;
              if (this instanceof HTMLElement && this.isContentEditable)
                return this.textContent;
              return undefined;
            }`,
          },
          signal,
        ),
      );
      return result.value ?? undefined;
    },
    () => command("Runtime.releaseObject", { objectId }, signal),
  );
}

/** Selects an option on a native `<select>` by exact option `.value` or trimmed visible label and notifies React listeners. */
export async function selectControlOption(
  command: PageCommand,
  backendNodeId: number,
  value: string,
  active: AbortSignal,
): Promise<void> {
  const signal = AbortSignal.any([active, AbortSignal.timeout(5000)]);
  await command("DOM.scrollIntoViewIfNeeded", { backendNodeId }, signal);
  const { object } = resolvedNode(
    await command("DOM.resolveNode", { backendNodeId }, signal),
  );
  const { objectId } = object;
  if (objectId === undefined)
    throw new Error("Cannot select option: DOM node could not be resolved");
  await withCleanup(
    async () => {
      const { result } = evalJsonResult(
        await command(
          "Runtime.callFunctionOn",
          {
            objectId,
            returnByValue: true,
            arguments: [{ value }],
            functionDeclaration: `function (target) {
              if (!(this instanceof HTMLSelectElement))
                return { ok: false, error: "Element is not an HTMLSelectElement" };
              if (this.disabled)
                return { ok: false, error: "Select control is disabled" };
              const options = Array.from(this.options);
              const match = options.find(
                (option) =>
                  !option.disabled &&
                  (option.value === target || (option.textContent ?? "").trim() === target),
              );
              if (!match)
                return { ok: false, error: "No enabled option matched " + JSON.stringify(target) };
              const setter = Object.getOwnPropertyDescriptor(
                HTMLSelectElement.prototype,
                "value",
              )?.set;
              if (setter) setter.call(this, match.value);
              else this.selectedIndex = options.indexOf(match);
              this.dispatchEvent(new Event("input", { bubbles: true }));
              this.dispatchEvent(new Event("change", { bubbles: true }));
              return { ok: true, value: match.value };
            }`,
          },
          signal,
        ),
      );
      const outcome = result.value as { ok?: boolean; error?: string };
      if (!outcome?.ok)
        throw new Error(outcome?.error ?? `Failed to select ${value}`);
    },
    () => command("Runtime.releaseObject", { objectId }, signal),
  );
}

/** Focuses an optional target node and dispatches CDP `keyDown` and `keyUp` events. */
export async function pressWindowKey(
  command: PageCommand,
  key: string,
  backendNodeId: number | undefined,
  signal: AbortSignal,
): Promise<void> {
  if (backendNodeId !== undefined)
    await command("DOM.focus", { backendNodeId }, signal);
  const spec = keySpecs[key] ?? {
    code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
    windowsVirtualKeyCode: 0,
  };
  const payload = {
    key,
    code: spec.code,
    windowsVirtualKeyCode: spec.windowsVirtualKeyCode,
  };
  await command(
    "Input.dispatchKeyEvent",
    { type: "keyDown", ...payload },
    signal,
  );
  await command(
    "Input.dispatchKeyEvent",
    { type: "keyUp", ...payload },
    signal,
  );
}

export const taskGroupsExpression = `(() => {
  const sections = Array.from(document.querySelectorAll("section.task-group"));
  if (sections.length > 0) {
    return sections.map((section) => {
      const heading = section.querySelector("h2 button, h2");
      const rows = Array.from(section.querySelectorAll("li.task-row")).map((row) => {
        const title = (
          row.querySelector(".task-title")?.textContent ??
          row.querySelector("h3")?.getAttribute("aria-label") ??
          ""
        ).replace(/\\s+/g, " ").trim();
        const checkLabel = row.querySelector("button.task-check")?.getAttribute("aria-label") ?? "";
        const closed = row.hasAttribute("data-closed") || checkLabel.startsWith("Reopen ");
        const blocked = row.hasAttribute("data-blocked");
        return { title, closed, blocked };
      });
      return { name: (heading?.textContent ?? "").replace(/\\s+/g, " ").trim(), rows };
    });
  }
  const fallbackRows = Array.from(
    document.querySelectorAll("button[aria-label^='Complete '], button[aria-label^='Reopen ']"),
  ).map((button) => {
    const label = button.getAttribute("aria-label") ?? "";
    const closed = label.startsWith("Reopen ");
    const title = label.replace(/^(Complete|Reopen) /, "").trim();
    const row = button.closest("li, [role='listitem']");
    const section = button.closest("section, [role='region']");
    const blockedText = row?.textContent?.includes("Blocked") ?? false;
    return {
      group: (section?.querySelector("h2, h3")?.textContent ?? "").replace(/\\s+/g, " ").trim(),
      row: { title, closed, blocked: blockedText },
    };
  });
  const grouped = new Map();
  for (const item of fallbackRows) {
    const list = grouped.get(item.group) ?? [];
    list.push(item.row);
    grouped.set(item.group, list);
  }
  return Array.from(grouped.entries()).map(([name, rows]) => ({ name, rows }));
})()`;

/** Reads rendered Task list groups and row completion/blocked states from the active Electron DOM. */
export async function readTaskGroups(
  command: PageCommand,
  signal: AbortSignal,
): Promise<TaskGroupSnapshot[]> {
  const { result } = evalJsonResult(
    await command(
      "Runtime.evaluate",
      { expression: taskGroupsExpression, returnByValue: true },
      signal,
    ),
  );
  return (
    Array.isArray(result.value) ? result.value : []
  ) as TaskGroupSnapshot[];
}

/** Wraps a Chromium window handle with native select, key press, extended readText, and list-group readers. */
export function adaptElectronWindow<
  T extends ElectronWindow & { readonly command: PageCommand },
>(page: T): T & AdaptedElectronWindow {
  return {
    ...page,
    readText: (node, signal) => readControlValue(page.command, node, signal),
    select: (node, value, signal) =>
      selectControlOption(page.command, node, value, signal),
    press: (key, node, signal) =>
      pressWindowKey(page.command, key, node, signal),
    readTaskGroups: (signal) => readTaskGroups(page.command, signal),
  };
}
