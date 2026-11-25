import { readFileSync } from "node:fs";
import {
  type Capability,
  loadInventory,
  type RewriteEvidence,
  withEvidence,
} from "../../../ledger/inventory.ts";
import { readLedger } from "../../../ledger/query.ts";
import { BATCH_NAMES, type BatchName, type RowCheckResult } from "./types.ts";

export type Track2Row = Capability;

export interface Track2Partition {
  readonly all: readonly Track2Row[];
  readonly byBatch: Readonly<Record<BatchName, readonly Track2Row[]>>;
  readonly counts: Readonly<Record<BatchName, number>>;
}

export interface Track2EvidenceEntry {
  readonly candidate: {
    readonly scenario: string;
    readonly citation: string;
  };
  readonly rewrite: RewriteEvidence;
}

const MULTI_WORD_SLUGS: Readonly<Record<string, readonly string[]>> = {
  todo: [],
  "config-get": ["config", "get"],
  "config-set": ["config", "set"],
  "config-show": ["config", "show"],
  "diagnostics-compare": ["diagnostics", "compare"],
  "diagnostics-export": ["diagnostics", "export"],
  "diagnostics-import": ["diagnostics", "import"],
  "diagnostics-runs": ["diagnostics", "runs"],
  "diagnostics-show": ["diagnostics", "show"],
  "profile-delete": ["profile", "delete"],
  "profile-list": ["profile", "list"],
  "review-daily": ["review", "daily"],
  "review-weekly": ["review", "weekly"],
  "snapshot-create": ["snapshot", "create"],
  "snapshot-list": ["snapshot", "list"],
  "snapshot-prune": ["snapshot", "prune"],
  "snapshot-restore": ["snapshot", "restore"],
  "snapshot-show": ["snapshot", "show"],
  "sync-obsidian": ["sync", "obsidian"],
};

/** Resolve an inventory command slug (e.g. `diagnostics-runs`) into CLI subcommand tokens. */
export function commandPathFromSlug(slug: string): readonly string[] {
  const mapped = MULTI_WORD_SLUGS[slug];
  if (mapped !== undefined) return mapped;
  return [slug];
}

/** Format a CLI command path into display text (`todo` for root). */
export function formatCommandDisplay(path: readonly string[]): string {
  return path.length === 0 ? "todo" : path.join(" ");
}

/** Determine whether an inventory row belongs to M7-1 Track 2 (non-green non-server CLI parity). */
export function isTrack2CliParityRow(
  row: Capability,
  rewriteResult?: string,
): boolean {
  return (
    row.id.startsWith("cli.") &&
    !row.id.startsWith("cli.server.") &&
    row.policy === "parity" &&
    rewriteResult !== "green"
  );
}

/** Assign one Track 2 CLI parity row id to exactly one consolidated batch runner. */
export function classifyTrack2Batch(id: string): BatchName {
  if (id.startsWith("cli.flag.")) return "flag-matrix";
  if (id.startsWith("cli.argv.") || id.startsWith("cli.refused-flag."))
    return "argv-refusals";
  if (id.startsWith("cli.command.")) return "commands-and-help";
  if (id.startsWith("cli.task-version.")) return "task-version-parity";
  if (
    id.startsWith("cli.error.") ||
    id.startsWith("cli.exit.") ||
    id.startsWith("cli.warning.") ||
    id.startsWith("cli.diagnostics.") ||
    id.startsWith("cli.provisioning.") ||
    id.startsWith("cli.routing.") ||
    id === "cli.version-conflict-intent"
  )
    return "errors-and-exit";
  throw new Error(`Unmapped Track 2 CLI capability id: ${id}`);
}

/** Load and deterministically partition all non-green non-server CLI parity rows. */
export function loadTrack2Partition(
  rows: readonly Capability[] = loadInventory(),
  evidenceJson: string = readFileSync(
    new URL("../../../ledger/evidence.json", import.meta.url),
    "utf8",
  ),
): Track2Partition {
  const entries = readLedger(rows, evidenceJson);
  const buckets: Record<BatchName, Track2Row[]> = {
    "flag-matrix": [],
    "argv-refusals": [],
    "commands-and-help": [],
    "errors-and-exit": [],
    "task-version-parity": [],
  };
  const all: Track2Row[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    if (!isTrack2CliParityRow(entry, entry.evidence.rewrite?.result)) continue;
    if (seen.has(entry.id)) {
      throw new Error(`Duplicate Track 2 CLI capability id: ${entry.id}`);
    }
    seen.add(entry.id);
    const batch = classifyTrack2Batch(entry.id);
    const row: Track2Row = {
      id: entry.id,
      surface: entry.surface,
      source: entry.source,
      scenario: entry.scenario,
      policy: entry.policy,
      ruling: entry.ruling,
      candidate: entry.candidate,
      expect: entry.expect,
    };
    buckets[batch].push(row);
    all.push(row);
  }

  return {
    all,
    byBatch: buckets,
    counts: {
      "flag-matrix": buckets["flag-matrix"].length,
      "argv-refusals": buckets["argv-refusals"].length,
      "commands-and-help": buckets["commands-and-help"].length,
      "errors-and-exit": buckets["errors-and-exit"].length,
      "task-version-parity": buckets["task-version-parity"].length,
    },
  };
}

/** Verify that batch assignments form a total, disjoint partition of `rows`. */
export function verifyPartitionCompleteness(partition: Track2Partition): void {
  let sum = 0;
  const seen = new Set<string>();
  for (const batch of BATCH_NAMES) {
    for (const row of partition.byBatch[batch]) {
      if (seen.has(row.id)) {
        throw new Error(`Duplicate row across batches: ${row.id}`);
      }
      seen.add(row.id);
    }
    sum += partition.counts[batch];
  }
  if (sum !== partition.all.length || seen.size !== partition.all.length) {
    throw new Error(
      `Partition mismatch: sum=${sum}, seen=${seen.size}, all=${partition.all.length}`,
    );
  }
}

/** Build a validated Ledger evidence fragment for all passing Track 2 rows. */
export function buildTrack2EvidenceFragment(
  rows: readonly Track2Row[],
  results: readonly RowCheckResult[],
  citationForResult: (row: Track2Row, result: RowCheckResult) => string,
): Record<string, Track2EvidenceEntry> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const fragment: Record<string, Track2EvidenceEntry> = {};

  for (const result of results) {
    if (result.status !== "pass") continue;
    const row = byId.get(result.id);
    if (!row) throw new Error(`Result references unknown row: ${result.id}`);
    if (row.id.startsWith("cli.server.") || !row.id.startsWith("cli.")) {
      throw new Error(`Refusing non-Track-2 capability id: ${row.id}`);
    }
    const citation = citationForResult(row, result).trim();
    if (!citation) {
      throw new Error(`${row.id}: empty citation for passing Track 2 result`);
    }
    const entry: Track2EvidenceEntry = {
      candidate: { scenario: row.scenario, citation },
      rewrite: {
        scenario: row.scenario,
        citation,
        result: "green",
        kind: "differential",
      },
    };
    const verified = withEvidence(row, entry);
    if (verified.proof !== "green-rewrite") {
      throw new Error(`${row.id}: withEvidence did not yield green-rewrite`);
    }
    fragment[row.id] = entry;
  }

  return Object.fromEntries(
    Object.entries(fragment).sort(([left], [right]) =>
      left.localeCompare(right, "en"),
    ),
  );
}
