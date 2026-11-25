import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runArgvRefusalsBatch } from "./argv-refusals.ts";
import { runCommandsAndHelpBatch } from "./commands-and-help.ts";
import { formatE1e1341aMarkdown } from "./diff-classifier.ts";
import { runErrorsAndExitBatch } from "./errors-and-exit.ts";
import { runFlagMatrixBatch } from "./flag-matrix.ts";
import { withCliPairSession } from "./harness-exec.ts";
import {
  buildTrack2EvidenceFragment,
  loadTrack2Partition,
  verifyPartitionCompleteness,
} from "./manifest.ts";
import { runTaskVersionParityBatch } from "./task-version-parity.ts";
import {
  BATCH_NAMES,
  type BatchName,
  type BatchRunReport,
  type E1e1341aAuditReport,
  type RowCheckResult,
} from "./types.ts";

function parseCliArgs(argv: readonly string[]): {
  readonly candidateDir: string;
  readonly rewriteDir: string;
  readonly outDir: string;
  readonly selectedBatch: BatchName | "all";
} {
  const positionals: string[] = [];
  let selectedBatch: BatchName | "all" = "all";

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    if (arg === "--batch") {
      const value = argv[++index] ?? "";
      assert.ok(
        value === "all" || BATCH_NAMES.includes(value as BatchName),
        `Invalid --batch value: ${value}`,
      );
      selectedBatch = value as BatchName | "all";
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  const [candidateDir, rewriteDir, outDir] = positionals;
  if (!candidateDir || !rewriteDir || !outDir || positionals.length !== 3) {
    throw new Error(
      "Usage: bun harness/scripts/m7-1/cli/run.ts <c15-bin-dir> <rewrite-bin-dir> <out-dir> [--batch all|<batch>]",
    );
  }
  return {
    candidateDir: resolve(candidateDir),
    rewriteDir: resolve(rewriteDir),
    outDir: resolve(outDir),
    selectedBatch,
  };
}

function writeArtifact(outDir: string, name: string, body: string): void {
  writeFileSync(join(outDir, name), body, { mode: 0o600 });
}

function renderSummaryMarkdown(
  reports: readonly BatchRunReport[],
  e1eReport: E1e1341aAuditReport | undefined,
  totalPartitionRows: number,
  fragmentCount: number,
): string {
  const lines = [
    "# M7-1 Track 2 Consolidated CLI Differential Batches",
    "",
    `- Track 2 partition rows: ${totalPartitionRows}`,
    `- Passing evidence fragment rows: ${fragmentCount}`,
    "",
    "| Batch | Total | Passed | Failed |",
    "| --- | ---: | ---: | ---: |",
  ];
  for (const report of reports) {
    lines.push(
      `| ${report.batch} | ${report.total} | ${report.passed} | ${report.failed} |`,
    );
  }
  if (e1eReport) {
    lines.push(
      "",
      `- P2 e1e1341a audit: ${e1eReport.commandsChecked} commands checked, ${e1eReport.summary.exactByteMatch} exact, ${e1eReport.summary.volatileOnlyMatch} volatile-only, ${e1eReport.summary.approvedDifferenceCandidate} approved-difference candidates, ${e1eReport.summary.regression} regressions`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  mkdirSync(args.outDir, { recursive: true, mode: 0o700 });

  const partition = loadTrack2Partition();
  verifyPartitionCompleteness(partition);
  writeArtifact(
    args.outDir,
    "manifest.json",
    `${JSON.stringify(
      {
        total: partition.all.length,
        counts: partition.counts,
        ids: partition.all.map(({ id }) => id),
      },
      null,
      2,
    )}\n`,
  );

  const controller = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.once(sig, () => controller.abort(new Error(sig)));
  }
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(300_000),
  ]);

  const wantedBatches: readonly BatchName[] =
    args.selectedBatch === "all" ? BATCH_NAMES : [args.selectedBatch];
  const reports: BatchRunReport[] = [];
  const allResults: RowCheckResult[] = [];
  let e1e1341aReport: E1e1341aAuditReport | undefined;

  await withCliPairSession(
    {
      candidateDir: args.candidateDir,
      rewriteDir: args.rewriteDir,
      outDir: args.outDir,
      signal,
      onEvent: (event) => console.log(JSON.stringify(event)),
    },
    async (ctx) => {
      for (const batch of wantedBatches) {
        const rows = partition.byBatch[batch];
        let report: BatchRunReport;
        if (batch === "flag-matrix") {
          report = await runFlagMatrixBatch(ctx, rows);
        } else if (batch === "argv-refusals") {
          report = await runArgvRefusalsBatch(ctx, rows);
        } else if (batch === "commands-and-help") {
          const out = await runCommandsAndHelpBatch(ctx, rows);
          report = out.batchReport;
          e1e1341aReport = out.e1e1341aReport;
        } else if (batch === "errors-and-exit") {
          report = await runErrorsAndExitBatch(ctx, rows);
        } else {
          report = await runTaskVersionParityBatch(ctx, rows);
        }
        reports.push(report);
        allResults.push(...report.results);
        writeArtifact(
          args.outDir,
          `batch-${batch}.json`,
          `${JSON.stringify(report, null, 2)}\n`,
        );
        console.log(
          JSON.stringify({
            kind: "batch-complete",
            batch,
            total: report.total,
            passed: report.passed,
            failed: report.failed,
          }),
        );
      }
    },
  );

  if (e1e1341aReport) {
    writeArtifact(
      args.outDir,
      "e1e1341a-help-schema-audit.json",
      `${JSON.stringify(e1e1341aReport, null, 2)}\n`,
    );
    writeArtifact(
      args.outDir,
      "e1e1341a-help-schema-audit.md",
      formatE1e1341aMarkdown(e1e1341aReport),
    );
  }

  const fragment = buildTrack2EvidenceFragment(
    partition.all,
    allResults,
    (row, result) =>
      `M7-1 Track 2 (${result.batch}) differential run of ${row.scenario}: ${result.detail}`,
  );
  writeArtifact(
    args.outDir,
    "track2-evidence.json",
    `${JSON.stringify(fragment, null, 2)}\n`,
  );

  const summary = {
    totalPartitionRows: partition.all.length,
    selectedBatch: args.selectedBatch,
    batches: reports.map(({ batch, total, passed, failed }) => ({
      batch,
      total,
      passed,
      failed,
    })),
    fragmentCount: Object.keys(fragment).length,
    ...(e1e1341aReport ? { e1e1341a: e1e1341aReport.summary } : {}),
  };
  writeArtifact(
    args.outDir,
    "summary.json",
    `${JSON.stringify(summary, null, 2)}\n`,
  );
  writeArtifact(
    args.outDir,
    "summary.md",
    renderSummaryMarkdown(
      reports,
      e1e1341aReport,
      partition.all.length,
      Object.keys(fragment).length,
    ),
  );
  console.log(JSON.stringify({ kind: "track2-complete", ...summary }));

  const totalFailed = reports.reduce((acc, report) => acc + report.failed, 0);
  assert.equal(
    totalFailed,
    0,
    `${totalFailed} Track 2 CLI parity checks failed`,
  );
}

await main();
