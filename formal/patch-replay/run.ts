import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

type RunMode = "all" | "clean" | "mutants";

type CliOptions = {
  readonly tlaJar: string;
  readonly mode: RunMode;
  readonly evidenceDir: string;
  readonly workers: number;
  readonly json: boolean;
};

type TlcRunResult = {
  readonly config: string;
  readonly kind: "clean" | "mutant";
  readonly faultMode: string;
  readonly passed: boolean;
  readonly exitCode: number;
  readonly statesGenerated: number;
  readonly distinctStates: number;
  readonly statesLeft: number;
  readonly violatedInvariant: string | null;
  readonly expectedInvariants?: readonly string[];
  readonly deadlock: boolean;
  readonly errorMessage: string | null;
  readonly durationMs: number;
};

type AnchorCheck = {
  readonly file: string;
  readonly lines: string;
  readonly symbol: string;
  readonly passed: boolean;
  readonly detail: string;
};

type EvidenceReceipt = {
  readonly passed: boolean;
  readonly model: "patch-replay";
  readonly mode: RunMode;
  readonly tlaJarSha256: string;
  readonly cleanRuns: readonly TlcRunResult[];
  readonly mutants: readonly TlcRunResult[];
  readonly anchorChecks: readonly AnchorCheck[];
  readonly totalStates: number;
  readonly totalDistinctStates: number;
  readonly durationMs: number;
};

const MODEL_DIR = resolve(import.meta.dirname);
const REPO_ROOT = resolve(MODEL_DIR, "..", "..");
const TLA_SPEC = join(MODEL_DIR, "PatchReplay.tla");
const MAPPING_PATH = join(MODEL_DIR, "MAPPING.md");
const JAVA_BIN = "/usr/bin/java";
const DEFAULT_EVIDENCE_DIR = join(
  REPO_ROOT,
  ".scratch",
  "formal",
  "patch-replay",
);
const META_PREFIX = "todo-tlc-patch-replay-";

const MUTANT_EXPECTATIONS: Readonly<Record<string, readonly string[]>> = {
  "mutant-skip-barrier.cfg": [
    "GenerationBarrierForcesReset",
    "ReplayEqualsFullRead",
  ],
  "mutant-skip-gap.cfg": ["ReplayEqualsFullRead"],
  "mutant-stale-derived.cfg": ["ReplayEqualsFullRead"],
  "mutant-apply-rejected.cfg": ["ReplayEqualsFullRead"],
  "mutant-split-move.cfg": ["MoveCutConsistency", "ReplayEqualsFullRead"],
};

function usage(): never {
  console.error(
    "Usage: TLA2TOOLS_JAR=<jar> bun --no-install formal/patch-replay/run.ts [--tla-jar <jar>] [--mode all|clean|mutants] [--evidence-dir <dir>] [--workers 2] [--json]",
  );
  process.exit(2);
}

function parseArgs(argv: readonly string[]): CliOptions {
  let tlaJar = process.env.TLA2TOOLS_JAR ?? "";
  let mode: RunMode = "all";
  let evidenceDir = DEFAULT_EVIDENCE_DIR;
  let workers = 2;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--tla-jar") {
      const next = argv[++i];
      if (!next) usage();
      tlaJar = next;
    } else if (arg === "--mode") {
      const next = argv[++i];
      if (next !== "all" && next !== "clean" && next !== "mutants") usage();
      mode = next;
    } else if (arg === "--evidence-dir") {
      const next = argv[++i];
      if (!next) usage();
      evidenceDir = resolve(REPO_ROOT, next);
    } else if (arg === "--workers") {
      const next = argv[++i];
      const parsed = next ? Number(next) : Number.NaN;
      if (!Number.isInteger(parsed) || parsed < 1) usage();
      workers = parsed;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "-h" || arg === "--help") {
      usage();
    } else {
      console.error(`Unknown argument: ${arg}`);
      usage();
    }
  }

  if (!tlaJar) {
    console.error(
      "Missing TLA+ tools jar: pass --tla-jar <jar> or set TLA2TOOLS_JAR.",
    );
    process.exit(2);
  }
  if (!existsSync(tlaJar)) {
    console.error(`TLA+ tools jar not found at provided path.`);
    process.exit(2);
  }
  if (!existsSync(JAVA_BIN)) {
    console.error(`Java runtime not found at ${JAVA_BIN}.`);
    process.exit(2);
  }

  return { tlaJar, mode, evidenceDir, workers, json };
}

function sha256File(filePath: string): string {
  const digest = createHash("sha256");
  digest.update(readFileSync(filePath));
  return digest.digest("hex");
}

function faultModeOfConfig(cfgPath: string): string {
  const text = readFileSync(cfgPath, "utf8");
  const match = text.match(/FAULT_MODE\s*=\s*"([^"]+)"/);
  return match?.[1] ?? "unknown";
}

