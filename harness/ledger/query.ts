import { readFileSync } from "node:fs";
import { Schema } from "effect";
import {
  auditFacts,
  type Capability,
  candidate15Pin,
  loadInventory,
  withEvidence,
} from "./inventory.ts";

const citation = {
  scenario: Schema.String,
  citation: Schema.String,
};
const evidenceSchema = Schema.Record(
  Schema.String,
  Schema.Struct({
    candidate: Schema.optionalKey(Schema.Struct(citation)),
    rewrite: Schema.optionalKey(
      Schema.Struct({
        ...citation,
        kind: Schema.Literals([
          "differential",
          "approved-difference",
          "absence",
        ]),
        result: Schema.Literal("green"),
      }),
    ),
  }),
);

export function readLedger(rows: readonly Capability[], evidenceJson: string) {
  const evidence = Schema.decodeUnknownSync(
    Schema.fromJsonString(evidenceSchema),
  )(evidenceJson);
  const ids = rows.map(({ id }) => ({ id, value: "" }));
  const audit = auditFacts(
    ids,
    Object.keys(evidence).map((id) => ({ id, value: "" })),
  );
  if (audit.duplicates.expected.length || audit.extra.length)
    throw new Error(
      JSON.stringify({
        duplicateIds: audit.duplicates.expected,
        unknownEvidenceIds: audit.extra,
      }),
    );
  return rows.map((row) => withEvidence(row, evidence[row.id]));
}

export function queryLedger() {
  return readLedger(
    loadInventory(),
    readFileSync(new URL("./evidence.json", import.meta.url), "utf8"),
  );
}

export function counts(rows: ReturnType<typeof queryLedger>) {
  function tally<T extends string>(values: readonly T[]) {
    return Object.fromEntries(
      [...new Set(values)]
        .sort()
        .map((value) => [
          value,
          values.filter((entry) => entry === value).length,
        ]),
    );
  }
  return {
    pin: candidate15Pin,
    total: rows.length,
    surfaces: tally(rows.map((row) => row.surface)),
    policy: {
      parity: 0,
      "approved-difference": 0,
      dropped: 0,
      open: 0,
      ...tally(rows.map((row) => row.policy)),
    },
    disposition: {
      parity: 0,
      "approved-difference": 0,
      dropped: 0,
      open: 0,
      ...tally(rows.map((row) => row.disposition)),
    },
    proof: {
      planned: 0,
      "c15-exercised": 0,
      "green-rewrite": 0,
      ...tally(rows.map((row) => row.proof)),
    },
  };
}

if (import.meta.main) {
  const [verb = "counts", selector, ...extra] = process.argv.slice(2);
  if (
    extra.length ||
    (verb !== "counts" && verb !== "list" && verb !== "show") ||
    (verb === "counts" && selector) ||
    (verb === "show" && !selector)
  )
    throw new Error("Usage: query.ts counts | list [id-prefix] | show <id>");
  const rows = queryLedger();
  const result =
    verb === "counts"
      ? counts(rows)
      : verb === "list"
        ? rows.filter(({ id }) => id.startsWith(selector ?? ""))
        : rows.find(({ id }) => id === selector);
  if (result === undefined)
    throw new Error(`No Capability with id ${selector}`);
  console.log(JSON.stringify(result, null, 2));
}
