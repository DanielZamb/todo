import { isDeepStrictEqual } from "node:util";
import { Schema } from "effect";
import {
  combineFailures,
  errorCauses,
  errorGraph,
  OperationCleanupFailure,
  throwFailures,
} from "./cleanup-error.mjs";
import {
  type AuditRead,
  isAuditRead,
  isRefusalRowPath,
  type Refusal,
  refusalTracker,
} from "./oracle-refusal.ts";
import {
  registeredCapture,
  registeredNormalization,
} from "./oracle-volatility.ts";
import { isPositionPointer, positionValue } from "./position-key.ts";
import {
  displayMasked,
  leafAt,
  leavesToMask,
  withoutLeaves,
} from "./position-mask.ts";
import { untilAborted } from "./process-group.ts";
import {
  bindingDestination,
  decodeScenario,
  type Scenario,
  type ScenarioBinding,
  type ScenarioStep,
  type ScenarioSurface,
  ScenarioValidationError,
} from "./scenario.ts";
import { resolveBytes } from "./scenario-bytes.ts";
import { importOrderRule } from "./scenario-import-order.ts";
import {
  bindPointer,
  isJsonScalar,
  observedValue,
  readPointer,
} from "./scenario-pointer.ts";
import { type BuildRole, taskBindings } from "./scenario-task-bindings.ts";
import { instantGapMs, isClockSplit } from "./scenario-tie.ts";
import { ScratchCleanupRefused } from "./scratch.ts";

type Json = Schema.Json;
type Observation = {
  readonly id: string;
  readonly surface: ScenarioSurface;
  readonly observed: Json;
};
type Difference = {
  readonly path: string;
  readonly expected: Json;
  readonly actual: ReturnType<typeof observedValue>;
};
type ExecutionFailure =
  | { kind: "assertion"; step: string; differences: readonly Difference[] }
  | { kind: "normalization"; step: string; path: string; expectedType?: string }
  | { kind: "binding"; step: string; fromStep: string; path: string }
  | { kind: "driver"; step: string; surface: ScenarioSurface; message: string }
  | { kind: "aborted"; step: string | null; message: string };
/** A process group a cleanup could not confirm gone, as the census last saw it. */
type GroupDetail = {
  readonly pgid: number;
  readonly remaining: number;
  readonly unreaped: number;
  readonly states: readonly string[];
};
/** What a failed cleanup names: the groups it could not stop and the scratch roots it kept. */
type CleanupDetail = {
  groups?: readonly GroupDetail[];
  roots?: readonly string[];
};
type ScenarioFailure =
  | ExecutionFailure
  | ({
      kind: "session";
      message: string;
      causes?: readonly string[];
    } & CleanupDetail)
  | ({
      kind: "teardown";
      message: string;
      during?: ExecutionFailure;
      causes?: readonly string[];
    } & CleanupDetail);

const preservedRoot = /^Preserved scratch root (\S+): /u;

/**
 * The process groups and scratch roots a failed cleanup names. A group stop that refuses carries
 * `pgid` and the census it last read as `members`; a refused scratch cleanup names its root first
 * in its message. Omitted when the failure names none, so a failure of another kind keeps its shape.
 */
function cleanupDetail(cleanup: unknown): CleanupDetail {
  const groups = new Map<number, GroupDetail>();
  const roots = new Set<string>();
  for (const cause of errorGraph(cleanup)) {
    if (!(cause instanceof Error)) continue;
    const { pgid, members } = cause as { pgid?: unknown; members?: unknown };
    const census = members as
      | { remaining?: unknown; unreaped?: unknown; states?: unknown }
      | null
      | undefined;
    if (
      typeof pgid === "number" &&
      typeof census?.remaining === "number" &&
      typeof census.unreaped === "number" &&
      Array.isArray(census.states)
    )
      groups.set(pgid, {
        pgid,
        remaining: census.remaining,
        unreaped: census.unreaped,
        states: census.states.map(String),
      });
    const root = preservedRoot.exec(cause.message)?.[1];
    if (root !== undefined) roots.add(root);
  }
  return {
    ...(groups.size > 0 && { groups: [...groups.values()] }),
    ...(roots.size > 0 && { roots: [...roots] }),
  };
}

