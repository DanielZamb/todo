import { isDeepStrictEqual } from "node:util";
import { Schema } from "effect";
import { witnessHasEvidence } from "../ledger/witness-specs.ts";
import type { Candidate15Runner } from "./candidate15.ts";
import { positionRanks } from "./oracle-method.ts";
import { isRefusalRowPath } from "./oracle-refusal.ts";
import { address, type BindingSource, oracleRules } from "./oracle-rules.ts";
import { decodeScenario, type Scenario } from "./scenario.ts";
import {
  childPointer,
  isJsonArray,
  isJsonScalar,
  observedValue,
  readPointer,
} from "./scenario-pointer.ts";
import {
  runScenario,
  type ScenarioResult,
  type ScenarioRunOptions,
} from "./scenario-runner.ts";

export type OracleIdentity =
  | ({ readonly kind: "compiled" } & Candidate15Runner["identity"])
  | { readonly kind: "fixture"; readonly source: string };

export type OracleBuild<Session> = Omit<
  ScenarioRunOptions<Session>,
  "signal" | "buildRole"
> & {
  readonly identity: OracleIdentity;
};

type Location = { readonly step: string; readonly path: string };
type ComparedValues = {
  readonly candidate: ReturnType<typeof observedValue>;
  readonly rewrite: ReturnType<typeof observedValue>;
};
type Witness = NonNullable<Scenario["differences"]>[number];

/**
 * The classes of a `method` difference (owner, 2026-11-22 12:30): the two builds differ in how they did something, not in what a client sees.
 * `position-order`: absolute Operation-log positions differ and their equality and order hold. `refusal-row`: the rows an audit read returned differ
 * (their number, labels, order), or the candidate recorded no row for a refusal the server answered; the rewrite must still have recorded one. `clock-tie`:
 * two instants of one response that a Scenario ties differ by 1 to 5 ms on one build or both, one clock read against two, never the later one earlier
 * (`scenario-tie.ts`); the record carries each build's gap.
 */
export const methodClasses = [
  "position-order",
  "refusal-row",
  "clock-tie",
] as const;
export type MethodClass = (typeof methodClasses)[number];
export type MethodCounts = { readonly [Class in MethodClass]: number };

export type OracleDifference = Location &
  ComparedValues &
  (
    | {
        readonly kind: "unexpected" | "capture" | "binding" | "bytes";
      }
    | { readonly kind: "ledger"; readonly row: string; readonly ruling: string }
    | { readonly kind: "normalization"; readonly reason: string }
    | { readonly kind: "method"; readonly class: MethodClass }
  );

export type OracleResult = {
  readonly kind: "matched" | "different" | "incomplete";
  readonly candidate: {
    readonly identity: OracleIdentity;
    readonly result: ScenarioResult;
  };
  readonly rewrite: {
    readonly identity: OracleIdentity;
    readonly result: ScenarioResult;
  };
  readonly differences: readonly OracleDifference[];
  /** How many `method` differences each class has. They never make a result `different`. */
  readonly methodCounts: MethodCounts;
  readonly unwitnessed: readonly Witness[];
};

export function countMethods(
  differences: readonly OracleDifference[],
): MethodCounts {
  const counts = { "position-order": 0, "refusal-row": 0, "clock-tie": 0 };
  for (const difference of differences)
    if (difference.kind === "method") counts[difference.class] += 1;
  return counts;
}

const isSnapshotId = Schema.is(Schema.String.check(Schema.isUUID(4)));

function matchesRewrite(witness: Witness, observed: ComparedValues["rewrite"]) {
  if (witness.rewrite.kind !== "import-snapshot-id")
    return isDeepStrictEqual(observed, witness.rewrite);
  return (
    witness.row === "http.operation.tasks.importtasks" &&
    witness.path === "/body/snapshot_id" &&
    observed.kind === "value" &&
    isSnapshotId(observed.value)
  );
}

