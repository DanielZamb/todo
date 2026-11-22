import { m63ContractPlans } from "./oracle-m63-contract-plans.ts";
import type { M63Plan } from "./oracle-m63-plan.ts";
import { m63Plans } from "./oracle-m63-transfer-plans.ts";
import { bindsSelector } from "./oracle-operation.ts";
import type { ScenarioStep } from "./scenario.ts";

export type { M63Plan };
export { m63ContractPlans, m63Plans };

export const m63Scenario = "http-m63-transfer";
/** The rewrite-only regression of the Purge contract; it shares the classifier. */
export const m63ContractScenario = "http-m63-purge-contract";
export const isM63Scenario = (id: string | undefined) =>
  id === m63Scenario || id === m63ContractScenario;

const byId = new Map(
  [...m63Plans, ...m63ContractPlans].map((entry) => [entry.id, entry]),
);
export const m63Plan = (id: string) => byId.get(id);

const same = (
  left: readonly (string | null)[] | undefined,
  right: readonly (string | null)[] | undefined,
) =>
  left?.length === right?.length &&
  (left ?? []).every((segment, index) => segment === right?.[index]);

/**
 * True only for a step that is exactly one planned request or driver step:
 * the same kind, method, path segments and caller alias, with none of those
 * fixed fields supplied by a binding. A rule applies to nothing else.
 */
export function matchesM63Step(step: ScenarioStep) {
  const planned = byId.get(step.id);
  const { input } = step;
  if (
    !planned ||
    step.surface !== "http" ||
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input)
  )
    return false;
  const fields = input as { readonly [key: string]: unknown };
  if (
    fields.kind !== planned.kind ||
    fields.method !== planned.method ||
    fields.bearer !== planned.bearer ||
    fields.mode !== planned.mode
  )
    return false;
  const fixed = (planned.segments ?? []).flatMap((segment, index) =>
    segment === null ? [] : [`/segments/${index}`],
  );
  return (
    same(
      fields.segments as readonly (string | null)[] | undefined,
      planned.segments,
    ) && !bindsSelector(step, "/kind", "/method", "/bearer", "/mode", ...fixed)
  );
}