export type ScenarioResult = {
  readonly scenarioId: string;
  readonly boundary?: string;
  readonly normalize: Scenario["normalize"];
  readonly steps: readonly Observation[];
  readonly evidence?: readonly { step: string; raw: Json }[];
  /** Literal absolute positions the rewrite did not show, carried to the Oracle under `parity: "outcome"` and decided there by order. */
  readonly deferredPositions?: readonly {
    step: string;
    path: string;
    expected: Json;
    actual: Json;
  }[];
  /** Under `parity: "outcome"`: each audit read of the run, with the server-reached refusals it could judge and found no row for (`oracle-refusal.ts`). */
  readonly auditReads?: readonly AuditRead[];
  /** Under `parity: "outcome"`: refusals no audit read of the run could judge. A note, never a failure. */
  readonly unjudgedRefusals?: readonly Refusal[];
  /** Ties this build accepted with a gap above 0 (`scenario-tie.ts`), carried to the Oracle as `clock-tie` records. */
  readonly clockTies?: readonly ClockTie[];
} & ({ kind: "passed" } | { kind: "failed"; failure: ScenarioFailure });

export type ScenarioDriver<Session> = (context: {
  session: Session;
  input: Json;
  signal: AbortSignal;
  recordEvidence?: (raw: Json) => void;
}) => Promise<Json>;

export type ScenarioRunOptions<Session> = {
  buildRole?: BuildRole;
  withSession<A>(
    use: (session: Session) => Promise<A>,
    signal: AbortSignal,
  ): Promise<A>;
  drivers: Readonly<Partial<Record<ScenarioSurface, ScenarioDriver<Session>>>>;
  signal?: AbortSignal;
};

const decodeObservation = Schema.decodeUnknownSync(Schema.Json);
type Expectation = ScenarioStep["expect"][number];
type ArrayLength = Extract<Expectation, { arrayLength: number }>;
type ResolvedExpectation =
  | {
      path: Expectation["path"];
      value: Json;
      /** The leaves, relative to `path`, that `value` has left out and that the observed value is compared without (`position-mask.ts`). */
      mask?: readonly string[];
    }
  | ArrayLength;

/**
 * Under `parity: "outcome"` (owner, 2026-11-22 12:30) a literal absolute Operation-log position, or a position one operation after another
 * (`seqOffset`), describes candidate 15's numbering. The candidate is checked against it; on the rewrite it is not a failure but a record the Oracle
 * decides by order. Only an expectation on a position pointer qualifies, and only a literal or a `seqOffset` one: a position that must equal another
 * observed position is a relation both builds keep.
 *
 * The same holds for the rows an audit read (`auth-rejections`) returned and for their count (`/rows/...`, `/operations`): how many refusal rows a build
 * writes, what it labels them and in which order are the build's own, and the Oracle checks only that each server-reached refusal has one
 * (`oracle-refusal.ts`). A row leaf bound to another step's value stays checked.
 */
export function defersPosition(
  parity: Scenario["parity"],
  role: BuildRole | undefined,
  expectation: Exclude<Expectation, { readonly derived: string }>,
  auditRead = false,
) {
  if (parity !== "outcome" || role !== "rewrite") return false;
  if ("arrayLength" in expectation)
    return auditRead && isRefusalRowPath(expectation.path);
  // A scalar at a position pointer is the position itself. An object or an array there (`operation_position: { generation, seq }`) is masked leaf by leaf
  // (`leavesToMask`), so that what is not a position in it stays exact.
  const scalar =
    !("value" in expectation) ||
    expectation.value === null ||
    typeof expectation.value !== "object";
  return (
    "value" in expectation &&
    ((isPositionPointer(expectation.path) && scalar) ||
      (auditRead && isRefusalRowPath(expectation.path))) &&
    (expectation.bindings ?? []).every(
      (binding) => "seqOffset" in binding && binding.seqOffset !== undefined,
    )
  );
}

function describe(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause);
}

