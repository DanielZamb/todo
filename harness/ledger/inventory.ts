import { readdirSync, readFileSync } from "node:fs";

export const candidate15Pin = "d9a9ef9a8f7f1c49ba309025d33016471389669f";
const surfaces = ["http", "cli", "sse", "electron"] as const;
const policies = ["parity", "approved-difference", "dropped", "open"] as const;
type Policy = (typeof policies)[number];
type Surface = (typeof surfaces)[number];

export type Capability = {
  readonly id: string;
  readonly surface: Surface;
  readonly source: string;
  readonly scenario: string;
  readonly policy: Policy;
  readonly ruling: string;
  readonly candidate: string;
  readonly expect: string;
};

export type CandidateEvidence = {
  readonly scenario: string;
  readonly citation: string;
};

export type RewriteEvidence = CandidateEvidence & {
  readonly result: "green";
  readonly kind: "differential" | "approved-difference" | "absence";
};

export type Evidence = {
  readonly candidate?: CandidateEvidence;
  readonly rewrite?: RewriteEvidence;
};

function member<T extends string>(values: readonly T[], value: string) {
  return values.find((entry) => entry === value);
}

export function readRows(text: string, file: string): Capability[] {
  return text
    .trimEnd()
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .map((line, index) => {
      const [
        id,
        rawSurface,
        source,
        scenario,
        rawPolicy,
        ruling,
        candidate,
        expect,
        ...extra
      ] = line.split("\t");
      const surface = member(surfaces, rawSurface ?? "");
      const policy = member(policies, rawPolicy ?? "");
      if (
        !id?.match(/^(http|cli|sse|electron)\.[a-z0-9][a-z0-9._-]*$/) ||
        !surface ||
        !id.startsWith(`${surface}.`) ||
        !source?.match(/^[\w.-]+(?:\/[\w.-]+)+:[1-9]\d*$/) ||
        source.split("/").includes("..") ||
        !scenario?.match(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) ||
        !policy ||
        ruling === undefined ||
        !candidate ||
        !expect ||
        extra.length
      )
        throw new Error(
          `${file}: malformed capability row ${index + 1}: ${id}`,
        );
      if ((policy === "approved-difference" || policy === "dropped") && !ruling)
        throw new Error(`${id}: policy ${policy} requires a ruling`);
      return {
        id,
        surface,
        source,
        scenario,
        policy,
        ruling,
        candidate,
        expect,
      };
    });
}

export function loadInventory() {
  const data = new URL("./data/", import.meta.url);
  return readdirSync(data)
    .filter((name) => name.endsWith(".tsv"))
    .sort()
    .flatMap((name) =>
      readRows(readFileSync(new URL(name, data), "utf8"), name),
    );
}

const greenKind = {
  parity: "differential",
  "approved-difference": "approved-difference",
  dropped: "absence",
  open: undefined,
} as const;

export function withEvidence(row: Capability, evidence: Evidence = {}) {
  const { candidate, rewrite } = evidence;
  if (candidate && (!candidate.scenario.trim() || !candidate.citation.trim()))
    throw new Error(
      `${row.id}: candidate evidence requires a Scenario and citation`,
    );
  if (
    rewrite &&
    (rewrite.kind !== greenKind[row.policy] ||
      rewrite.scenario !== row.scenario ||
      !rewrite.citation.trim() ||
      (rewrite.kind === "differential" && candidate?.scenario !== row.scenario))
  )
    throw new Error(
      `${row.id}: rewrite evidence does not prove the intended Scenario and policy`,
    );
  const disposition: Policy = rewrite ? row.policy : "open";
  const proof = rewrite
    ? "green-rewrite"
    : candidate
      ? "c15-exercised"
      : "planned";
  return { ...row, disposition, proof, evidence };
}

export type Fact = { readonly id: string; readonly value: string };

export function auditFacts(expected: readonly Fact[], actual: readonly Fact[]) {
  const index = (facts: readonly Fact[]) => {
    const values = new Map<string, string>();
    const duplicates = new Set<string>();
    for (const { id, value } of facts) {
      if (values.has(id)) duplicates.add(id);
      values.set(id, value);
    }
    return { values, duplicates: [...duplicates].sort() };
  };
  const want = index(expected);
  const have = index(actual);
  return {
    missing: [...want.values.keys()]
      .filter((id) => !have.values.has(id))
      .sort(),
    extra: [...have.values.keys()].filter((id) => !want.values.has(id)).sort(),
    altered: [...want.values]
      .flatMap(([id, value]) => {
        const actualValue = have.values.get(id);
        return actualValue === undefined || actualValue === value
          ? []
          : [{ id, expected: value, actual: actualValue }];
      })
      .sort((a, b) => a.id.localeCompare(b.id, "en")),
    duplicates: { expected: want.duplicates, actual: have.duplicates },
  };
}

export function auditClean(audit: ReturnType<typeof auditFacts>) {
  return !(
    audit.missing.length ||
    audit.extra.length ||
    audit.altered.length ||
    audit.duplicates.expected.length ||
    audit.duplicates.actual.length
  );
}
