import type {
  CandidateEvidence,
  Capability,
  Evidence,
  RewriteEvidence,
} from "../../../ledger/inventory.ts";
import { withEvidence } from "../../../ledger/inventory.ts";
import type { PartitionAuditReport, Track3BatchId } from "./partition.ts";

export type Track3RowReceipt = {
  readonly id: string;
  readonly candidateCitation?: string | undefined;
  readonly rewriteCitation?: string | undefined;
};

export type Track3EvidenceBuildResult = {
  readonly entries: Readonly<Record<string, Evidence>>;
  readonly pendingCandidateRows: readonly string[];
  readonly greenRewriteRows: readonly string[];
  readonly candidateOnlyRows: readonly string[];
};

export type Track3Report = {
  readonly track: "m7-1-track3-electron";
  readonly mode: "audit" | "dry-run" | "rewrite-only" | "paired";
  readonly audit: PartitionAuditReport;
  readonly batches: readonly Track3BatchId[];
  readonly greenRewriteRows: readonly string[];
  readonly candidateOnlyRows: readonly string[];
  readonly pendingCandidateRows: readonly string[];
};

function cleanCitation(raw: string | undefined, label: string, id: string) {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error(`${id}: ${label} must be non-empty when supplied.`);
  }
  return trimmed;
}

/**
 * Emits a sorted `electron.*`-only evidence map compatible with W1's `merge-evidence.ts`
 * and `harness/ledger/query.ts`, strictly honoring `inventory.ts:112-121`:
 * - Differential `parity` rows require BOTH `candidate.scenario === row.scenario` and `rewrite`.
 * - Rewrite-only receipts (no candidate arm citation yet) are held in `pendingCandidateRows`
 *   rather than emitting invalid `rewrite`-only differential JSON.
 */
export function buildTrack3EvidenceFragment(input: {
  readonly electronRows: readonly Capability[];
  readonly receipts: readonly Track3RowReceipt[];
}): Track3EvidenceBuildResult {
  const rowMap = new Map<string, Capability>();
  for (const row of input.electronRows) {
    if (row.surface === "electron") rowMap.set(row.id, row);
  }

  const seen = new Set<string>();
  const unsorted: Array<readonly [string, Evidence]> = [];
  const pendingCandidateRows: string[] = [];
  const greenRewriteRows: string[] = [];
  const candidateOnlyRows: string[] = [];

  for (const receipt of input.receipts) {
    if (!receipt.id.startsWith("electron.")) {
      throw new Error(
        `Track 3 evidence accepts electron.* rows only; got ${receipt.id}.`,
      );
    }
    if (seen.has(receipt.id)) {
      throw new Error(`Duplicate Track 3 receipt for ${receipt.id}.`);
    }
    seen.add(receipt.id);

    const row = rowMap.get(receipt.id);
    if (!row) {
      throw new Error(`Unknown Electron capability row: ${receipt.id}.`);
    }
    if (row.policy !== "parity") {
      throw new Error(
        `Track 3 receipt refused for non-parity row ${receipt.id} (policy=${row.policy}).`,
      );
    }

    const candidateText = cleanCitation(
      receipt.candidateCitation,
      "candidateCitation",
      row.id,
    );
    const rewriteText = cleanCitation(
      receipt.rewriteCitation,
      "rewriteCitation",
      row.id,
    );

    if (candidateText === undefined && rewriteText !== undefined) {
      pendingCandidateRows.push(row.id);
      continue;
    }
    if (candidateText === undefined) continue;

    const candidate: CandidateEvidence = {
      scenario: row.scenario,
      citation: candidateText,
    };
    const rewrite: RewriteEvidence | undefined =
      rewriteText !== undefined
        ? {
            scenario: row.scenario,
            citation: rewriteText,
            kind: "differential",
            result: "green",
          }
        : undefined;
    const evidence: Evidence =
      rewrite !== undefined ? { candidate, rewrite } : { candidate };

    withEvidence(row, evidence);
    unsorted.push([row.id, evidence]);
    if (rewrite !== undefined) greenRewriteRows.push(row.id);
    else candidateOnlyRows.push(row.id);
  }

  unsorted.sort(([a], [b]) => a.localeCompare(b));
  return {
    entries: Object.fromEntries(unsorted),
    pendingCandidateRows: [...pendingCandidateRows].sort(),
    greenRewriteRows: [...greenRewriteRows].sort(),
    candidateOnlyRows: [...candidateOnlyRows].sort(),
  };
}

/** Serializes sorted Track 3 evidence entries to match `harness/ledger/evidence.json` formatting. */
export function formatTrack3EvidenceJson(
  entries: Readonly<Record<string, Evidence>>,
): string {
  const sorted = Object.keys(entries)
    .sort()
    .flatMap((key) => {
      const value = entries[key];
      return value !== undefined ? ([[key, value]] as const) : [];
    });
  return `${JSON.stringify(Object.fromEntries(sorted), null, 2)}\n`;
}

/** Builds the structured Track 3 summary report combining partition audit and evidence counts. */
export function buildTrack3Report(input: {
  readonly mode: Track3Report["mode"];
  readonly audit: PartitionAuditReport;
  readonly evidenceResult: Track3EvidenceBuildResult;
  readonly batches: readonly Track3BatchId[];
}): Track3Report {
  return {
    track: "m7-1-track3-electron",
    mode: input.mode,
    audit: input.audit,
    batches: [...input.batches],
    greenRewriteRows: input.evidenceResult.greenRewriteRows,
    candidateOnlyRows: input.evidenceResult.candidateOnlyRows,
    pendingCandidateRows: input.evidenceResult.pendingCandidateRows,
  };
}
