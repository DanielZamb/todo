import { existsSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { withFinalKeychainWatch } from "../scripts/electron/keychain-watch.ts";
import {
  boundary,
  controlledScenario,
  lookupScenario,
} from "./electron-fixture.ts";

it("voids a passed Scenario on a teardown notification and repeats with a fresh HOME", async () => {
  const roots: string[] = [];
  const receipts: unknown[] = [];
  function attempt(notificationDuringTeardown: boolean) {
    let notification = false;
    return withFinalKeychainWatch({
      async use() {
        const result = await controlledScenario(
          lookupScenario("read", "textbox", "Search tasks"),
          {
            afterCleanup(root) {
              roots.push(root);
            },
          },
        );
        expect(result.kind).toBe("passed");
        return result;
      },
      async drain() {
        notification = notificationDuringTeardown;
      },
      snapshot: () => ({ notification, running: true }),
      onFinal(result) {
        receipts.push({
          ...result,
          boundary,
          evidence: "controlled watch fixture",
        });
      },
    });
  }
  await expect(attempt(true)).rejects.toThrow(
    "Voided by Keychain notification",
  );
  expect((await attempt(false)).steps).toEqual([
    {
      id: "lookup",
      surface: "electron",
      observed: {
        kind: "read",
        role: "textbox",
        name: "Search tasks",
        value: "",
      },
    },
  ]);
  expect(receipts).toEqual([
    {
      boundary,
      evidence: "controlled watch fixture",
      notification: true,
      running: true,
      verdict: "void",
    },
    {
      boundary,
      evidence: "controlled watch fixture",
      notification: false,
      running: true,
      verdict: "clean",
    },
  ]);
  expect(new Set(roots).size).toBe(2);
  expect(roots.map(existsSync)).toEqual([false, false]);
});