function createMetaDir(): string {
  const base = resolve(tmpdir());
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, META_PREFIX));
}

function removeMetaDir(metaDir: string): void {
  if (!existsSync(metaDir)) return;
  const resolvedBase = realpathSync(tmpdir());
  const resolvedTarget = realpathSync(metaDir);
  const name = basename(resolvedTarget);
  if (
    dirname(resolvedTarget) !== resolvedBase ||
    !name.startsWith(META_PREFIX)
  ) {
    throw new Error(`Refusing to delete unexpected metadir: ${name}`);
  }
  rmSync(resolvedTarget, { recursive: true, force: false });
}

function parseTlcOutput(
  stdout: string,
  stderr: string,
): {
  readonly statesGenerated: number;
  readonly distinctStates: number;
  readonly statesLeft: number;
  readonly violatedInvariant: string | null;
  readonly deadlock: boolean;
  readonly errorMessage: string | null;
} {
  const combined = `${stdout}\n${stderr}`;
  let statesGenerated = 0;
  let distinctStates = 0;
  let statesLeft = 0;

  const countsRegex =
    /(\d+)\s+states generated,\s+(\d+)\s+distinct states found,\s+(\d+)\s+states left on queue\./g;
  for (const m of combined.matchAll(countsRegex)) {
    statesGenerated = Number(m[1] ?? 0);
    distinctStates = Number(m[2] ?? 0);
    statesLeft = Number(m[3] ?? 0);
  }

  const invMatch = combined.match(
    /Error:\s+Invariant\s+([A-Za-z0-9_]+)\s+is violated\./,
  );
  const violatedInvariant = invMatch?.[1] ?? null;
  const deadlock = /Error:\s+Deadlock reached\./.test(combined);
  const errLine = combined
    .split("\n")
    .find((line) => line.startsWith("Error:"));

  return {
    statesGenerated,
    distinctStates,
    statesLeft,
    violatedInvariant,
    deadlock,
    errorMessage: errLine ?? null,
  };
}

function runTlcConfig(
  cfgName: string,
  kind: "clean" | "mutant",
  options: CliOptions,
): TlcRunResult {
  const cfgPath = join(MODEL_DIR, cfgName);
  const faultMode = faultModeOfConfig(cfgPath);
  const metaDir = createMetaDir();
  const started = Date.now();
  try {
    const proc = Bun.spawnSync(
      [
        JAVA_BIN,
        "-XX:+UseParallelGC",
        "-Dtlc2.tool.fp.FPSet.impl=tlc2.tool.fp.MemFPSet1",
        "-cp",
        options.tlaJar,
        "tlc2.TLC",
        "-workers",
        String(options.workers),
        "-cleanup",
        "-metadir",
        metaDir,
        "-config",
        cfgPath,
        TLA_SPEC,
      ],
      { cwd: MODEL_DIR, stdout: "pipe", stderr: "pipe" },
    );
    const durationMs = Date.now() - started;
    const stdout = proc.stdout.toString();
    const stderr = proc.stderr.toString();
    const parsed = parseTlcOutput(stdout, stderr);
    const expectedInvariants =
      kind === "mutant" ? (MUTANT_EXPECTATIONS[cfgName] ?? []) : undefined;

    const passed =
      kind === "clean"
        ? proc.exitCode === 0 &&
          parsed.statesLeft === 0 &&
          parsed.violatedInvariant === null &&
          !parsed.deadlock &&
          parsed.distinctStates > 0
        : proc.exitCode !== 0 &&
          parsed.violatedInvariant !== null &&
          (expectedInvariants?.includes(parsed.violatedInvariant) ?? false);

    return {
      config: `formal/patch-replay/${cfgName}`,
      kind,
      faultMode,
      passed,
      exitCode: proc.exitCode,
      statesGenerated: parsed.statesGenerated,
      distinctStates: parsed.distinctStates,
      statesLeft: parsed.statesLeft,
      violatedInvariant: parsed.violatedInvariant,
      ...(expectedInvariants ? { expectedInvariants } : {}),
      deadlock: parsed.deadlock,
      errorMessage: parsed.errorMessage,
      durationMs,
    };
  } finally {
    removeMetaDir(metaDir);
  }
}

