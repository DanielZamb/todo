import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

type Mode = "all" | "clean" | "mutants";

interface CleanRunReceipt {
  readonly config: string;
  readonly exitCode: number;
  readonly passed: boolean;
  readonly statesGenerated: number;
  readonly distinctStates: number;
  readonly diameter: number;
  readonly violatedInvariants: readonly string[];
  readonly durationMs: number;
  readonly error?: string;
}

interface MutantReceipt {
  readonly config: string;
  readonly exitCode: number;
  readonly caught: boolean;
  readonly expectedInvariants: readonly string[];
  readonly violatedInvariants: readonly string[];
  readonly statesGenerated: number;
  readonly distinctStates: number;
  readonly durationMs: number;
  readonly error?: string;
}

interface AnchorCheckReceipt {
  readonly file: string;
  readonly symbol: string;
  readonly found: boolean;
  readonly matchedLine: number | null;
}

const MODEL_NAME = "dependency-dag";
const TLA_FILE = "DependencyDag.tla";
const JAVA_BIN = "/usr/bin/java";
const CLEAN_CONFIGS = [
  "clean-concurrent-add.cfg",
  "clean-transitive-cycle.cfg",
  "clean-self-and-profiles.cfg",
  "clean-unchanged-idempotent.cfg",
  "clean-boundary13.cfg",
  "clean-boundary14.cfg",
  "clean-reopen.cfg",
  "clean-delete-with-deps.cfg",
  "clean-delete-fingerprint.cfg",
  "clean-complete-and-move.cfg",
] as const;

const MUTANT_SPECS: ReadonlyArray<{
  readonly config: string;
  readonly expectedInvariants: readonly string[];
}> = [
  {
    config: "mutant-no-cycle-check.cfg",
    expectedInvariants: ["Acyclic"],
  },
  {
    config: "mutant-no-lock.cfg",
    expectedInvariants: ["Acyclic"],
  },
  {
    config: "mutant-reopen-unchecked.cfg",
    expectedInvariants: ["DoneBlockerSafety"],
  },
  {
    config: "mutant-split-delete.cfg",
    expectedInvariants: ["NoDanglingEdges", "DeleteAtomicity"],
  },
  {
    config: "mutant-cross-profile.cfg",
    expectedInvariants: ["SameProfileEdges"],
  },
  {
    config: "mutant-limit-off-by-one.cfg",
    expectedInvariants: ["DegreeBound"],
  },
  {
    config: "mutant-bad-witness.cfg",
    expectedInvariants: ["CycleWitnessSound"],
  },
];

function parseArgs(argv: readonly string[]) {
  let tlaJar: string | undefined;
  let mode: Mode = "all";
  let evidenceDir: string | undefined;
  let workers = 2;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--tla-jar") {
      tlaJar = argv[++i];
      if (!tlaJar) throw new Error("--tla-jar requires a path argument");
    } else if (arg === "--mode") {
      const value = argv[++i];
      if (value !== "all" && value !== "clean" && value !== "mutants") {
        throw new Error(
          `Invalid --mode '${value ?? ""}': expected all, clean, or mutants`,
        );
      }
      mode = value;
    } else if (arg === "--evidence-dir") {
      evidenceDir = argv[++i];
      if (!evidenceDir) {
        throw new Error("--evidence-dir requires a directory path");
      }
    } else if (arg === "--workers") {
      const raw = argv[++i];
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`Invalid --workers value '${raw ?? ""}'`);
      }
      workers = parsed;
    } else if (arg === "--json") {
      json = true;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  const jarPath = tlaJar ?? process.env.TLA2TOOLS_JAR;
  if (!jarPath) {
    throw new Error(
      "Missing TLA+ tools jar: pass --tla-jar <jar> or set TLA2TOOLS_JAR",
    );
  }
  const resolvedJar = resolve(jarPath);
  if (!existsSync(resolvedJar)) {
    throw new Error(`TLA+ tools jar does not exist: ${resolvedJar}`);
  }
  return { jarPath: resolvedJar, mode, evidenceDir, workers, json };
}

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function parseTlcOutput(stdout: string, stderr: string) {
  const combined = `${stdout}\n${stderr}`;
  const violatedInvariants: string[] = [];
  for (const match of combined.matchAll(
    /Error:\s*Invariant\s+([A-Za-z0-9_]+)\s+is violated\./g,
  )) {
    const name = match[1];
    if (name && !violatedInvariants.includes(name)) {
      violatedInvariants.push(name);
    }
  }

  let statesGenerated = 0;
  let distinctStates = 0;
  const statesMatch = combined.match(
    /(\d[\d,]*)\s+states generated,\s+(\d[\d,]*)\s+distinct states found/,
  );
  if (statesMatch?.[1] && statesMatch[2]) {
    statesGenerated = Number(statesMatch[1].replaceAll(",", ""));
    distinctStates = Number(statesMatch[2].replaceAll(",", ""));
  }

  let diameter = 0;
  const depthMatch = combined.match(
    /The depth of the complete state graph search is\s+(\d+)/,
  );
  if (depthMatch?.[1]) {
    diameter = Number(depthMatch[1]);
  }

  const hasFatalError =
    /Semantic errors:|Lexical error|Syntax error|ParseException|Could not find|Error:\s+Parsing|Error:\s+TLC threw|Error:\s+Deadlock reached|Error:\s+The configuration file/i.test(
      combined,
    );

  return {
    violatedInvariants,
    statesGenerated,
    distinctStates,
    diameter,
    hasFatalError,
    combined,
  };
}

