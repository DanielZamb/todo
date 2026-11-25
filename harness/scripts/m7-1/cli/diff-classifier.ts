import { createHash } from "node:crypto";
import {
  type E1e1341aAuditReport,
  type HelpDiffEntry,
  type SchemaDiffEntry,
  stripVolatileFields,
} from "./types.ts";

const sha256 = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");

function normalizeHelpText(text: string): string {
  return text
    .replace(/\r\n/gu, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();
}

function extractFlagsFromHelpText(text: string): Set<string> {
  const flags = new Set<string>();
  for (const match of text.matchAll(
    /(?:^|[\s[\]|(,])(--[a-z0-9-]+|-[hv])\b/gu,
  )) {
    const token = match[1];
    if (token) flags.add(token);
  }
  return flags;
}

const IGNORED_SCHEMA_KEYS = new Set([
  "generated_at",
  "$comment",
  "description",
  "title",
]);

function normalizeJsonSchemaAst(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(normalizeJsonSchemaAst);
  if (node !== null && typeof node === "object") {
    const entries = Object.entries(node as Record<string, unknown>)
      .filter(([key]) => !IGNORED_SCHEMA_KEYS.has(key))
      .sort(([left], [right]) => left.localeCompare(right, "en"));
    const out: Record<string, unknown> = {};
    for (const [key, value] of entries) {
      if (key === "required" && Array.isArray(value)) {
        out[key] = [...value]
          .map(String)
          .sort((a, b) => a.localeCompare(b, "en"));
      } else {
        out[key] = normalizeJsonSchemaAst(value);
      }
    }
    return out;
  }
  return node;
}

function sameSchemaShape(left: unknown, right: unknown): boolean {
  return (
    JSON.stringify(normalizeJsonSchemaAst(left)) ===
    JSON.stringify(normalizeJsonSchemaAst(right))
  );
}

/** Compare candidate 15 vs rewrite `--help` outputs and classify P2 e1e1341a drift. */
export function compareHelpOutputs(options: {
  readonly command: string;
  readonly format: "text" | "json";
  readonly candidateExit: number | null;
  readonly rewriteExit: number | null;
  readonly candidateText: string;
  readonly rewriteText: string;
}): HelpDiffEntry {
  const candidateSha256 = sha256(options.candidateText);
  const rewriteSha256 = sha256(options.rewriteText);
  if (
    options.candidateExit !== options.rewriteExit ||
    options.candidateExit !== 0
  ) {
    return {
      command: options.command,
      format: options.format,
      candidateExit: options.candidateExit,
      rewriteExit: options.rewriteExit,
      candidateSha256,
      rewriteSha256,
      classification: "regression",
      reason: "help-exit-mismatch",
      detail: `exit c15=${options.candidateExit} rw=${options.rewriteExit}`,
    };
  }
  if (candidateSha256 === rewriteSha256) {
    return {
      command: options.command,
      format: options.format,
      candidateExit: options.candidateExit,
      rewriteExit: options.rewriteExit,
      candidateSha256,
      rewriteSha256,
      classification: "exact-byte-match",
      reason: "identical-bytes",
    };
  }
  if (options.format === "json") {
    try {
      const left = JSON.parse(options.candidateText) as Record<string, unknown>;
      const right = JSON.parse(options.rewriteText) as Record<string, unknown>;
      const normLeft = normalizeHelpText(String(left.text ?? ""));
      const normRight = normalizeHelpText(String(right.text ?? ""));
      if (
        normLeft === normRight &&
        JSON.stringify(stripVolatileFields({ ...left, text: normLeft })) ===
          JSON.stringify(stripVolatileFields({ ...right, text: normRight }))
      ) {
        return {
          command: options.command,
          format: "json",
          candidateExit: options.candidateExit,
          rewriteExit: options.rewriteExit,
          candidateSha256,
          rewriteSha256,
          classification: "volatile-only-match",
          reason: "volatile-generated-at-only",
        };
      }
      return classifyTextDiff(
        options,
        normLeft,
        normRight,
        candidateSha256,
        rewriteSha256,
      );
    } catch {
      return {
        command: options.command,
        format: "json",
        candidateExit: options.candidateExit,
        rewriteExit: options.rewriteExit,
        candidateSha256,
        rewriteSha256,
        classification: "regression",
        reason: "help-invalid-json",
      };
    }
  }
  const normLeft = normalizeHelpText(options.candidateText);
  const normRight = normalizeHelpText(options.rewriteText);
  if (normLeft === normRight) {
    return {
      command: options.command,
      format: "text",
      candidateExit: options.candidateExit,
      rewriteExit: options.rewriteExit,
      candidateSha256,
      rewriteSha256,
      classification: "volatile-only-match",
      reason: "whitespace-only",
    };
  }
  return classifyTextDiff(
    options,
    normLeft,
    normRight,
    candidateSha256,
    rewriteSha256,
  );
}

function classifyTextDiff(
  options: {
    readonly command: string;
    readonly format: "text" | "json";
    readonly candidateExit: number | null;
    readonly rewriteExit: number | null;
  },
  candidateHelp: string,
  rewriteHelp: string,
  candidateSha256: string,
  rewriteSha256: string,
): HelpDiffEntry {
  const leftFlags = extractFlagsFromHelpText(candidateHelp);
  const rightFlags = extractFlagsFromHelpText(rewriteHelp);
  const missingFlags = [...leftFlags]
    .filter((flag) => !rightFlags.has(flag))
    .sort();
  if (missingFlags.length > 0 && !rewriteHelp.includes("todo --help")) {
    return {
      command: options.command,
      format: options.format,
      candidateExit: options.candidateExit,
      rewriteExit: options.rewriteExit,
      candidateSha256,
      rewriteSha256,
      classification: "regression",
      reason: "help-missing-local-flag",
      detail: `missing flags: ${missingFlags.join(", ")}`,
    };
  }
  const layoutRef =
    rewriteHelp.includes("todo --help") ||
    rewriteHelp.includes("todo man index") ||
    rewriteHelp.includes("Global flags");
  return {
    command: options.command,
    format: options.format,
    candidateExit: options.candidateExit,
    rewriteExit: options.rewriteExit,
    candidateSha256,
    rewriteSha256,
    classification: "approved-difference-candidate",
    reason: layoutRef ? "help-global-flag-layout" : "help-prose-wording",
    ...(missingFlags.length > 0
      ? { detail: `deferred globals: ${missingFlags.join(", ")}` }
      : {}),
  };
}

/** Compare candidate 15 vs rewrite `todo schema <cmd>` outputs byte-wise and AST-wise. */
export function compareSchemaOutputs(options: {
  readonly command: string;
  readonly candidateExit: number | null;
  readonly rewriteExit: number | null;
  readonly candidateText: string;
  readonly rewriteText: string;
}): SchemaDiffEntry {
  const candidateSha256 = sha256(options.candidateText);
  const rewriteSha256 = sha256(options.rewriteText);
  if (
    options.candidateExit !== options.rewriteExit ||
    options.candidateExit !== 0
  ) {
    return {
      command: options.command,
      candidateExit: options.candidateExit,
      rewriteExit: options.rewriteExit,
      candidateSha256,
      rewriteSha256,
      classification: "regression",
      reason: "schema-exit-mismatch",
      detail: `exit c15=${options.candidateExit} rw=${options.rewriteExit}`,
    };
  }
  if (candidateSha256 === rewriteSha256) {
    return {
      command: options.command,
      candidateExit: options.candidateExit,
      rewriteExit: options.rewriteExit,
      candidateSha256,
      rewriteSha256,
      classification: "exact-byte-match",
      reason: "identical-bytes",
    };
  }
  let left: Record<string, unknown>;
  let right: Record<string, unknown>;
  try {
    left = JSON.parse(options.candidateText) as Record<string, unknown>;
    right = JSON.parse(options.rewriteText) as Record<string, unknown>;
  } catch {
    return {
      command: options.command,
      candidateExit: options.candidateExit,
      rewriteExit: options.rewriteExit,
      candidateSha256,
      rewriteSha256,
      classification: "regression",
      reason: "schema-invalid-json",
    };
  }
  if (
    JSON.stringify(stripVolatileFields(left)) ===
    JSON.stringify(stripVolatileFields(right))
  ) {
    return {
      command: options.command,
      candidateExit: options.candidateExit,
      rewriteExit: options.rewriteExit,
      candidateSha256,
      rewriteSha256,
      classification: "volatile-only-match",
      reason: "volatile-generated-at-only",
    };
  }
  if (sameSchemaShape(left, right)) {
    return {
      command: options.command,
      candidateExit: options.candidateExit,
      rewriteExit: options.rewriteExit,
      candidateSha256,
      rewriteSha256,
      classification: "approved-difference-candidate",
      reason: "schema-metadata-only",
    };
  }
  const topLeft = { ...left, $defs: undefined, definitions: undefined };
  const topRight = { ...right, $defs: undefined, definitions: undefined };
  if (
    sameSchemaShape(topLeft, topRight) ||
    (left.properties !== undefined &&
      right.properties !== undefined &&
      sameSchemaShape(left.properties, right.properties))
  ) {
    return {
      command: options.command,
      candidateExit: options.candidateExit,
      rewriteExit: options.rewriteExit,
      candidateSha256,
      rewriteSha256,
      classification: "approved-difference-candidate",
      reason: "schema-def-alias-equivalent",
    };
  }
  return {
    command: options.command,
    candidateExit: options.candidateExit,
    rewriteExit: options.rewriteExit,
    candidateSha256,
    rewriteSha256,
    classification: "regression",
    reason: "schema-semantic-drift",
  };
}

/** Build a summary report from `--help` and `todo schema` comparison entries. */
export function buildE1e1341aReport(
  helpEntries: readonly HelpDiffEntry[],
  schemaEntries: readonly SchemaDiffEntry[],
  commandsChecked: number,
): E1e1341aAuditReport {
  const all = [...helpEntries, ...schemaEntries];
  return {
    pin: "e1e1341a",
    commandsChecked,
    helpEntries,
    schemaEntries,
    summary: {
      exactByteMatch: all.filter(
        (entry) => entry.classification === "exact-byte-match",
      ).length,
      volatileOnlyMatch: all.filter(
        (entry) => entry.classification === "volatile-only-match",
      ).length,
      approvedDifferenceCandidate: all.filter(
        (entry) => entry.classification === "approved-difference-candidate",
      ).length,
      regression: all.filter((entry) => entry.classification === "regression")
        .length,
    },
  };
}

/** Render the P2 e1e1341a audit into Markdown for L3 review / escalation. */
export function formatE1e1341aMarkdown(report: E1e1341aAuditReport): string {
  const lines = [
    `# P2 ${report.pin} Help and Schema Diff Audit`,
    "",
    `- Commands checked: ${report.commandsChecked}`,
    `- Exact byte matches: ${report.summary.exactByteMatch}`,
    `- Volatile-only matches: ${report.summary.volatileOnlyMatch}`,
    `- Approved-difference candidates: ${report.summary.approvedDifferenceCandidate}`,
    `- Regressions: ${report.summary.regression}`,
    "",
    "| Surface | Command | Classification | Reason | Detail |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const entry of report.helpEntries) {
    if (entry.classification === "exact-byte-match") continue;
    lines.push(
      `| help:${entry.format} | ${entry.command} | ${entry.classification} | ${entry.reason} | ${entry.detail ?? "-"} |`,
    );
  }
  for (const entry of report.schemaEntries) {
    if (entry.classification === "exact-byte-match") continue;
    lines.push(
      `| schema | ${entry.command} | ${entry.classification} | ${entry.reason} | ${entry.detail ?? "-"} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}
