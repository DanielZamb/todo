import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Capability,
  type Evidence,
  loadInventory,
} from "../../../ledger/inventory.ts";
import {
  mergeEvidenceMaps,
  parseEvidenceFragment,
} from "../../m7-1/merge-evidence.ts";
import {
  BATCH4_COHORT_COUNTS,
  buildBatch4RowReceipts,
} from "./bucket-rewrite-only-receipts.ts";
import {
  buildTrack3EvidenceFragment,
  formatTrack3EvidenceJson,
  type Track3EvidenceBuildResult,
} from "./evidence.ts";

export const DEFAULT_BATCH4_FRAGMENT_PATH = fileURLToPath(
  new URL("./batch4-117-evidence.json", import.meta.url),
);

const DEFAULT_LEDGER_EVIDENCE_PATH = fileURLToPath(
  new URL("../../../ledger/evidence.json", import.meta.url),
);

export type Batch4CliMode = "dry-run" | "write" | "check";

export type Batch4CliOptions = {
  readonly mode: Batch4CliMode;
  readonly outPath: string;
};

export type Batch4BuildSummary = {
  readonly result: Track3EvidenceBuildResult;
  readonly json: string;
  readonly rowCount: number;
  readonly addedCount: number;
  readonly updatedCount: number;
  readonly unchangedCount: number;
  readonly mergedGreenRewriteCount: number;
};

export type Batch4CliReport = {
  readonly mode: Batch4CliMode;
  readonly outPath: string;
  readonly rowCount: number;
  readonly pendingCandidateCount: number;
  readonly candidateOnlyCount: number;
  readonly addedCount: number;
  readonly updatedCount: number;
  readonly unchangedCount: number;
  readonly mergedGreenRewriteCount: number;
};

/** Parses CLI flags (`--dry-run | --write | --check`, optional `--out <path>`). */
export function parseBatch4CliArgs(argv: readonly string[]): Batch4CliOptions {
  let mode: Batch4CliMode = "dry-run";
  let modeExplicit = false;
  let outPath = DEFAULT_BATCH4_FRAGMENT_PATH;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined || arg === "") continue;
    if (arg === "--dry-run" || arg === "--write" || arg === "--check") {
      const nextMode = arg.slice(2) as Batch4CliMode;
      if (modeExplicit && mode !== nextMode) {
        throw new Error(
          `Conflicting Batch #4 builder flags: --${mode} and ${arg}.`,
        );
      }
      mode = nextMode;
      modeExplicit = true;
    } else if (arg === "--out") {
      const next = argv[i + 1];
      if (!next) {
        throw new Error("--out requires an output file path.");
      }
      i += 1;
      outPath = resolve(next);
    } else {
      throw new Error(`Unknown Batch #4 builder option: ${arg}`);
    }
  }

  if (resolve(outPath) === resolve(DEFAULT_LEDGER_EVIDENCE_PATH)) {
    throw new Error(
      "Refusing to overwrite harness/ledger/evidence.json; merge staged fragments with merge-evidence.ts.",
    );
  }

  return { mode, outPath };
}

/** Builds and validates the 117-row Track 3 Batch #4 evidence fragment in memory. */
export function buildBatch4EvidenceFragment(options?: {
  readonly rows?: readonly Capability[] | undefined;
  readonly baseEvidence?: Readonly<Record<string, Evidence>> | undefined;
}): Batch4BuildSummary {
  const rows = options?.rows ?? loadInventory();
  const electronRows = rows.filter((row) => row.surface === "electron");
  const receipts = buildBatch4RowReceipts(electronRows);
  const result = buildTrack3EvidenceFragment({ electronRows, receipts });

  if (
    result.greenRewriteRows.length !== BATCH4_COHORT_COUNTS.total ||
    result.pendingCandidateRows.length !== 0 ||
    result.candidateOnlyRows.length !== 0
  ) {
    throw new Error(
      `Batch #4 build invariant failed: green=${result.greenRewriteRows.length}, pending=${result.pendingCandidateRows.length}, candidateOnly=${result.candidateOnlyRows.length}.`,
    );
  }

  const json = formatTrack3EvidenceJson(result.entries);
  const baseEvidence =
    options?.baseEvidence ??
    parseEvidenceFragment(
      readFileSync(DEFAULT_LEDGER_EVIDENCE_PATH, "utf8"),
      "harness/ledger/evidence.json",
      { preserveKeyOrder: true },
    );
  const mergeCheck = mergeEvidenceMaps(baseEvidence, [result.entries], rows);

  return {
    result,
    json,
    rowCount: result.greenRewriteRows.length,
    addedCount: mergeCheck.added.length,
    updatedCount: mergeCheck.updated.length,
    unchangedCount: mergeCheck.unchanged.length,
    mergedGreenRewriteCount: mergeCheck.greenRewriteCount,
  };
}

function writeAtomicUtf8(targetPath: string, content: string): void {
  const target = resolve(targetPath);
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  const temp = join(
    dirname(target),
    `.batch4-fragment-${process.pid}-${Date.now()}.tmp`,
  );
  writeFileSync(temp, content, { encoding: "utf8", flag: "wx" });
  try {
    renameSync(temp, target);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

/** Executes the Batch #4 fragment builder in `--dry-run`, `--write`, or `--check` mode. */
export function runBatch4Cli(
  argv: readonly string[],
  options?: {
    readonly rows?: readonly Capability[] | undefined;
    readonly baseEvidence?: Readonly<Record<string, Evidence>> | undefined;
  },
): Batch4CliReport {
  const args = parseBatch4CliArgs(argv);
  const built = buildBatch4EvidenceFragment(options);

  if (args.mode === "write") {
    writeAtomicUtf8(args.outPath, built.json);
  } else if (args.mode === "check") {
    if (!existsSync(args.outPath)) {
      throw new Error(
        `${args.outPath} is missing; run build-batch4-fragment.ts --write.`,
      );
    }
    const onDisk = readFileSync(args.outPath, "utf8");
    if (onDisk !== built.json) {
      throw new Error(
        `${args.outPath} is out of date; run build-batch4-fragment.ts --write.`,
      );
    }
  }

  return {
    mode: args.mode,
    outPath: args.outPath,
    rowCount: built.rowCount,
    pendingCandidateCount: built.result.pendingCandidateRows.length,
    candidateOnlyCount: built.result.candidateOnlyRows.length,
    addedCount: built.addedCount,
    updatedCount: built.updatedCount,
    unchangedCount: built.unchangedCount,
    mergedGreenRewriteCount: built.mergedGreenRewriteCount,
  };
}

if (import.meta.main) {
  const report = runBatch4Cli(process.argv.slice(2));
  console.log(JSON.stringify(report, null, 2));
}
