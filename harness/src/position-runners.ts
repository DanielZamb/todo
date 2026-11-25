/**
 * Which existing Oracle runner runs which Scenario of the position list, and with what arguments.
 *
 * The set of Scenarios is never kept here: `position-scenarios.ts` is the authority, and `position-batch.ts` takes its list from
 * there. This file only says how to run each one, so a Scenario that is on the list and not here is a failure of the test and
 * of the batch, not a silent skip. Nothing in here runs anything.
 */

export const runnerKinds = [
  "m63-oracle",
  "m53-cli-activation",
  "rewrite-oracle",
  "search-oracle",
  "m54-pair",
  "m56-pair",
  "recipe-oracle",
] as const;
export type RunnerKind = (typeof runnerKinds)[number];

/** `none` is a Scenario with no live pair runner, and why. */
export type Runner =
  | { readonly kind: RunnerKind }
  | { readonly kind: "none"; readonly reason: string };

const m51NeedsRunner =
  "Pre-start prepareStore hooks now exist in harness/src/rewrite/session.ts and harness/src/candidate15-session.ts (P3 4768cbde); http-m51-catalog-views-ordinary (plain SQLite seed, no @todo/* imports) only awaits Candidate15Runner.withSession passthrough in harness/src/candidate15.ts and a seeded runner script in harness/scripts/.";

const m55NeedsSeed =
  "No live runner yet: despite pre-start prepareStore hooks (P3 4768cbde), http-m55-dependencies's rewrite seed calls @todo/store (openStore, initializeOwnerAndProfile, createAuthority, authorized Append) with fixed Task ids and timestamps and needs a PLATFORM seed tool outside harness/ (ADR-0010); packages/client-core/consumers/seed-legacy.ts only inserts legacy-id profiles.";

/** Scenario id to runner. The ids are the Scenarios of the position list (`position-scenarios.test.ts` pins them). */
export const runners: ReadonlyMap<string, Runner> = new Map<string, Runner>([
  ["cli-m53-quick-add", { kind: "m53-cli-activation" }],
  ["cli-m54-set-recurrence", { kind: "m54-pair" }],
  ["cli-m56-review-export-obsidian", { kind: "m56-pair" }],
  ["cli-m63-transfer", { kind: "m63-oracle" }],
  ["cli-profile-scope", { kind: "m63-oracle" }],
  ["cli-rm-force", { kind: "m63-oracle" }],
  ["cli-rm-force-snapshots", { kind: "m63-oracle" }],
  ["http-m51-catalog-views-ordinary", { kind: "none", reason: m51NeedsRunner }],
  ["http-m54-series-occurrences", { kind: "recipe-oracle" }],
  ["http-m55-dependencies", { kind: "none", reason: m55NeedsSeed }],
  ["http-m61-attachments", { kind: "recipe-oracle" }],
  ["http-m62-batch-edit", { kind: "recipe-oracle" }],
  ["http-m62-import", { kind: "recipe-oracle" }],
  ["http-m63-transfer", { kind: "m63-oracle" }],
  ["http-m65-delete", { kind: "m63-oracle" }],
  ["http-m65-delete-cut", { kind: "m63-oracle" }],
  ["http-m65-delete-rules", { kind: "m63-oracle" }],
  ["http-m65-lookup", { kind: "m63-oracle" }],
  ["http-m65-sse-revoke", { kind: "m63-oracle" }],
  ["m2-9-task-core", { kind: "rewrite-oracle" }],
  ["m4-2-cli-task-versions", { kind: "rewrite-oracle" }],
  ["m52-cli-legacy-search", { kind: "search-oracle" }],
  ["m7-9-missing-targets", { kind: "recipe-oracle" }],
  ["m7-9-refused-delete", { kind: "recipe-oracle" }],
]);

/** The one invocation of `rewrite-oracle.ts` runs both of these, in this order, and cannot run one alone. */
export const rewriteOracleScenarios = [
  "m4-2-cli-task-versions",
  "m2-9-task-core",
] as const;

