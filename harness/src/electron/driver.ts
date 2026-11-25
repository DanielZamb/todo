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
  Schema.Struct({
    kind: Schema.Literal("select"),
    ...locator,
    value: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("press"),
    key: Schema.String,
    role: Schema.optionalKey(Schema.String),
    name: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal("absent"), ...locator }),
]);
const decodeInput = Schema.decodeUnknownSync(Input, {
  onExcessProperty: "error",
});

const FILLABLE_ROLES = new Set(["textbox", "searchbox", "spinbutton"]);
const READ_VALUE_ROLES = new Set([
  "textbox",
  "searchbox",
  "spinbutton",
  "combobox",
]);
const SELECTABLE_ROLES = new Set(["combobox", "listbox"]);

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
  select?(node: number, value: string, signal: AbortSignal): Promise<void>;
  press?(
    key: string,
    node: number | undefined,
    signal: AbortSignal,
  ): Promise<void>;
};

export type ElectronSession = { readonly window: ElectronWindow };

async function lookupElement(
  window: ElectronWindow,
  role: string,
  name: string,
  waitMs: number,
  wantAbsent: boolean,
  signal: AbortSignal,
): Promise<AccessibleElement | undefined> {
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
    if (wantAbsent && !element) return undefined;
    if (!wantAbsent && element) return element;
    if (performance.now() >= deadline)
      throw new Error(
        wantAbsent ? `Still present: ${label}` : `Missing ${label}`,
      );
    await delay(25, undefined, { signal });
  }
}

export function electronDriver(waitMs = 2000): ScenarioDriver<ElectronSession> {
  if (!Number.isSafeInteger(waitMs) || waitMs < 0 || waitMs > 30_000)
    throw new Error(
      "Electron lookup timeout must be an integer from 0 to 30000 ms",
    );
  return async ({ session: { window }, input, signal }) => {
    const step = decodeInput(input);
    if (step.kind === "press") {
      if ((step.role === undefined) !== (step.name === undefined))
        throw new Error("Press step requires both role and name, or neither");
      if (!window.press)
        throw new Error("Cannot press key: window does not support press");
      if (step.role === undefined || step.name === undefined) {
        await window.press(step.key, undefined, signal);
        return { kind: "press", key: step.key };
      }
      const element = await lookupElement(
        window,
        step.role,
        step.name,
        waitMs,
        false,
        signal,
      );
      if (element?.node === undefined) {
        const label = `role ${JSON.stringify(step.role)} and name ${JSON.stringify(step.name)}`;
        throw new Error(`Cannot act on ${label}: no interactive node`);
      }
      await window.press(step.key, element.node, signal);
      return {
        kind: "press",
        key: step.key,
        role: step.role,
        name: step.name,
      };
    }

    const { kind, role, name } = step;
    const label = `role ${JSON.stringify(role)} and name ${JSON.stringify(name)}`;
    const element = await lookupElement(
      window,
      role,
      name,
      waitMs,
      kind === "absent",
      signal,
    );
    if (kind === "absent") return { kind: "absent", role, name };
    if (!element) throw new Error(`Missing ${label}`);
    if (kind === "read") {
      const value =
        element.value === undefined &&
        element.node !== undefined &&
        READ_VALUE_ROLES.has(role)
          ? await window.readText?.(element.node, signal)
          : element.value;
      return { kind: "read", role, name, value: value ?? null };
    }
    if (element.node === undefined)
      throw new Error(`Cannot act on ${label}: no interactive node`);
    if (kind === "click") {
      await window.click(element.node, signal);
      return { kind: "click", role, name };
    }
    if (kind === "fill") {
      if (!FILLABLE_ROLES.has(role))
        throw new Error(
          `Cannot fill ${label}: expected a textbox, searchbox, or spinbutton`,
        );
      await window.fill(element.node, step.text, signal);
      return { kind: "fill", role, name };
    }
    if (!SELECTABLE_ROLES.has(role))
      throw new Error(`Cannot select ${label}: expected a combobox or listbox`);
    if (!window.select)
      throw new Error(`Cannot select ${label}: window does not support select`);
    await window.select(element.node, step.value, signal);
    return { kind: "select", role, name, value: step.value };
  };
}