function resolveBindings(
  template: Json,
  bindings: readonly ScenarioBinding[],
  observations: ReadonlyMap<string, Json>,
  step: string,
  versions?: ReturnType<typeof taskBindings>,
):
  | { kind: "resolved"; value: Json }
  | Extract<ExecutionFailure, { kind: "binding" }> {
  let resolved = template;
  for (const binding of bindings) {
    const previous = observations.get(binding.step);
    const version = versions?.get(binding);
    let value =
      previous === undefined
        ? undefined
        : version
          ? version.read(previous)
          : readPointer(previous, binding.path);
    if ("seqOffset" in binding && binding.seqOffset !== undefined) {
      value =
        typeof value === "number" &&
        Number.isSafeInteger(value) &&
        value > 0 &&
        Number.isSafeInteger(value + binding.seqOffset)
          ? value + binding.seqOffset
          : undefined;
    }
    if ("format" in binding && binding.format === "decimal") {
      value =
        typeof value === "number" && Number.isSafeInteger(value) && value >= 0
          ? String(value)
          : undefined;
    }
    if (value === undefined || !isJsonScalar(value))
      return {
        kind: "binding",
        step,
        fromStep: binding.step,
        path: version?.path ?? binding.path,
      };
    resolved = bindPointer(resolved, bindingDestination(binding), value);
  }
  return { kind: "resolved", value: resolved };
}

function resolveExpectation(
  expectation: Exclude<Expectation, ArrayLength | { readonly derived: string }>,
  observations: ReadonlyMap<string, Json>,
  step: string,
): ReturnType<typeof resolveBindings> {
  if ("value" in expectation)
    return resolveBindings(
      expectation.value,
      expectation.bindings ?? [],
      observations,
      step,
    );
  const bytes = resolveBytes(expectation.bytes, observations);
  return bytes.kind === "resolved"
    ? bytes
    : { kind: "binding", step, fromStep: bytes.fromStep, path: bytes.path };
}

/** A tie a build accepted with the tied instant `gapMs` (above 0) after its source: one clock read for one build, two for the other. */
export type ClockTie = {
  readonly step: string;
  readonly path: string;
  readonly from: string;
  readonly gapMs: number;
};

/**
 * What a step's `equalsCapture` ties find in what it observed: each tied path must equal its source, except that two instants may differ by the clock
 * split `scenario-tie.ts` bounds. A gap above 0 that is accepted is returned in `splits`; any other difference is exact, as before.
 */
export function tieDifferences(
  step: ScenarioStep,
  observed: Json,
): { failed: Difference[]; splits: ClockTie[] } | ExecutionFailure {
  const failed: Difference[] = [];
  const splits: ClockTie[] = [];
  for (const { path, from } of step.equalsCapture ?? []) {
    const expected = readPointer(observed, from);
    if (expected === undefined || !isJsonScalar(expected))
      return { kind: "binding", step: step.id, fromStep: step.id, path: from };
    const actual = readPointer(observed, path);
    const gap = instantGapMs(actual, expected);
    if (isClockSplit(gap)) {
      if (gap > 0) splits.push({ step: step.id, path, from, gapMs: gap });
      continue;
    }
    failed.push(...differences([{ path, value: expected }], observed));
  }
  return { failed, splits };
}

function differences(
  expectations: readonly ResolvedExpectation[],
  observed: Json,
) {
  const failures: Difference[] = [];
  for (const expectation of expectations) {
    const { path } = expectation;
    const actual = readPointer(observed, path);
    const matches =
      "arrayLength" in expectation
        ? Array.isArray(actual) && actual.length === expectation.arrayLength
        : isDeepStrictEqual(
            expectation.mask === undefined
              ? actual
              : withoutLeaves(
                  actual,
                  expectation.mask,
                  (leaf, found) =>
                    positionValue(`${path}${leaf}`, found) !== undefined,
                ),
            expectation.value,
          );
    if (!matches)
      failures.push({
        path,
        expected:
          "arrayLength" in expectation
            ? { arrayLength: expectation.arrayLength }
            : expectation.mask === undefined
              ? expectation.value
              : displayMasked(expectation.value),
        actual: observedValue(actual),
      });
  }
  return failures;
}

