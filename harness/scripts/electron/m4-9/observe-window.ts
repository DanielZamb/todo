import assert from "node:assert/strict";
import { Schema } from "effect";
import {
  type ChromiumCommands,
  chromiumWindow,
} from "../../../src/electron/chromium.ts";
import { evaluate } from "../rewrite-history-observation.ts";

const axValue = Schema.Struct({ value: Schema.optionalKey(Schema.Json) });
const axNamedNode = Schema.decodeUnknownSync(
  Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        ignored: Schema.Boolean,
        name: Schema.optionalKey(axValue),
        backendDOMNodeId: Schema.optionalKey(Schema.Int),
      }),
    ),
  }),
);
const documentNode = Schema.decodeUnknownSync(
  Schema.Struct({
    root: Schema.Struct({ nodeId: Schema.Int }),
  }),
);
const domNode = Schema.decodeUnknownSync(Schema.Struct({ nodeId: Schema.Int }));
const describedNode = Schema.decodeUnknownSync(
  Schema.Struct({
    node: Schema.Struct({ backendDOMNodeId: Schema.Int }),
  }),
);
const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
export const interactions = {
  open: "task.selection.pointer",
  title: "editTitle",
  save: "save",
  filter: "applyFilters",
  clear: "clearFilters",
  query: "search",
  back: "closeInspector",
} as const;

export function matchesNamePrefix(actual: string, prefix: string): boolean {
  return (
    actual === prefix ||
    actual.startsWith(`${prefix} `) ||
    actual.startsWith(`${prefix} ·`) ||
    actual.startsWith(`${prefix},`)
  );
}

