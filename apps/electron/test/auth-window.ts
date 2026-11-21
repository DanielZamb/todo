import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  type ChromiumCommands,
  chromiumWindow,
} from "../../../harness/src/electron/chromium.ts";

export function object(value: unknown) {
  assert.ok(value && typeof value === "object" && !Array.isArray(value));
  return Object.fromEntries(Object.entries(value));
}

export async function authWindow(
  send: ChromiumCommands,
  entry: URL,
  signal: AbortSignal,
) {
  const browser = await chromiumWindow(send, entry, signal);
  const { targetInfos } = object(await send("Target.getTargets", {}, signal));
  assert.ok(Array.isArray(targetInfos));
  const target = targetInfos.map(object).find(({ url }) => url === entry.href);
  assert.ok(target && typeof target.targetId === "string");
  const { sessionId } = object(
    await send(
      "Target.attachToTarget",
      { targetId: target.targetId, flatten: true },
      signal,
    ),
  );
  assert.equal(typeof sessionId, "string");
  const command = (
    method: string,
    params: Parameters<ChromiumCommands>[1] = {},
  ) =>
    send(
      method,
      params,
      signal,
      typeof sessionId === "string" ? sessionId : undefined,
    );
  async function evaluate(expression: string) {
    const response = object(
      await command("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      }),
    );
    assert.equal(
      response.exceptionDetails,
      undefined,
      "Renderer evaluation failed.",
    );
    return object(response.result).value;
  }
  const elements = () => browser.elements(signal);
  async function waitFor(predicate: () => Promise<boolean>, message: string) {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (await predicate()) return;
      await delay(20, undefined, { signal });
    }
    assert.fail(message);
  }
  async function find(role: string, name: string) {
    let node: number | undefined;
    await waitFor(async () => {
      node = (await elements()).find(
        (entry) => entry.role === role && entry.name === name,
      )?.node;
      return node !== undefined;
    }, `Expected ${role} ${name}`);
    assert.ok(node !== undefined);
    return node;
  }
  return {
    evaluate,
    waitFor,
    elements,
    find,
    async click(role: string, name: string) {
      await browser.click(await find(role, name), signal);
    },
    async hover(role: string, name: string) {
      const { quads } = object(
        await command("DOM.getContentQuads", {
          backendNodeId: await find(role, name),
        }),
      );
      assert.ok(Array.isArray(quads));
      const [quad] = quads;
      assert.ok(Array.isArray(quad) && quad.length === 8);
      const [left, top, , , right, bottom] = quad;
      assert.ok(
        typeof left === "number" &&
          typeof top === "number" &&
          typeof right === "number" &&
          typeof bottom === "number",
      );
      await command("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: (left + right) / 2,
        y: (top + bottom) / 2,
      });
    },
    async fill(name: string, value: string) {
      await browser.fill(await find("textbox", name), value, signal);
    },
    async fillFocused(value: string) {
      const { result } = object(
        await command("Runtime.evaluate", {
          expression: "document.activeElement",
        }),
      );
      const { objectId } = object(result);
      assert.equal(typeof objectId, "string");
      const { node } = object(await command("DOM.describeNode", { objectId }));
      const { backendNodeId } = object(node);
      assert.equal(typeof backendNodeId, "number");
      await browser.fill(backendNodeId, value, signal);
    },
    async key(
      key: "Enter" | "Escape" | "Tab" | "Space" | "ArrowLeft" | "ArrowRight",
    ) {
      const code = {
        Enter: 13,
        Escape: 27,
        Tab: 9,
        Space: 32,
        ArrowLeft: 37,
        ArrowRight: 39,
      }[key];
      const fields = {
        key: key === "Space" ? " " : key,
        code: key,
        windowsVirtualKeyCode: code,
      };
      const text = key === "Enter" ? "\r" : key === "Space" ? " " : undefined;
      await command(
        "Input.dispatchKeyEvent",
        text === undefined
          ? { ...fields, type: "rawKeyDown" }
          : { ...fields, type: "keyDown", text },
      );
      await command("Input.dispatchKeyEvent", { ...fields, type: "keyUp" });
    },
    async capture(home: string, name: string) {
      assert.equal(
        await evaluate(
          'Array.from(document.querySelectorAll("input[data-agent-secret]")).every(input => input.value === "")',
        ),
        true,
        "Capture with an empty credential field",
      );
      const { data } = object(
        await command("Page.captureScreenshot", { format: "png" }),
      );
      assert.equal(typeof data, "string");
      if (typeof data !== "string")
        throw new Error("Capture did not return PNG bytes.");
      await writeFile(join(home, `${name}.png`), Buffer.from(data, "base64"), {
        mode: 0o600,
        flag: "wx",
      });
    },
  };
}
