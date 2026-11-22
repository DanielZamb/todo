import { isDeepStrictEqual } from "node:util";
import { loadInventory } from "../ledger/inventory.ts";
import { witnessSpecProblem } from "../ledger/witness-specs.ts";
import {
  registeredCapture,
  registeredNormalization,
} from "./oracle-volatility.ts";
import type { Scenario, ScenarioBinding } from "./scenario.ts";
import { ScenarioValidationError } from "./scenario.ts";
import { importOrderRule } from "./scenario-import-order.ts";

type Witness = NonNullable<Scenario["differences"]>[number];
export type BindingSource = Pick<ScenarioBinding, "step" | "path">;
type Rule =
  | { kind: "capture" }
  | { kind: "binding" | "bytes"; from: readonly BindingSource[] }
  | {
      kind: "normalization";
      reason: string;
    }
  | { kind: "ledger"; witness: Witness };

export function address(step: string, path: string) {
  return `${step}:${path}`;
}

export function oracleRules(scenario: Scenario) {
  const rules = new Map<string, Rule>();
  const sources = new Set<string>();
  function invalid(reason: string): never {
    throw new ScenarioValidationError(`Scenario "${scenario.id}": ${reason}`);
  }
  function add(step: string, path: string, rule: Rule) {
    const key = address(step, path);
    if (rules.has(key)) invalid(`multiple comparison rules at ${key}`);
    rules.set(key, rule);
  }
  const steps = new Map(scenario.steps.map((step) => [step.id, step]));
  for (const { step, path } of scenario.normalize) {
    const planned = steps.get(step);
    const normalization =
      planned && registeredNormalization(planned, path, scenario.id);
    if (!normalization)
      invalid(
        `no normalization registered for ${step}:${path} on this operation`,
      );
    add(step, path, { kind: "normalization", reason: normalization.reason });
  }

  for (const step of scenario.steps) {
    const { id, capture, bindings, expect } = step;
    for (const binding of bindings ?? [])
      sources.add(address(binding.step, binding.path));
    for (const expectation of expect) {
      const { path } = expectation;
      if ("derived" in expectation) {
        const rule = importOrderRule(scenario.id, step, path);
        if (!rule) invalid(`unregistered public order at ${id}:${path}`);
        for (const source of rule.from)
          sources.add(address(source.step, source.path));
        add(id, path, { kind: "binding", from: rule.from });
      } else if ("bytes" in expectation) {
        const from = expectation.bytes.filter(
          (part) => typeof part !== "string",
        );
        for (const part of from) sources.add(address(part.step, part.path));
        add(id, path, { kind: "bytes", from });
      } else if ("value" in expectation) {
        for (const binding of expectation.bindings ?? []) {
          sources.add(address(binding.step, binding.path));
          add(id, path + binding.valuePath, {
            kind: "binding",
            from: [binding],
          });
        }
      }
    }
    for (const path of capture ?? []) {
      if (!registeredCapture(scenario.id, step, path))
        invalid(`no capture registered for ${id}:${path} on this operation`);
      add(id, path, { kind: "capture" });
    }
    for (const { path, from } of step.equalsCapture ?? []) {
      sources.add(address(id, from));
      add(id, path, { kind: "binding", from: [{ step: id, path: from }] });
    }
  }
  for (const [key, rule] of rules) {
    if (rule.kind === "capture" && !sources.has(key))
      invalid(`capture at ${key} needs a later binding`);
    if (rule.kind === "normalization" && sources.has(key))
      invalid(`normalization at ${key} has a later binding; use capture`);
  }

  const witnesses = scenario.differences ?? [];
  if (witnesses.length > 0) {
    const inventory = loadInventory();
    for (const witness of witnesses) {
      const { row, ruling, step, path, candidate, rewrite } = witness;
      const entries = inventory.filter((entry) => entry.id === row);
      const [entry] = entries;
      if (
        entries.length !== 1 ||
        !entry ||
        (entry.policy !== "approved-difference" &&
          entry.policy !== "dropped") ||
        entry.ruling !== ruling
      )
        invalid(
          `Ledger row "${row}" needs an eligible policy and its exact ruling`,
        );
      const target = steps.get(step);
      if (!target) invalid(`Ledger row "${row}" names unknown step "${step}"`);
      const problem = witnessSpecProblem(target, witness);
      if (problem) invalid(`Ledger row "${row}": ${problem}`);
      if (isDeepStrictEqual(candidate, rewrite))
        invalid(`Ledger row "${row}" needs two different literal observations`);
      add(step, path, { kind: "ledger", witness });
    }
  }
  return {
    witnesses,
    at(step: string, path: string) {
      return rules.get(address(step, path));
    },
  };
}
