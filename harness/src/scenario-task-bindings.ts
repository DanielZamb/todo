import type { Schema } from "effect";
import {
  observedTaskVersion,
  taskVersionSource,
  witnessSpecProblem,
} from "../ledger/witness-specs.ts";
import { matchesHttpOperation } from "./oracle-operation.ts";
import { isCaptureEquality, isSequenceBinding } from "./oracle-volatility.ts";
import {
  type Scenario,
  type ScenarioBinding,
  ScenarioValidationError,
} from "./scenario.ts";

export type BuildRole = "candidate" | "rewrite";

export function taskBindings(scenario: Scenario, role: BuildRole | undefined) {
  const steps = new Map(scenario.steps.map((step) => [step.id, step]));
  const versions = new Map<
    ScenarioBinding,
    { path: string; read(body: Schema.Json): number | undefined }
  >();
  function invalid(step: string, message: string): never {
    throw new ScenarioValidationError(
      `Scenario "${scenario.id}" step "${step}": ${message}`,
    );
  }
  for (const step of scenario.steps) {
    for (const { path, from } of step.equalsCapture ?? []) {
      if (!isCaptureEquality(scenario.id, step, path, from))
        invalid(step.id, "unregistered equality to a capture in this response");
    }
    for (const expectation of step.expect) {
      if (!("value" in expectation)) continue;
      for (const binding of expectation.bindings ?? []) {
        if (binding.seqOffset === undefined) continue;
        const source = steps.get(binding.step);
        if (
          !source ||
          !isSequenceBinding(
            scenario.id,
            source,
            binding.path,
            step,
            expectation.path + binding.valuePath,
            binding.seqOffset,
          )
        )
          invalid(
            step.id,
            "seqOffset requires an earlier captured sequence and a registered sequence destination",
          );
      }
    }
    for (const binding of step.bindings ?? []) {
      if (binding.format === "decimal") {
        const source = steps.get(binding.step);
        const catalog = ["profiles", null, "catalog"] as const;
        if (
          !source ||
          binding.path !== "/body/position/seq" ||
          binding.inputPath !== "/query/known_seq" ||
          !matchesHttpOperation(source, "GET", catalog) ||
          !matchesHttpOperation(step, "GET", catalog)
        ) {
          invalid(
            step.id,
            "decimal binding requires a Catalog position sequence and a Catalog known_seq query",
          );
        }
      }
      if (binding.versionRow === undefined) continue;
      if (!role) invalid(step.id, "a Version-row binding requires a buildRole");
      const source = steps.get(binding.step);
      const spec = source && taskVersionSource(binding.versionRow, source);
      if (
        !source ||
        !spec ||
        binding.path !== spec.rowVersion ||
        binding.inputPath !== "/json/from_version" ||
        !matchesHttpOperation(step, "PATCH", ["profiles", null, "tasks", null])
      )
        invalid(
          step.id,
          "Version binding is outside the Ledger source or expected-Version input",
        );
      const witnesses =
        scenario.differences?.filter(
          (w) =>
            w.row === binding.versionRow &&
            w.step === source.id &&
            !witnessSpecProblem(source, w),
        ) ?? [];
      const before = witnesses.find(
        (w) => w.path === spec.rowVersion,
      )?.candidate;
      const after = witnesses.find((w) => w.path === spec.version)?.rewrite;
      if (
        !witnesses.some((w) => w.path === spec.entityVersion) ||
        before?.kind !== "value" ||
        after?.kind !== "value" ||
        typeof before.value !== "number" ||
        before.value !== after.value ||
        !Number.isSafeInteger(before.value) ||
        before.value <= 0
      )
        invalid(
          step.id,
          "Version binding requires the complete literal Version witnesses on its source",
        );
      versions.set(binding, {
        path: role === "candidate" ? spec.rowVersion : spec.version,
        read(body) {
          const version = observedTaskVersion(body, spec, role);
          return version === before.value ? version : undefined;
        },
      });
    }
  }
  return versions;
}