function runTlc(
  modelDir: string,
  jarPath: string,
  configName: string,
  workers: number,
) {
  const cfgPath = join(modelDir, "configs", configName);
  const tlaPath = join(modelDir, TLA_FILE);
  if (!existsSync(cfgPath)) {
    throw new Error(`Missing TLC config: ${cfgPath}`);
  }
  const sysTmp = resolve(tmpdir());
  const metaDir = mkdtempSync(join(sysTmp, "todo-tlc-"));
  const started = performance.now();
  try {
    const proc = spawnSync(
      JAVA_BIN,
      [
        "-XX:+UseParallelGC",
        "-cp",
        jarPath,
        "tlc2.TLC",
        "-workers",
        String(workers),
        "-cleanup",
        "-metadir",
        metaDir,
        "-config",
        cfgPath,
        tlaPath,
      ],
      { cwd: modelDir, encoding: "utf8" },
    );
    const durationMs = Math.round(performance.now() - started);
    const stdout = proc.stdout ?? "";
    const stderr = proc.stderr ?? "";
    const exitCode = proc.status ?? 1;
    const parsed = parseTlcOutput(stdout, stderr);
    return { exitCode, durationMs, ...parsed };
  } finally {
    const resolvedMeta = resolve(metaDir);
    if (
      resolvedMeta.startsWith(sysTmp) &&
      basename(resolvedMeta).startsWith("todo-tlc-")
    ) {
      rmSync(resolvedMeta, { recursive: true, force: true });
    }
  }
}

function parseCodeAnchors(mappingPath: string): Array<{
  readonly file: string;
  readonly symbol: string;
}> {
  const text = readFileSync(mappingPath, "utf8");
  const lines = text.split("\n");
  const anchors: Array<{ file: string; symbol: string }> = [];
  let inSection = false;
  for (const line of lines) {
    if (/^##\s+Code Anchors\s*$/.test(line)) {
      inSection = true;
      continue;
    }
    if (inSection && /^##\s+/.test(line)) {
      break;
    }
    if (!inSection || !line.startsWith("|")) continue;
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells.length < 2) continue;
    const fileCell = cells[0] ?? "";
    const symbolCell = cells[1] ?? "";
    const fileMatch = fileCell.match(/^`([^`]+)`$/);
    const symbolMatch = symbolCell.match(/^`([^`]+)`$/);
    if (fileMatch?.[1] && symbolMatch?.[1]) {
      anchors.push({ file: fileMatch[1], symbol: symbolMatch[1] });
    }
  }
  return anchors;
}

function checkCodeAnchors(
  repoRoot: string,
  mappingPath: string,
): AnchorCheckReceipt[] {
  const anchors = parseCodeAnchors(mappingPath);
  if (anchors.length === 0) {
    throw new Error(`No code anchors found in ${mappingPath}`);
  }
  return anchors.map(({ file, symbol }) => {
    const absPath = join(repoRoot, file);
    if (!existsSync(absPath)) {
      return { file, symbol, found: false, matchedLine: null };
    }
    const content = readFileSync(absPath, "utf8");
    const lines = content.split("\n");
    const lineIdx = lines.findIndex((line) => line.includes(symbol));
    return {
      file,
      symbol,
      found: lineIdx !== -1,
      matchedLine: lineIdx === -1 ? null : lineIdx + 1,
    };
  });
}

