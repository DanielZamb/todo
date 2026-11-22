import { isDeepStrictEqual } from "node:util";
import {
  type M63CliPlan,
  m63CliHttpPlans,
  m63CliPlans,
} from "./oracle-m63-cli-plans.ts";
import { m63ContractPlans } from "./oracle-m63-contract-plans.ts";
import type { M63Plan } from "./oracle-m63-plan.ts";
import {
  m63SnapshotCliPlans,
  m63SnapshotHttpPlans,
} from "./oracle-m63-snapshot-plans.ts";
import { m63Plans } from "./oracle-m63-transfer-plans.ts";
import { m65CutPlans } from "./oracle-m65-cut-plans.ts";
import {
  m65DeleteCliPlans,
  m65DeletePlans,
} from "./oracle-m65-delete-apply-plans.ts";
import {
  m65DeleteRulesCliPlans,
  m65DeleteRulesPlans,
} from "./oracle-m65-delete-plans.ts";
import { m65LookupPlans } from "./oracle-m65-lookup-plans.ts";
import { m65SseRevokePlans } from "./oracle-m65-sse-revoke-plans.ts";
import { bindsSelector } from "./oracle-operation.ts";
import {
  profileScopeCliPlans,
  profileScopeHttpPlans,
  profileScopeScenario,
} from "./oracle-profile-scope.ts";
import type { ScenarioStep } from "./scenario.ts";

export type { M63CliPlan, M63Plan };
export {
  m63CliPlans,
  m63ContractPlans,
  m63Plans,
  m63SnapshotCliPlans,
  m63SnapshotHttpPlans,
};

export const m63Scenario = "http-m63-transfer";
/** The rewrite-only regression of the Purge contract; it shares the classifier. */
export const m63ContractScenario = "http-m63-purge-contract";
/** The CLI Scenarios of the same unit: they run the same setup and share the classifier. */
export const m63CliScenarios: readonly string[] = [
  "cli-rm-force",
  "cli-m63-transfer",
  "cli-rm-force-snapshots",
  profileScopeScenario,
];
/** The HTTP Scenarios of M6-4 and M6-5: they run the same setup and share the classifier. */
export const m6xScenarios: readonly string[] = [
  "http-m65-lookup",
  "http-m65-delete-rules",
  "http-m65-delete",
  "http-m65-delete-cut",
  "http-m65-sse-revoke",
];
export const isM63Scenario = (id: string | undefined) =>
  id === m63Scenario ||
  id === m63ContractScenario ||
  (id !== undefined &&
    (m63CliScenarios.includes(id) || m6xScenarios.includes(id)));

const byId = new Map(
  [
    ...m63Plans,
    ...m63ContractPlans,
    ...m63CliHttpPlans,
    ...m63SnapshotHttpPlans,
    ...m65LookupPlans,
    ...m65DeleteRulesPlans,
    ...m65DeletePlans,
    ...m65CutPlans,
    ...m65SseRevokePlans,
    ...profileScopeHttpPlans,
  ].map((entry) => [entry.id, entry]),
);
export const m63Plan = (id: string) => byId.get(id);
const cliById = new Map(
  [
    ...m63CliPlans,
    ...m63SnapshotCliPlans,
    ...profileScopeCliPlans,
    ...m65DeleteRulesCliPlans,
    ...m65DeleteCliPlans,
  ].map((entry) => [entry.id, entry]),
);
export const m63CliPlan = (id: string) => cliById.get(id);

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
  if (step.surface === "cli") return matchesM63CliStep(step);
  const planned = byId.get(step.id);
  const { input } = step;
  if (
    !planned ||
    (step.surface !== "http" && step.surface !== "sse") ||
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input)
  )
    return false;
  const fields = input as { readonly [key: string]: unknown };
  // A stream step (an open or a read) is planned as one and runs on the sse surface; no other step does.
  const stream = planned.kind === "open" || planned.kind === "read";
  if (stream !== (step.surface === "sse")) return false;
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
    ) &&
    !bindsSelector(step, "/kind", "/method", "/bearer", "/mode", ...fixed) &&
    matchesPins(step, planned, fields)
  );
}

/**
 * The input fields a plan pins: each must equal its pin, and a binding may reach
 * one only through a pointer the plan names as free. The fields it names absent
 * must not be carried at all, and no binding may fill one.
 */
function matchesPins(
  step: ScenarioStep,
  planned: M63Plan,
  fields: { readonly [key: string]: unknown },
) {
  const pins = planned.pins ?? {};
  const keys = Object.keys(pins);
  const absent = planned.absent ?? [];
  if (
    keys.some((key) => !isDeepStrictEqual(fields[key], pins[key])) ||
    absent.some((key) => fields[key] !== undefined)
  )
    return false;
  const free = planned.free ?? [];
  return !(step.bindings ?? []).some(
    ({ inputPath }) =>
      [...keys, ...absent].some(
        (key) => inputPath === `/${key}` || inputPath.startsWith(`/${key}/`),
      ) &&
      !free.some(
        (pointer) =>
          inputPath === pointer || inputPath.startsWith(`${pointer}/`),
      ),
  );
}

/**
 * True only for a CLI step that is exactly one planned command: the same argv
 * (a null where an earlier step's id or number is bound, and only there) and
 * the same way of reading its output.
 */
function matchesM63CliStep(step: ScenarioStep) {
  const planned = cliById.get(step.id);
  const { input } = step;
  if (
    !planned ||
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input)
  )
    return false;
  const fields = input as { readonly [key: string]: unknown };
  const fixed = planned.argv.flatMap((word, index) =>
    word === null ? [] : [`/argv/${index}`],
  );
  // A stamped step carries exactly `{ stamp: "updated_at" }`, a masked one exactly
  // `{ snapshot: null }` filled by a binding; every other step carries nothing.
  const metadata = fields.m63 as
    | { readonly stamp?: unknown; readonly snapshot?: unknown }
    | undefined;
  const stamped = planned.stamp === true;
  const masked = planned.snapshot === true;
  return (
    fields.output === planned.output &&
    same(fields.argv as readonly (string | null)[] | undefined, planned.argv) &&
    (stamped
      ? metadata?.stamp === "updated_at" && Object.keys(metadata).length === 1
      : masked
        ? metadata?.snapshot === null && Object.keys(metadata).length === 1
        : metadata === undefined) &&
    !bindsSelector(step, "/output", ...(masked ? [] : ["/m63"]), ...fixed) &&
    (!masked ||
      ((step.bindings ?? []).filter(({ inputPath }) =>
        inputPath.startsWith("/m63"),
      ).length === 1 &&
        (step.bindings ?? []).some(
          ({ inputPath }) => inputPath === "/m63/snapshot",
        )))
  );
}