export async function runScenario<Session>(
  document: unknown,
  {
    withSession,
    drivers,
    buildRole,
    signal = new AbortController().signal,
  }: ScenarioRunOptions<Session>,
): Promise<ScenarioResult> {
  const scenario = decodeScenario(document);
  const versions = taskBindings(scenario, buildRole);
  const plan = scenario.steps.map((step) => {
    const driver = drivers[step.surface];
    if (!driver)
      throw new ScenarioValidationError(
        `Scenario "${scenario.id}" step "${step.id}": no Driver registered for "${step.surface}"`,
      );
    return { step, driver };
  });
  const steps: Observation[] = [];
  const evidence: { step: string; raw: Json }[] = [];
  const deferredPositions: {
    step: string;
    path: string;
    expected: Json;
    actual: Json;
  }[] = [];
  const refusals = refusalTracker();
  const clockTies: ClockTie[] = [];
  const report = () => ({
    scenarioId: scenario.id,
    ...(scenario.boundary !== undefined && { boundary: scenario.boundary }),
    normalize: scenario.normalize,
    steps: [...steps],
    ...(evidence.length > 0 && { evidence: [...evidence] }),
    ...(deferredPositions.length > 0 && {
      deferredPositions: [...deferredPositions],
    }),
    ...(refusals.reads().length > 0 && { auditReads: refusals.reads() }),
    ...(refusals.unjudged().length > 0 && {
      unjudgedRefusals: refusals.unjudged(),
    }),
    ...(clockTies.length > 0 && { clockTies: [...clockTies] }),
  });
  let activeStep: string | null = null;
  let entered = false;
  let completed = false;
  let executionFailure: ExecutionFailure | undefined;
  const driverCleanup: unknown[] = [];
  const aborted = (): Extract<ExecutionFailure, { kind: "aborted" }> => ({
    kind: "aborted",
    step: activeStep,
    message: describe(signal.reason),
  });
  try {
    signal.throwIfAborted();
    await withSession(async (session) => {
      if (entered)
        throw new Error("Session invoked the Scenario more than once");
      entered = true;
      executionFailure = await execute(session);
      completed = true;
    }, signal);
    throwFailures(driverCleanup);
    const failure =
      executionFailure ?? (signal.aborted ? aborted() : undefined);
    if (failure) return { ...report(), kind: "failed", failure };
    if (!completed)
      return {
        ...report(),
        kind: "failed",
        failure: {
          kind: "session",
          message: "Session did not complete the Scenario",
        },
      };
    return { ...report(), kind: "passed" };
  } catch (cause) {
    const interrupted = signal.aborted ? aborted() : undefined;
    const during = executionFailure ?? interrupted;
    const cleanup = combineFailures([...driverCleanup, cause]);
    const message = describe(cleanup);
    const causes = errorCauses(cleanup);
    const detail = cleanupDetail(cleanup);
    const failure: ScenarioFailure =
      interrupted && cleanup === signal.reason
        ? (executionFailure ?? interrupted)
        : entered
          ? {
              kind: "teardown",
              message,
              ...(during && { during }),
              ...(causes.length > 0 && { causes }),
              ...detail,
            }
          : {
              kind: "session",
              message,
              ...(causes.length > 0 && { causes }),
              ...detail,
            };
    return { ...report(), kind: "failed", failure };
  }

  async function execute(
    session: Session,
  ): Promise<ExecutionFailure | undefined> {
    const observations = new Map<string, Json>();
    for (const { step, driver } of plan) {
      activeStep = step.id;
      signal.throwIfAborted();
      const input = resolveBindings(
        step.input,
        step.bindings ?? [],
        observations,
        step.id,
        versions,
      );
      if (input.kind === "binding") return input;
      const expectations: ResolvedExpectation[] = [];
      const auditRead = isAuditRead(input.value);
      const deferred: {
        step: string;
        path: Expectation["path"];
        expected: Json;
        length?: number;
      }[] = [];
      for (const expectation of step.expect) {
        if ("derived" in expectation) {
          const rule = importOrderRule(scenario.id, step, expectation.path);
          if (!rule)
            throw new ScenarioValidationError(
              `Unregistered public order at ${step.id}:${expectation.path}`,
            );
          const value = rule.read(observations);
          if (value === undefined)
            return {
              kind: "binding",
              step: step.id,
              fromStep: rule.from[0]?.step ?? step.id,
              path: expectation.path,
            };
          expectations.push({ path: expectation.path, value });
          continue;
        }
        if ("arrayLength" in expectation) {
          if (
            defersPosition(scenario.parity, buildRole, expectation, auditRead)
          )
            deferred.push({
              step: step.id,
              path: expectation.path,
              expected: { arrayLength: expectation.arrayLength },
              length: expectation.arrayLength,
            });
          else expectations.push(expectation);
          continue;
        }
        const expected = resolveExpectation(expectation, observations, step.id);
        if (expected.kind === "binding") return expected;
        if (
          defersPosition(scenario.parity, buildRole, expectation, auditRead)
        ) {
          deferred.push({
            step: step.id,
            path: expectation.path,
            expected: expected.value,
          });
          continue;
        }
        const masked = leavesToMask(
          scenario.parity,
          buildRole,
          expectation,
          expected.value,
        );
        if (masked.length > 0) {
          for (const leaf of masked)
            deferred.push({
              step: step.id,
              path: `${expectation.path}${leaf}` as Expectation["path"],
              expected: leafAt(expected.value, leaf) as Json,
            });
          expectations.push({
            path: expectation.path,
            value: withoutLeaves(expected.value, masked) as Json,
            mask: masked,
          });
          continue;
        }
        expectations.push({ path: expectation.path, value: expected.value });
      }
      let observed: Json;
      try {
        const value = await untilAborted(signal, async () =>
          driver({
            session,
            input: input.value,
            signal,
            recordEvidence: (raw) => {
              evidence.push({ step: step.id, raw: structuredClone(raw) });
            },
          }),
        );
        signal.throwIfAborted();
        observed = structuredClone(decodeObservation(value));
      } catch (cause) {
        if (signal.aborted && cause === signal.reason) throw cause;
        const driverFailure = (error: unknown): ExecutionFailure => ({
          kind: "driver",
          step: step.id,
          surface: step.surface,
          message: describe(error),
        });
        if (cause instanceof OperationCleanupFailure) {
          executionFailure =
            signal.aborted && cause.operation === signal.reason
              ? aborted()
              : driverFailure(cause.operation);
          driverCleanup.push(cause.cleanup);
          throw cause.cleanup;
        }
        if (cause instanceof ScratchCleanupRefused) {
          driverCleanup.push(cause);
          throw cause;
        }
        return driverFailure(cause);
      }
      steps.push({ id: step.id, surface: step.surface, observed });
      if (scenario.parity === "outcome")
        refusals.observe(step, input.value, observed);
      for (const { length, ...each } of deferred) {
        const found = readPointer(observed, each.path);
        const actual = observedValue(found);
        const held =
          length === undefined
            ? isDeepStrictEqual(actual, { kind: "value", value: each.expected })
            : Array.isArray(found) && found.length === length;
        if (!held) deferredPositions.push({ ...each, actual: actual as Json });
      }
      const failed = differences(expectations, observed);
      const ties = tieDifferences(step, observed);
      if (!("failed" in ties)) return ties;
      failed.push(...ties.failed);
      clockTies.push(...ties.splits);
      if (failed.length > 0)
        return { kind: "assertion", step: step.id, differences: failed };
      for (const { step: stepId, path } of scenario.normalize) {
        if (stepId !== step.id) continue;
        const value = readPointer(observed, path);
        const normalization = registeredNormalization(step, path, scenario.id);
        if (normalization && !normalization.accepts(value))
          return {
            kind: "normalization",
            step: step.id,
            path,
            expectedType: normalization.valueType,
          };
        if (value === undefined || !isJsonScalar(value))
          return { kind: "normalization", step: step.id, path };
      }
      for (const path of step.capture ?? []) {
        const value = readPointer(observed, path);
        const accepts = registeredCapture(scenario.id, step, path, buildRole, {
          session,
          observed,
          input: input.value,
        });
        if (
          value === undefined ||
          value === null ||
          !isJsonScalar(value) ||
          (accepts && !accepts(value))
        )
          return { kind: "binding", step: step.id, fromStep: step.id, path };
      }
      observations.set(step.id, observed);
    }
  }
}
