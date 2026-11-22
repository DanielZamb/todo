import { setTimeout as delay } from "node:timers/promises";
import { Schema } from "effect";
import type { ScenarioDriver } from "../scenario-runner.ts";

const locator = { role: Schema.String, name: Schema.String };
const Input = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("read"), ...locator }),
  Schema.Struct({ kind: Schema.Literal("click"), ...locator }),
  Schema.Struct({
    kind: Schema.Literal("fill"),
    ...locator,
    text: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal("absent"), ...locator }),
]);
const decodeInput = Schema.decodeUnknownSync(Input, {
  onExcessProperty: "error",
});

export type AccessibleElement = {
  readonly role: string;
  readonly name: string;
  readonly value?: Schema.Json;
  readonly node?: number;
};

export type ElectronWindow = {
  elements(signal: AbortSignal): Promise<readonly AccessibleElement[]>;
  readText?(node: number, signal: AbortSignal): Promise<string | undefined>;
  click(node: number, signal: AbortSignal): Promise<void>;
  fill(node: number, text: string, signal: AbortSignal): Promise<void>;
};

export type ElectronSession = { readonly window: ElectronWindow };

export function electronDriver(waitMs = 2000): ScenarioDriver<ElectronSession> {
  if (!Number.isSafeInteger(waitMs) || waitMs < 0 || waitMs > 30_000)
    throw new Error(
      "Electron lookup timeout must be an integer from 0 to 30000 ms",
    );
  return async ({ session: { window }, input, signal }) => {
    const step = decodeInput(input);
    const { kind, role, name } = step;
    const label = `role ${JSON.stringify(role)} and name ${JSON.stringify(name)}`;
    const deadline = performance.now() + waitMs;
    while (true) {
      signal.throwIfAborted();
      const matches = (await window.elements(signal)).filter(
        (element) => element.role === role && element.name === name,
      );
      signal.throwIfAborted();
      if (matches.length > 1)
        throw new Error(`Ambiguous ${label} (${matches.length} matches)`);
      const element = matches[0];
      if (kind === "absent" && !element) return { kind: "absent", role, name };
      if (kind === "read" && element) {
        const value =
          element.value === undefined &&
          element.node !== undefined &&
          (role === "textbox" || role === "searchbox")
            ? await window.readText?.(element.node, signal)
            : element.value;
        return { kind: "read", role, name, value: value ?? null };
      }
      if (element && (kind === "click" || kind === "fill")) {
        if (element.node === undefined)
          throw new Error(`Cannot act on ${label}: no interactive node`);
        if (kind === "click") await window.click(element.node, signal);
        else {
          if (role !== "textbox" && role !== "searchbox")
            throw new Error(
              `Cannot fill ${label}: expected a textbox or searchbox`,
            );
          await window.fill(element.node, step.text, signal);
        }
        return { kind, role, name };
      }
      if (performance.now() >= deadline)
        throw new Error(
          kind === "absent" ? `Still present: ${label}` : `Missing ${label}`,
        );
      await delay(25, undefined, { signal });
    }
  };
}