function compare(
  candidateRun: ScenarioResult,
  rewriteRun: ScenarioResult,
  rules: ReturnType<typeof oracleRules>,
  parity: Scenario["parity"],
) {
  const differences: OracleDifference[] = [];
  const witnessed = new Set<Witness>();
  const bound = new Set<string>();
  const candidateSteps = new Map(
    candidateRun.steps.map((step) => [step.id, step.observed]),
  );
  const rewriteSteps = new Map(
    rewriteRun.steps.map((step) => [step.id, step.observed]),
  );
  const completed =
    candidateRun.kind === "passed" && rewriteRun.kind === "passed";
  // Under the header, the rows an audit read returned are each build's own (`oracle-refusal.ts`); what binds is that every server-reached refusal has one.
  // The runner records `auditReads` only under the header, and both builds ran the same Scenario, so either run names the same audit steps.
  const auditSteps = new Set(
    completed ? (rewriteRun.auditReads ?? []).map(({ step }) => step) : [],
  );
  // Parity of outcome (owner, 2026-11-22 12:30): Operation-log positions are compared by order, over the leaves both builds show. The audit reads' leaves are not
  // among them (a count of refusal rows is free); a Task's History is, refused attempts included (`oracle-method.ts`).
  const ranks =
    parity === "outcome" && completed
      ? positionRanks(candidateRun.steps, rewriteRun.steps, auditSteps)
      : undefined;
  function seeSource({ step, path }: BindingSource) {
    const left = candidateSteps.get(step);
    const right = rewriteSteps.get(step);
    if (left === undefined || right === undefined) return false;
    const leftValue = readPointer(left, path);
    const rightValue = readPointer(right, path);
    const key = address(step, path);
    if (isDeepStrictEqual(leftValue, rightValue) || bound.has(key)) return true;
    // Both runners have validated the capture even when its key sorts after a consumer.
    return (
      completed &&
      rules.at(step, path)?.kind === "capture" &&
      leftValue != null &&
      rightValue != null &&
      isJsonScalar(leftValue) &&
      isJsonScalar(rightValue) &&
      typeof leftValue === typeof rightValue
    );
  }

  function visit(
    step: string,
    path: string,
    left: Schema.Json | undefined,
    right: Schema.Json | undefined,
  ) {
    const ranked = ranks?.at(step, path);
    if (ranked !== undefined) {
      if (ranked.candidateRank === ranked.rewriteRank) {
        // The same position on one build is the same on the other, and the order holds: how each build numbered its log is its own.
        if (!isDeepStrictEqual(left, right)) {
          bound.add(address(step, path));
          differences.push({
            step,
            path,
            candidate: observedValue(left),
            rewrite: observedValue(right),
            kind: "method",
            class: "position-order",
          });
        }
        return;
      }
      // Different ranks and different raw values: only a Ledger witness may absorb it. A `binding`, a `capture` or a `normalization` rule at the leaf says the
      // builds may differ in the VALUE, never in the order: a position that breaks the order is `unexpected` whatever tied it to another leaf (found by the
      // `m2-9-task-core` probe, P1 79f92716 D0b: a History refusal row placed before its predecessors was absorbed by a binding rule).
    }
    if (isDeepStrictEqual(left, right)) return;
    const candidate = observedValue(left);
    const rewrite = observedValue(right);
    const difference = { step, path, candidate, rewrite };
    if (auditSteps.has(step) && isRefusalRowPath(path)) {
      differences.push({ ...difference, kind: "method", class: "refusal-row" });
      return;
    }
    const rule = rules.at(step, path);
    if (
      rule?.kind === "ledger" &&
      isDeepStrictEqual(candidate, rule.witness.candidate) &&
      matchesRewrite(rule.witness, rewrite) &&
      witnessHasEvidence(rule.witness, candidateRun, rewriteRun)
    ) {
      const { row, ruling } = rule.witness;
      witnessed.add(rule.witness);
      bound.add(address(step, path));
      differences.push({ ...difference, kind: "ledger", row, ruling });
      return;
    }
    if (
      ranked === undefined &&
      completed &&
      rule &&
      rule.kind !== "ledger" &&
      left != null &&
      right != null &&
      isJsonScalar(left) &&
      isJsonScalar(right) &&
      typeof left === typeof right &&
      (!("from" in rule) || rule.from.every(seeSource))
    ) {
      if (rule.kind === "normalization")
        differences.push({
          ...difference,
          kind: rule.kind,
          reason: rule.reason,
        });
      else {
        bound.add(address(step, path));
        differences.push({ ...difference, kind: rule.kind });
      }
      return;
    }
    if (
      left != null &&
      right != null &&
      typeof left === "object" &&
      typeof right === "object"
    ) {
      if (isJsonArray(left) && isJsonArray(right)) {
        for (
          let index = 0;
          index < Math.max(left.length, right.length);
          index++
        )
          visit(
            step,
            childPointer(path, String(index)),
            left[index],
            right[index],
          );
        return;
      }
      if (!isJsonArray(left) && !isJsonArray(right)) {
        const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
        for (const key of [...keys].sort())
          visit(
            step,
            childPointer(path, key),
            Object.hasOwn(left, key) ? left[key] : undefined,
            Object.hasOwn(right, key) ? right[key] : undefined,
          );
        return;
      }
    }
    differences.push({ ...difference, kind: "unexpected" });
  }

  for (const step of candidateRun.steps) {
    const other = rewriteSteps.get(step.id);
    if (other !== undefined) visit(step.id, "", step.observed, other);
  }
  // A leaf with the same raw value on both builds at different ranks sits in a subtree the walk skipped as equal: the equality or the order broke
  // at a leaf whose own value did not move, and it is `unexpected` all the same.
  for (const leaf of ranks?.violations() ?? [])
    differences.push({
      step: leaf.step,
      path: leaf.path,
      candidate: { kind: "value", value: leaf.candidate },
      rewrite: { kind: "value", value: leaf.rewrite },
      kind: "unexpected",
    });
  // A refusal the server answered with no row on the rewrite is `unexpected`; the same on the candidate is a note (its own CLI refuses some cases itself).
  if (auditSteps.size > 0) {
    const missing = (run: ScenarioResult) =>
      new Map(
        (run.auditReads ?? []).map(({ step, missing }) => [step, missing]),
      );
    const theirs = missing(candidateRun);
    const ours = missing(rewriteRun);
    for (const step of new Set([...theirs.keys(), ...ours.keys()])) {
      const candidate = theirs.get(step) ?? [];
      const rewrite = ours.get(step) ?? [];
      if (candidate.length === 0 && rewrite.length === 0) continue;
      differences.push({
        step,
        path: "/rows",
        candidate: { kind: "value", value: { refusalsWithoutRow: candidate } },
        rewrite: { kind: "value", value: { refusalsWithoutRow: rewrite } },
        ...(rewrite.length > 0
          ? { kind: "unexpected" as const }
          : { kind: "method" as const, class: "refusal-row" as const }),
      });
    }
  }
  // Two instants of one response that a build stamped from two clock reads: the gap of each build, side by side. Never `unexpected` (`scenario-tie.ts`).
  if (completed) {
    const gaps = new Map<
      string,
      {
        step: string;
        path: string;
        from: string;
        candidate: number;
        rewrite: number;
      }
    >();
    for (const side of ["candidate", "rewrite"] as const)
      for (const { step, path, from, gapMs } of (side === "candidate"
        ? candidateRun
        : rewriteRun
      ).clockTies ?? []) {
        const key = address(step, path);
        const seen = gaps.get(key) ?? {
          step,
          path,
          from,
          candidate: 0,
          rewrite: 0,
        };
        seen[side] = gapMs;
        gaps.set(key, seen);
      }
    for (const { step, path, from, candidate, rewrite } of gaps.values())
      differences.push({
        step,
        path,
        candidate: { kind: "value", value: { from, gapMs: candidate } },
        rewrite: { kind: "value", value: { from, gapMs: rewrite } },
        kind: "method",
        class: "clock-tie",
      });
  }
  const unwitnessed = rules.witnesses.filter(
    (witness) => !witnessed.has(witness),
  );
  const kind = !completed
    ? "incomplete"
    : unwitnessed.length ||
        differences.some((item) => item.kind === "unexpected")
      ? "different"
      : "matched";
  return {
    kind,
    differences,
    methodCounts: countMethods(differences),
    unwitnessed,
  } satisfies Pick<
    OracleResult,
    "kind" | "differences" | "methodCounts" | "unwitnessed"
  >;
}

export async function runOracle<
  Candidate extends object,
  Rewrite extends object,
>(
  document: unknown,
  {
    candidate,
    rewrite,
    signal,
  }: {
    candidate: OracleBuild<Candidate>;
    rewrite: OracleBuild<Rewrite>;
    signal?: AbortSignal;
  },
): Promise<OracleResult> {
  const scenario = decodeScenario(document);
  const rules = oracleRules(scenario);
  const sessions = new WeakSet<object>();
  async function run<Session extends object>(
    build: OracleBuild<Session>,
    buildRole: "candidate" | "rewrite",
  ) {
    const identity = structuredClone(build.identity);
    const result = await runScenario(scenario, {
      buildRole,
      drivers: build.drivers,
      ...(signal && { signal }),
      withSession: (use, active) =>
        build.withSession((session) => {
          if (sessions.has(session))
            throw new Error("Oracle requires a fresh session for each build");
          sessions.add(session);
          return use(session);
        }, active),
    });
    return { identity, result };
  }
  const left = await run(candidate, "candidate");
  const right = await run(rewrite, "rewrite");
  return {
    candidate: left,
    rewrite: right,
    ...compare(left.result, right.result, rules, scenario.parity),
  };
}