/** What a command line needs from the build under test and the checkout the runners live in. */
export type RunContext = {
  /** The checkout whose `harness/` and `apps/` the runners are run from; absolute. */
  readonly repo: string;
  /** The compiled candidate 15 build folder (`todo`, `todo-server`, `receipt.json`); absolute. */
  readonly candidate: string;
  /** The compiled rewrite build folder; absolute. */
  readonly rewrite: string;
  /** The rewrite build's receipt; absolute. */
  readonly receipt: string;
  /** The rewrite's source commit and contract id, read from the receipt. */
  readonly source: string;
  readonly contract: string;
};

export type Command = {
  /** The unit's name: the Scenario id, or `rewrite-oracle` for the runner that takes two. */
  readonly unit: string;
  readonly scenarios: readonly string[];
  readonly kind: RunnerKind;
  readonly argv: readonly [string, ...string[]];
  /** Where the runner writes its result files, when it does (an absolute path inside the batch folder). */
  readonly evidence: string;
  /** The Scenario result files this unit must leave in `evidence`, by file name. */
  readonly resultFiles: readonly string[];
};

const scenarioFile = (context: RunContext, id: string) =>
  `${context.repo}/harness/scenarios/${id}.json`;
const exec = (context: RunContext, script: string) =>
  ["pnpm", "--dir", context.repo, "exec", "bun", script] as const;

/** The command that runs one Scenario's pair (or, for `rewrite-oracle`, both of its Scenarios') with its evidence in `evidence`. */
export function commandFor(
  kind: RunnerKind,
  scenario: string,
  context: RunContext,
  evidence: string,
): Command {
  const { repo, candidate, rewrite, receipt, source, contract } = context;
  switch (kind) {
    case "m63-oracle":
      return {
        unit: scenario,
        scenarios: [scenario],
        kind,
        argv: [
          "bun",
          `${repo}/harness/scripts/m63-oracle.ts`,
          candidate,
          rewrite,
          receipt,
          scenarioFile(context, scenario),
          evidence,
        ],
        evidence,
        resultFiles: [`${scenario}.json`],
      };
    case "recipe-oracle":
      return {
        unit: scenario,
        scenarios: [scenario],
        kind,
        argv: [
          "bun",
          `${repo}/harness/scripts/recipe-oracle.ts`,
          candidate,
          rewrite,
          receipt,
          scenarioFile(context, scenario),
          evidence,
        ],
        evidence,
        resultFiles: [`${scenario}.json`],
      };
    case "m53-cli-activation":
      return {
        unit: scenario,
        scenarios: [scenario],
        kind,
        argv: [
          ...exec(context, "harness/scripts/m53-cli-activation.ts"),
          candidate,
          rewrite,
          source,
          source,
          contract,
        ],
        evidence,
        resultFiles: [],
      };
    case "rewrite-oracle":
      return {
        unit: "rewrite-oracle",
        scenarios: rewriteOracleScenarios,
        kind,
        argv: [
          ...exec(context, "harness/scripts/rewrite-oracle.ts"),
          candidate,
          rewrite,
          receipt,
          evidence,
        ],
        evidence,
        resultFiles: rewriteOracleScenarios.map((id) => `${id}.json`),
      };
    case "search-oracle":
      return {
        unit: scenario,
        scenarios: [scenario],
        kind,
        argv: [
          ...exec(context, "apps/cli/test/packaged/search-oracle.ts"),
          candidate,
          rewrite,
          source,
          scenarioFile(context, scenario),
        ],
        evidence,
        resultFiles: [],
      };
    case "m54-pair":
      return {
        unit: scenario,
        scenarios: [scenario],
        kind,
        argv: [
          "bun",
          `${repo}/harness/scripts/m54-pair.ts`,
          "pair",
          rewrite,
          receipt,
          candidate,
          scenarioFile(context, scenario),
        ],
        evidence,
        resultFiles: [],
      };
    case "m56-pair":
      return {
        unit: scenario,
        scenarios: [scenario],
        kind,
        argv: [
          "bun",
          `${repo}/harness/scripts/m56-pair.ts`,
          candidate,
          rewrite,
          evidence,
        ],
        evidence,
        resultFiles: ["oracle-result.json"],
      };
  }
}
