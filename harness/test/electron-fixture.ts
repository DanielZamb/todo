import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import type { Schema } from "effect";
import { withCleanup } from "../src/cleanup-error.mjs";
import {
  chromiumPipe,
  chromiumWindow,
  type ElectronSession,
  electronDriver,
  runScenario,
} from "../src/index.ts";
import { withScratch } from "../src/scratch.ts";

export const boundary =
  "candidate 15 verification host: in-memory credential, host main";
export const page = new URL("file:///fixture/renderer/index.html");

export type FixtureOptions = {
  duplicate?: boolean;
  duplicateTarget?: boolean;
  missingTextNode?: boolean;
  unsupportedTextNode?: boolean;
  omitTextValue?: boolean;
  abortAtRead?: AbortController;
  afterCleanup?: (root: string) => void;
  onCommand?: (method: string) => void;
};

export async function controlledScenario(
  scenario: unknown,
  options: FixtureOptions = {},
) {
  return runScenario<ElectronSession>(scenario, {
    ...(options.abortAtRead && { signal: options.abortAtRead.signal }),
    drivers: { electron: electronDriver(0) },
    async withSession(use, signal) {
      let rootUsed: string | undefined;
      const run = async () => {
        return await withScratch("m1-7-controlled", async (root) => {
          rootUsed = root;
          const inbound = new PassThrough();
          const outbound = new PassThrough();
          const pipe = chromiumPipe({ read: inbound, write: outbound });
          let query = "";
          let focused = false;
          let done = false;
          const targets = [
            {
              type: "page",
              url: "file:///fixture/other/index.html",
              targetId: "other",
            },
            { type: "page", url: page.href, targetId: "primary" },
            ...(options.duplicateTarget
              ? [{ type: "page", url: page.href, targetId: "duplicate" }]
              : []),
          ];
          const node = (
            role: string,
            name: string,
            backendDOMNodeId?: number,
          ) => ({
            ignored: false,
            role: { value: role },
            name: { value: name },
            ...(backendDOMNodeId !== undefined && { backendDOMNodeId }),
          });
          function respond(
            method: string,
            params: Record<string, Schema.Json>,
            sessionId: string | undefined,
          ): Schema.Json {
            options.onCommand?.(method);
            switch (method) {
              case "Target.getTargets":
                assert.equal(sessionId, undefined);
                return { targetInfos: targets };
              case "Target.attachToTarget":
                assert.equal(sessionId, undefined);
                assert.deepEqual(params, {
                  targetId: "primary",
                  flatten: true,
                });
                return { sessionId: "window-session" };
            }
            assert.equal(sessionId, "window-session", method);
            switch (method) {
              case "Accessibility.getFullAXTree":
                if (options.abortAtRead) {
                  options.abortAtRead.abort(
                    new Error("controlled cancellation"),
                  );
                  return {};
                }
                return {
                  nodes: [
                    {
                      ...node(
                        "textbox",
                        "Search tasks",
                        options.missingTextNode ? undefined : 1,
                      ),
                      ...(query !== "" &&
                        !options.omitTextValue && { value: { value: query } }),
                    },
                    node("textbox", "Search tasks extra", 2),
                    node("button", "Search tasks", 3),
                    { ...node("textbox", "Search tasks", 5), ignored: true },
                    ...(query ? [node("button", "Clear search", 4)] : []),
                    ...(options.duplicate
                      ? [node("textbox", "Search tasks", 6)]
                      : []),
                    node(
                      "button",
                      `${done ? "Reopen" : "Complete"} Inspect the scratch fixture`,
                      7,
                    ),
                  ],
                };
              case "DOM.focus":
                assert.equal(params.backendNodeId, 1);
                focused = true;
                return {};
              case "DOM.resolveNode":
                assert.equal(params.backendNodeId, 1);
                return { object: { objectId: "search-field" } };
              case "Runtime.callFunctionOn":
                assert.equal(params.objectId, "search-field");
                assert.equal(params.returnByValue, true);
                return options.unsupportedTextNode
                  ? { result: { type: "undefined" } }
                  : { result: { value: query } };
              case "Runtime.releaseObject":
                assert.equal(params.objectId, "search-field");
                return {};
              case "Input.dispatchKeyEvent":
                assert.ok(focused);
                if (params.type === "rawKeyDown" && params.key === "Backspace")
                  query = "";
                return {};
              case "Input.insertText":
                assert.ok(focused);
                assert.ok(typeof params.text === "string");
                query = params.text;
                return {};
              case "DOM.scrollIntoViewIfNeeded":
                assert.ok(
                  params.backendNodeId === 4 || params.backendNodeId === 7,
                );
                return {};
              case "DOM.getContentQuads": {
                assert.ok(
                  params.backendNodeId === 4 || params.backendNodeId === 7,
                );
                const x = params.backendNodeId === 4 ? 20 : 70;
                return { quads: [[x, 0, x + 10, 0, x + 10, 10, x, 10]] };
              }
              case "Input.dispatchMouseEvent":
                assert.equal(params.y, 5);
                assert.ok(params.x === 25 || params.x === 75);
                assert.equal(params.button, "left");
                if (params.type === "mouseReleased") {
                  if (params.x === 25) query = "";
                  else done = !done;
                }
                return {};
              default:
                throw new Error(`Unexpected fixture command ${method}`);
            }
          }
          outbound.on("data", (bytes: Buffer) => {
            for (const line of bytes
              .toString("utf8")
              .split("\0")
              .filter(Boolean)) {
              const { id, method, params, sessionId } = JSON.parse(line);
              try {
                const result = respond(method, params, sessionId);
                const message = JSON.stringify({ id, result });
                inbound.write(message.slice(0, 5));
                inbound.write(`${message.slice(5)}\0`);
              } catch (error) {
                inbound.write(
                  `${JSON.stringify({ id, error: { message: String(error) } })}\0`,
                );
              }
            }
          });
          return withCleanup(
            async () =>
              use({
                window: await chromiumWindow(pipe.send, page, signal),
              }),
            () => pipe.close(),
            () => outbound.end(),
            () => inbound.end(),
          );
        });
      };
      return withCleanup(run, () => {
        if (rootUsed) options.afterCleanup?.(rootUsed);
      });
    },
  });
}

export function lookupScenario(kind: string, role: string, name: string) {
  return {
    id: "m1-7-lookup",
    boundary,
    normalize: [],
    steps: [
      {
        id: "lookup",
        surface: "electron",
        input: { kind, role, name },
        expect: [],
      },
    ],
  };
}
