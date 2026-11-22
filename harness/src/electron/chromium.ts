import { Schema } from "effect";
import { withCleanup } from "../cleanup-error.mjs";
import type { AccessibleElement, ElectronWindow } from "./driver.ts";

export type ChromiumCommands = (
  method: string,
  params: Schema.Json,
  signal: AbortSignal,
  sessionId?: string,
) => Promise<unknown>;

const targets = Schema.decodeUnknownSync(
  Schema.Struct({
    targetInfos: Schema.Array(
      Schema.Struct({
        type: Schema.String,
        url: Schema.String,
        targetId: Schema.String,
      }),
    ),
  }),
);
const attached = Schema.decodeUnknownSync(
  Schema.Struct({ sessionId: Schema.String }),
);
const axValue = Schema.Struct({ value: Schema.optionalKey(Schema.Json) });
const tree = Schema.decodeUnknownSync(
  Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        ignored: Schema.Boolean,
        role: Schema.optionalKey(axValue),
        name: Schema.optionalKey(axValue),
        value: Schema.optionalKey(axValue),
        backendDOMNodeId: Schema.optionalKey(Schema.Int),
      }),
    ),
  }),
);
const quad = Schema.Tuple([
  Schema.Number,
  Schema.Number,
  Schema.Number,
  Schema.Number,
  Schema.Number,
  Schema.Number,
  Schema.Number,
  Schema.Number,
]);
const quads = Schema.decodeUnknownSync(
  Schema.Struct({ quads: Schema.Array(quad) }),
);
const resolvedNode = Schema.decodeUnknownSync(
  Schema.Struct({
    object: Schema.Struct({ objectId: Schema.optionalKey(Schema.String) }),
  }),
);
const textValue = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({ value: Schema.optionalKey(Schema.String) }),
  }),
);

export async function chromiumWindow(
  command: ChromiumCommands,
  renderer: URL,
  signal: AbortSignal,
): Promise<ElectronWindow & { command: ChromiumCommands }> {
  const result = targets(await command("Target.getTargets", {}, signal));
  const matches = result.targetInfos.filter(
    (target) => target.type === "page" && target.url === renderer.href,
  );
  const target = matches[0];
  if (!target || matches.length !== 1)
    throw new Error(
      `Expected one owned Electron renderer, found ${matches.length}`,
    );
  const { sessionId } = attached(
    await command(
      "Target.attachToTarget",
      { targetId: target.targetId, flatten: true },
      signal,
    ),
  );
  const send = (method: string, args: Schema.Json, active: AbortSignal) =>
    command(method, args, active, sessionId);
  return {
    command: send,
    async elements(active) {
      const { nodes } = tree(
        await send("Accessibility.getFullAXTree", {}, active),
      );
      const elements: AccessibleElement[] = [];
      for (const node of nodes) {
        const role = node.role?.value;
        const name = node.name?.value;
        if (
          node.ignored ||
          typeof role !== "string" ||
          typeof name !== "string"
        )
          continue;
        elements.push({
          role,
          name,
          ...(node.value?.value !== undefined && { value: node.value.value }),
          ...(node.backendDOMNodeId !== undefined && {
            node: node.backendDOMNodeId,
          }),
        });
      }
      return elements;
    },
    async readText(backendNodeId, active) {
      const signal = AbortSignal.any([active, AbortSignal.timeout(5000)]);
      const { object } = resolvedNode(
        await send("DOM.resolveNode", { backendNodeId }, signal),
      );
      const { objectId } = object;
      if (objectId === undefined) return undefined;
      return withCleanup(
        async () => {
          const { result } = textValue(
            await send(
              "Runtime.callFunctionOn",
              {
                objectId,
                returnByValue: true,
                functionDeclaration: `function () {
                  if (this instanceof HTMLInputElement && this.type !== "password")
                    return this.value;
                  if (this instanceof HTMLTextAreaElement) return this.value;
                  if (this instanceof HTMLElement && this.isContentEditable)
                    return this.textContent;
                }`,
              },
              signal,
            ),
          );
          return result.value;
        },
        () => send("Runtime.releaseObject", { objectId }, signal),
      );
    },
    async click(backendNodeId, active) {
      await send("DOM.scrollIntoViewIfNeeded", { backendNodeId }, active);
      const {
        quads: [box],
      } = quads(await send("DOM.getContentQuads", { backendNodeId }, active));
      if (!box) throw new Error("Electron element has no rendered bounds");
      const [x1, y1, x2, y2, x3, y3, x4, y4] = box;
      const point = {
        x: (x1 + x2 + x3 + x4) / 4,
        y: (y1 + y2 + y3 + y4) / 4,
        button: "left",
        clickCount: 1,
      };
      await send(
        "Input.dispatchMouseEvent",
        { type: "mousePressed", ...point },
        active,
      );
      await send(
        "Input.dispatchMouseEvent",
        { type: "mouseReleased", ...point },
        active,
      );
    },
    async fill(backendNodeId, text, active) {
      await send("DOM.focus", { backendNodeId }, active);
      await send(
        "Input.dispatchKeyEvent",
        {
          type: "rawKeyDown",
          key: "a",
          code: "KeyA",
          commands: ["SelectAll"],
        },
        active,
      );
      await send(
        "Input.dispatchKeyEvent",
        { type: "keyUp", key: "a", code: "KeyA" },
        active,
      );
      if (text.length !== 0) {
        await send("Input.insertText", { text }, active);
      } else {
        const backspace = {
          key: "Backspace",
          code: "Backspace",
          windowsVirtualKeyCode: 8,
        };
        await send(
          "Input.dispatchKeyEvent",
          { type: "rawKeyDown", ...backspace },
          active,
        );
        await send(
          "Input.dispatchKeyEvent",
          { type: "keyUp", ...backspace },
          active,
        );
      }
    },
  };
}