export async function observeWindow(
  send: ChromiumCommands,
  entry: URL,
  signal: AbortSignal,
) {
  const browser = await chromiumWindow(send, entry, signal);
  const command = browser.command;
  const query = (expression: string) => evaluate(command, expression, signal);
  const { root } = documentNode(
    await command("DOM.getDocument", { depth: 0 }, signal),
  );

  async function find(role: string, name: string, scope?: string) {
    const nodeId = scope
      ? domNode(
          await command(
            "DOM.querySelector",
            { nodeId: root.nodeId, selector: scope },
            signal,
          ),
        ).nodeId
      : root.nodeId;
    if (!nodeId) throw new Error(`Missing AX search region ${scope}`);
    const { nodes } = axNamedNode(
      await command(
        "Accessibility.queryAXTree",
        { nodeId, accessibleName: name, role },
        signal,
      ),
    );
    const matches = nodes.filter(
      ({ ignored, backendDOMNodeId }) =>
        !ignored && backendDOMNodeId !== undefined,
    );
    const scopedNode = matches[0]?.backendDOMNodeId;
    if (matches.length === 1 && scopedNode !== undefined) return scopedNode;
    const fullMatches = (await browser.elements(signal)).filter(
      (element) =>
        element.role === role &&
        element.name === name &&
        element.node !== undefined,
    );
    const fullNode = fullMatches[0]?.node;
    assert.ok(
      fullMatches.length === 1 && fullNode !== undefined,
      `Expected one ${role} ${name}: scoped ${matches.length}, full ${fullMatches.length}`,
    );
    return fullNode;
  }

  async function findPrefix(role: string, prefix: string, scope?: string) {
    const nodeId = scope
      ? domNode(
          await command(
            "DOM.querySelector",
            { nodeId: root.nodeId, selector: scope },
            signal,
          ),
        ).nodeId
      : root.nodeId;
    if (!nodeId) throw new Error(`Missing AX search region ${scope}`);
    const { nodes } = axNamedNode(
      await command("Accessibility.queryAXTree", { nodeId, role }, signal),
    );
    const matches = nodes.filter(
      ({ ignored, name, backendDOMNodeId }) =>
        !ignored &&
        backendDOMNodeId !== undefined &&
        typeof name?.value === "string" &&
        matchesNamePrefix(name.value, prefix),
    );
    const scopedNode = matches[0]?.backendDOMNodeId;
    if (matches.length === 1 && scopedNode !== undefined) return scopedNode;
    const fullMatches = (await browser.elements(signal)).filter(
      (element) =>
        element.role === role &&
        matchesNamePrefix(element.name, prefix) &&
        element.node !== undefined,
    );
    const fullNode = fullMatches[0]?.node;
    assert.ok(
      fullMatches.length === 1 && fullNode !== undefined,
      `Expected one ${role} starting with "${prefix}": scoped ${matches.length}, full ${fullMatches.length}`,
    );
    return fullNode;
  }

  return {
    query,
    elements: () => browser.elements(signal),
    async click(role: string, name: string, scope?: string) {
      await browser.click(await find(role, name, scope), signal);
    },
    async clickPrefix(role: string, prefix: string, scope?: string) {
      await browser.click(await findPrefix(role, prefix, scope), signal);
    },
    async clickSelector(selector: string) {
      const { nodeId } = domNode(
        await command(
          "DOM.querySelector",
          { nodeId: root.nodeId, selector },
          signal,
        ),
      );
      if (!nodeId) throw new Error(`Missing DOM selector ${selector}`);
      const { node } = describedNode(
        await command("DOM.describeNode", { nodeId }, signal),
      );
      await browser.click(node.backendDOMNodeId, signal);
    },
    async fill(name: string, text: string, scope?: string) {
      await browser.fill(await find("textbox", name, scope), text, signal);
    },
    async enter() {
      await command(
        "Input.dispatchKeyEvent",
        { type: "keyDown", ...enter, text: "\r" },
        signal,
      );
      await command(
        "Input.dispatchKeyEvent",
        { type: "keyUp", ...enter },
        signal,
      );
    },
    install() {
      return query(`(() => {
        const events = [], input = [];
        let onEvent;
        window.addEventListener("todo:diagnostic", ({ detail }) => {
          events.push(detail);
          onEvent?.(detail);
        });
        for (const type of ["click", "input", "keydown"]) {
          window.addEventListener(type, event => {
            if (!event.isTrusted) return;
            input.push({
              type, timeStamp: event.timeStamp, monotonic_ms: performance.now(),
              key: event.key ?? null,
              name: event.target.closest("button")?.getAttribute("aria-label") ??
                event.target.closest("button")?.textContent.trim() ??
                event.target.getAttribute("aria-label") ?? event.target.name ?? null,
            });
          }, { capture: true });
        }
        const waitForEnd = predicate => {
          const existing = events.find(predicate);
          if (existing) return existing;
          return new Promise(resolve => {
            const finish = value => { clearTimeout(timer); onEvent = undefined; resolve(value); };
            const timer = setTimeout(() => finish(null), 3500);
            onEvent = event => { if (predicate(event)) finish(event); };
          });
        };
        window.m49 = {
          events, input,
          wait(subtype, after) {
            return waitForEnd(event => event.sequence > after &&
              event.category.subtype === subtype && event.name === "ui.action.ended");
          },
          waitCategory(inventoryId, subtype, after) {
            return waitForEnd(event => event.sequence > after &&
              event.category.inventory_id === inventoryId &&
              event.category.subtype === subtype && event.name === "ui.action.ended");
          }
        };
        return { width: innerWidth, height: innerHeight, scale: devicePixelRatio,
          screen: [screen.width, screen.height], timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          layout: document.querySelector("[data-layout]")?.getAttribute("data-layout") };
      })()`);
    },
    async wait(subtype: string, after: number) {
      const reply = await command(
        "Runtime.evaluate",
        {
          expression: `window.m49.wait(${JSON.stringify(subtype)}, ${after})`,
          returnByValue: true,
          awaitPromise: true,
        },
        signal,
      );
      return Schema.decodeUnknownSync(
        Schema.Struct({
          result: Schema.Struct({ value: Schema.Json }),
        }),
      )(reply).result.value;
    },
    async waitCategory(inventoryId: string, subtype: string, after: number) {
      const reply = await command(
        "Runtime.evaluate",
        {
          expression: `window.m49.waitCategory(${JSON.stringify(inventoryId)}, ${JSON.stringify(subtype)}, ${after})`,
          returnByValue: true,
          awaitPromise: true,
        },
        signal,
      );
      return Schema.decodeUnknownSync(
        Schema.Struct({
          result: Schema.Struct({ value: Schema.Json }),
        }),
      )(reply).result.value;
    },
  };
}

export const editorExpression = `(() => {
  const editor = document.querySelector('section[aria-labelledby="task-editor-title"]');
  if (!editor) return null;
  const version = editor.querySelector(".task-version").textContent.split(" · Version ");
  return {
    id: editor.querySelector(".task-id-record code").textContent,
    title: editor.querySelector("[name=title]").value,
    version: Number(version[1]),
    status: version[0],
    formBusy: editor.querySelector("form").getAttribute("aria-busy"),
  };
})()`;

export const listExpression = `(() => {
  const region = document.querySelector(".task-search-result");
  return {
    busy: region?.getAttribute("aria-busy") ?? null,
    alert: region?.querySelector('[role="alert"]')?.textContent ?? null,
    rows: Array.from(region?.querySelectorAll(".task-row") ?? [], row => {
      const statusText = row.querySelector(".task-row-meta .task-status")?.textContent?.trim();
      return {
        id: row.querySelector(".task-row-identity code").textContent,
        title: row.querySelector(".task-open").getAttribute("aria-label").slice(5),
        status:
          statusText === "done"
            ? "done"
            : statusText === "cancelled"
              ? "cancelled"
              : "open",
      };
    }),
  };
})()`;
