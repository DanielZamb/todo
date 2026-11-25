import { resolve } from "node:path";
import type { ScenarioResult } from "../../../src/scenario-runner.ts";
import { TRACK3_LIVE_BATCHES } from "./live-scenarios.ts";
import type { Track3BatchId } from "./partition.ts";

export type Track3LiveCliArgs = {
  readonly cliBin: string;
  readonly serverBin: string;
  readonly electronBin: string;
  readonly distDir: string;
  readonly outDir: string;
  readonly batchIds: readonly Track3BatchId[];
};

/** Parses CLI arguments for the packaged M7-1 Track 3 Bucket B live runner. */
export function parseTrack3LiveCliArgs(
  argv: readonly string[],
): Track3LiveCliArgs {
  const [cliBin, serverBin, electronBin, distDir, ...rest] = argv;
  if (!cliBin || !serverBin || !electronBin || !distDir) {
    throw new Error(
      "Usage: live.ts <cliBin> <serverBin> <electronBin> <distDir> --out <outDir> [--batch <id,...>]",
    );
  }
  let outDir: string | undefined;
  const requested: Track3BatchId[] = [];
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (flag === "--out" && value) outDir = resolve(value);
    else if (flag === "--batch" && value) {
      for (const rawId of value.split(",")) {
        const found = TRACK3_LIVE_BATCHES.find((b) => b.id === rawId.trim());
        if (!found) throw new Error(`Unknown --batch ${rawId.trim()}`);
        if (!requested.includes(found.id)) requested.push(found.id);
      }
    } else throw new Error(`Unexpected Track 3 live argument ${String(flag)}`);
  }
  if (!outDir) throw new Error("--out <outDir> is required");
  return {
    cliBin: resolve(cliBin),
    serverBin: resolve(serverBin),
    electronBin: resolve(electronBin),
    distDir: resolve(distDir),
    outDir,
    batchIds:
      requested.length > 0 ? requested : TRACK3_LIVE_BATCHES.map((b) => b.id),
  };
}

export type Track3LiveBatchReportRow = {
  readonly number: number;
  readonly id: Track3BatchId;
  readonly title: string;
  readonly status: ScenarioResult["kind"];
  readonly screenshot: string;
  readonly ledgerRows: readonly string[];
};

/** Builds an honest rewrite-only live report (no fabricated candidate citations). */
export function buildTrack3LiveReport(
  rows: readonly Track3LiveBatchReportRow[],
  keychainEventCount: number,
) {
  const passed = rows.filter((r) => r.status === "passed");
  const coveredRows = passed.flatMap((r) => r.ledgerRows);
  return {
    track: "m7-1-track3-electron" as const,
    mode: "rewrite-only" as const,
    batchesPassed: passed.length,
    batchesTotal: rows.length,
    coveredRowCount: coveredRows.length,
    coveredRows,
    rewriteOnlyBatches: passed.map((r) => r.id),
    pendingCandidateRows: [...coveredRows].sort(),
    batches: rows,
    keychainEventCount,
  };
}