function main() {
  const started = performance.now();
  const modelDir = resolve(import.meta.dirname);
  const repoRoot = resolve(dirname(dirname(modelDir)));
  const opts = parseArgs(process.argv.slice(2));
  const evidenceDir = resolve(
    opts.evidenceDir ?? join(repoRoot, ".scratch", "formal", MODEL_NAME),
  );
  mkdirSync(evidenceDir, { recursive: true });

  const tlaJarSha256 = sha256File(opts.jarPath);
  const cleanRuns: CleanRunReceipt[] = [];
  const mutants: MutantReceipt[] = [];
  let anchorChecks: AnchorCheckReceipt[] = [];

  if (opts.mode === "all") {
    anchorChecks = checkCodeAnchors(repoRoot, join(modelDir, "MAPPING.md"));
  }

  if (opts.mode === "all" || opts.mode === "clean") {
    for (const config of CLEAN_CONFIGS) {
      const run = runTlc(modelDir, opts.jarPath, config, opts.workers);
      const passed =
        run.exitCode === 0 &&
        !run.hasFatalError &&
        run.violatedInvariants.length === 0 &&
        run.distinctStates > 0;
      cleanRuns.push({
        config,
        exitCode: run.exitCode,
        passed,
        statesGenerated: run.statesGenerated,
        distinctStates: run.distinctStates,
        diameter: run.diameter,
        violatedInvariants: run.violatedInvariants,
        durationMs: run.durationMs,
        ...(passed
          ? {}
          : {
              error:
                run.combined.trim().split("\n").slice(-8).join(" | ") ||
                "TLC clean check failed",
            }),
      });
    }
  }

  if (opts.mode === "all" || opts.mode === "mutants") {
    for (const spec of MUTANT_SPECS) {
      const run = runTlc(modelDir, opts.jarPath, spec.config, opts.workers);
      const matchesExpected = run.violatedInvariants.some((inv) =>
        spec.expectedInvariants.includes(inv),
      );
      const caught =
        run.exitCode !== 0 &&
        !run.hasFatalError &&
        run.violatedInvariants.length > 0 &&
        matchesExpected;
      mutants.push({
        config: spec.config,
        exitCode: run.exitCode,
        caught,
        expectedInvariants: spec.expectedInvariants,
        violatedInvariants: run.violatedInvariants,
        statesGenerated: run.statesGenerated,
        distinctStates: run.distinctStates,
        durationMs: run.durationMs,
        ...(caught
          ? {}
          : {
              error:
                run.exitCode === 0
                  ? "Mutant unexpectedly passed TLC with exit code 0"
                  : run.combined.trim().split("\n").slice(-8).join(" | "),
            }),
      });
    }
  }

  const totalStates =
    cleanRuns.reduce((sum, r) => sum + r.statesGenerated, 0) +
    mutants.reduce((sum, r) => sum + r.statesGenerated, 0);
  const totalDistinctStates =
    cleanRuns.reduce((sum, r) => sum + r.distinctStates, 0) +
    mutants.reduce((sum, r) => sum + r.distinctStates, 0);
  const anchorsPassed =
    anchorChecks.length === 0 || anchorChecks.every((a) => a.found);
  const cleanPassed = cleanRuns.every((r) => r.passed);
  const mutantsPassed = mutants.every((m) => m.caught);
  const passed = anchorsPassed && cleanPassed && mutantsPassed;
  const durationMs = Math.round(performance.now() - started);

  const receipt = {
    passed,
    model: MODEL_NAME,
    mode: opts.mode,
    tlaJarSha256,
    cleanRuns,
    mutants,
    anchorChecks,
    totalStates,
    totalDistinctStates,
    durationMs,
  };

  writeFileSync(
    join(evidenceDir, "latest.json"),
    `${JSON.stringify(receipt, null, 2)}\n`,
    "utf8",
  );

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
  } else {
    process.stdout.write(
      `formal/${MODEL_NAME} [${opts.mode}]: passed=${passed} clean=${cleanRuns.filter((r) => r.passed).length}/${cleanRuns.length} mutants=${mutants.filter((m) => m.caught).length}/${mutants.length} anchors=${anchorChecks.filter((a) => a.found).length}/${anchorChecks.length} states=${totalStates} distinct=${totalDistinctStates} durationMs=${durationMs}\n`,
    );
  }

  if (!passed) process.exit(1);
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`formal/${MODEL_NAME}/run.ts error: ${message}\n`);
  process.exit(1);
}