function checkCodeAnchors(): readonly AnchorCheck[] {
  const mapping = readFileSync(MAPPING_PATH, "utf8");
  const lines = mapping.split("\n");
  const checks: AnchorCheck[] = [];
  let inAnchors = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === "## Code Anchors") {
      inAnchors = true;
      continue;
    }
    if (inAnchors && line.startsWith("## ")) break;
    if (!inAnchors || !line.startsWith("|")) continue;
    if (line.startsWith("| File |") || line.startsWith("| ---")) continue;

    const cells = line
      .split("|")
      .slice(1, -1)
      .map((c) => c.trim().replace(/^`|`$/g, ""));
    if (cells.length < 4) continue;
    const [file, lineRange, symbol] = cells;
    if (!file || !lineRange || !symbol) continue;

    const absPath = resolve(REPO_ROOT, file);
    if (!existsSync(absPath)) {
      checks.push({
        file,
        lines: lineRange,
        symbol,
        passed: false,
        detail: "file missing",
      });
      continue;
    }
    const rangeMatch = lineRange.match(/^(\d+)(?:-(\d+))?$/);
    if (!rangeMatch) {
      checks.push({
        file,
        lines: lineRange,
        symbol,
        passed: false,
        detail: "invalid line range",
      });
      continue;
    }
    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2] ?? rangeMatch[1]);
    const fileLines = readFileSync(absPath, "utf8").split("\n");
    if (start < 1 || end > fileLines.length || start > end) {
      checks.push({
        file,
        lines: lineRange,
        symbol,
        passed: false,
        detail: `line range ${start}-${end} out of bounds (1..${fileLines.length})`,
      });
      continue;
    }
    const slice = fileLines.slice(start - 1, end).join("\n");
    const found = slice.includes(symbol);
    checks.push({
      file,
      lines: lineRange,
      symbol,
      passed: found,
      detail: found
        ? "anchor verified"
        : `symbol ${symbol} not found in lines ${start}-${end}`,
    });
  }

  return checks;
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  const started = Date.now();
  const tlaJarSha256 = sha256File(options.tlaJar);

  const cfgFiles = readdirSync(MODEL_DIR)
    .filter((name) => name.endsWith(".cfg"))
    .sort();
  const cleanCfgs = cfgFiles.filter((name) => name.startsWith("clean"));
  const mutantCfgs = cfgFiles.filter((name) => name.startsWith("mutant"));

  const anchorChecks = options.mode === "all" ? checkCodeAnchors() : [];
  const cleanRuns =
    options.mode === "mutants"
      ? []
      : cleanCfgs.map((cfg) => runTlcConfig(cfg, "clean", options));
  const mutants =
    options.mode === "clean"
      ? []
      : mutantCfgs.map((cfg) => runTlcConfig(cfg, "mutant", options));

  const allAnchorsOk =
    options.mode !== "all" ||
    (anchorChecks.length > 0 && anchorChecks.every((a) => a.passed));
  const allCleanOk =
    options.mode === "mutants" ||
    (cleanRuns.length > 0 && cleanRuns.every((r) => r.passed));
  const allMutantsOk =
    options.mode === "clean" ||
    (mutants.length > 0 && mutants.every((r) => r.passed));
  const passed = allAnchorsOk && allCleanOk && allMutantsOk;

  const allRuns = [...cleanRuns, ...mutants];
  const totalStates = allRuns.reduce((sum, r) => sum + r.statesGenerated, 0);
  const totalDistinctStates = allRuns.reduce(
    (sum, r) => sum + r.distinctStates,
    0,
  );
  const durationMs = Date.now() - started;

  const receipt: EvidenceReceipt = {
    passed,
    model: "patch-replay",
    mode: options.mode,
    tlaJarSha256,
    cleanRuns,
    mutants,
    anchorChecks,
    totalStates,
    totalDistinctStates,
    durationMs,
  };

  mkdirSync(options.evidenceDir, { recursive: true });
  const receiptPath = join(options.evidenceDir, "latest.json");
  writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");

  if (options.json) {
    process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
  } else {
    console.log(
      `patch-replay (${options.mode}): passed=${passed} clean=${cleanRuns.filter((r) => r.passed).length}/${cleanRuns.length} mutants=${mutants.filter((r) => r.passed).length}/${mutants.length} anchors=${anchorChecks.filter((a) => a.passed).length}/${anchorChecks.length} states=${totalStates} distinct=${totalDistinctStates} durationMs=${durationMs}`,
    );
    for (const r of allRuns) {
      console.log(
        `  [${r.passed ? "PASS" : "FAIL"}] ${r.config} (${r.kind}) rc=${r.exitCode} states=${r.statesGenerated} distinct=${r.distinctStates} left=${r.statesLeft} violated=${r.violatedInvariant ?? "none"} deadlock=${r.deadlock} ${r.durationMs}ms`,
      );
    }
    for (const a of anchorChecks) {
      if (!a.passed) {
        console.log(
          `  [FAIL] anchor ${a.file}:${a.lines} ${a.symbol} (${a.detail})`,
        );
      }
    }
  }

  process.exit(passed ? 0 : 1);
}

main();
