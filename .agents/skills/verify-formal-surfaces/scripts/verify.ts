#!/usr/bin/env bun

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

type ModelChoice = "all" | "client-sync" | "search-order";
type SingleModel = "client-sync" | "search-order";

interface ModelRunSummary {
  readonly model: SingleModel;
  readonly checkScript: string;
  readonly evidenceDir: string;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly durationMs: number;
  readonly status: string;
  readonly outputFiles: readonly string[];
}

function usage(): string {
  return [
    "Usage: verify.ts [--tla-jar <path>] [--evidence-dir <dir>] [--model all|client-sync|search-order] [--help]",
    "",
    "Runs offline TLC formal verification for SURFACES (client-sync and search-order).",
    "Completely offline and lease-free (zero TCP ports or app servers).",
    "",
    "Options:",
    "  --tla-jar <path>                         Path to tla2tools-1.7.4.jar (or set TLA2TOOLS_JAR)",
    "  --evidence-dir <dir>                     Durable evidence directory outside temp",
    "  --model all|client-sync|search-order     Select which formal model(s) to check (default: all)",
    "  --help                                   Show this help and exit 0",
  ].join("\n");
}

function parseArgs(argv: readonly string[]) {
  let tlaJar: string | undefined;
  let evidenceDir: string | undefined;
  let model: ModelChoice = "all";
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (
      arg === "--tla-jar" ||
      arg === "--evidence-dir" ||
      arg === "--model"
    ) {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error(`${arg} requires a value`);
      }
      if (arg === "--tla-jar") tlaJar = next;
      else if (arg === "--evidence-dir") evidenceDir = next;
      else {
        if (
          next !== "all" &&
          next !== "client-sync" &&
          next !== "search-order"
        ) {
          throw new Error(
            `Invalid --model ${next}; expected all|client-sync|search-order`,
          );
        }
        model = next;
      }
      i += 1;
    } else if (arg?.startsWith("--tla-jar=")) {
      tlaJar = arg.slice("--tla-jar=".length);
    } else if (arg?.startsWith("--evidence-dir=")) {
      evidenceDir = arg.slice("--evidence-dir=".length);
    } else if (arg?.startsWith("--model=")) {
      const v = arg.slice("--model=".length);
      if (v !== "all" && v !== "client-sync" && v !== "search-order") {
        throw new Error(`Invalid --model=${v}`);
      }
      model = v;
    } else {
      throw new Error(`Unknown argument: ${String(arg)}`);
    }
  }
  return { tlaJar, evidenceDir, model, help };
}

function utcStamp(): string {
  return new Date()
    .toISOString()
    .replace(/[-:]/gu, "")
    .replace(/\.\d+Z$/u, "Z");
}

function resolveRepoRoot(): string {
  return realpathSync(
    execFileSync("/usr/bin/git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      timeout: 5_000,
    }).trim(),
  );
}

function parseJsonStatus(stdout: string, label: string): string {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error(
      `${label} produced empty stdout (expected JSON with status)`,
    );
  }
  const candidates = [trimmed, ...trimmed.split("\n").reverse()];
  for (const candidate of candidates) {
    if (!candidate.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(candidate) as { status?: unknown };
      if (typeof parsed.status === "string") {
        return parsed.status;
      }
    } catch {
      // try next line
    }
  }
  throw new Error(`${label} stdout did not contain a JSON status field`);
}

function collectFilesRecursive(dir: string, prefix = ""): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    const info = lstatSync(full);
    if (info.isDirectory()) {
      files.push(...collectFilesRecursive(full, rel));
    } else if (info.isFile()) {
      files.push(rel);
    }
  }
  return files;
}

function removeOwnedTempDir(tempDir: string, canonicalParent: string): void {
  const prefix = "todo-verify-formal-surfaces-";
  if (!existsSync(tempDir)) return;
  const info = lstatSync(tempDir);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new Error(`Refusing cleanup of non-directory/symlink: ${tempDir}`);
  }
  const real = realpathSync(tempDir);
  if (dirname(real) !== canonicalParent || !basename(real).startsWith(prefix)) {
    throw new Error(
      `Refusing cleanup outside ${canonicalParent}/${prefix}*: ${real}`,
    );
  }
  rmSync(real, { recursive: true });
}

async function runModelCheck(input: {
  readonly model: SingleModel;
  readonly repoRoot: string;
  readonly checkRelPath: string;
  readonly tlaJar: string;
  readonly evidenceDir: string;
  readonly tempDir: string;
  readonly activeGroup: { pgid?: number };
}): Promise<ModelRunSummary> {
  const checkPath = join(input.repoRoot, input.checkRelPath);
  const modelEvidenceDir = join(input.evidenceDir, input.model);
  mkdirSync(modelEvidenceDir, { recursive: true, mode: 0o700 });

  const started = performance.now();
  const child = spawn(
    process.execPath,
    [
      "--no-install",
      checkPath,
      "--tla-jar",
      input.tlaJar,
      "--evidence-dir",
      modelEvidenceDir,
    ],
    {
      cwd: input.repoRoot,
      detached: true,
      env: { ...process.env, TMPDIR: input.tempDir },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  input.activeGroup.pgid = child.pid;

  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });

  const exited = await new Promise<{
    exitCode: number | null;
    signal: string | null;
  }>((resolveExit, rejectExit) => {
    child.once("error", rejectExit);
    child.once("close", (exitCode, signal) =>
      resolveExit({ exitCode, signal }),
    );
  });
  input.activeGroup.pgid = undefined;
  const durationMs = Math.round(performance.now() - started);

  writeFileSync(join(input.evidenceDir, `${input.model}.stdout.log`), stdout, {
    mode: 0o600,
  });
  writeFileSync(join(input.evidenceDir, `${input.model}.stderr.log`), stderr, {
    mode: 0o600,
  });

  if (exited.exitCode !== 0) {
    throw new Error(
      `Formal check ${input.model} failed (exit ${String(exited.exitCode)}, signal ${String(exited.signal)}): ${stderr || stdout}`,
    );
  }
  const status = parseJsonStatus(stdout, input.model);
  if (status !== "pass") {
    throw new Error(
      `Formal check ${input.model} reported status=${JSON.stringify(status)}, expected "pass"`,
    );
  }
  const outputFiles = collectFilesRecursive(modelEvidenceDir);
  if (outputFiles.length === 0) {
    throw new Error(
      `Formal check ${input.model} produced no evidence files in ${modelEvidenceDir}`,
    );
  }
  return {
    model: input.model,
    checkScript: input.checkRelPath,
    evidenceDir: modelEvidenceDir,
    exitCode: exited.exitCode,
    signal: exited.signal,
    durationMs,
    status,
    outputFiles,
  };
}

async function main(): Promise<number> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }

  const repoRoot = resolveRepoRoot();
  const rawJar = opts.tlaJar ?? process.env.TLA2TOOLS_JAR;
  if (!rawJar) {
    throw new Error(
      "Missing --tla-jar <path> or TLA2TOOLS_JAR environment variable",
    );
  }
  const tlaJar = resolve(repoRoot, rawJar);

  const darwinTemp = realpathSync(
    execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
      encoding: "utf8",
      timeout: 5_000,
    }).trim(),
  );
  const evidenceDir = resolve(
    repoRoot,
    opts.evidenceDir ??
      join(
        repoRoot,
        ".scratch/evidence",
        `verify-formal-surfaces-${utcStamp()}`,
      ),
  );
  if (evidenceDir === darwinTemp || evidenceDir.startsWith(`${darwinTemp}/`)) {
    throw new Error(
      `--evidence-dir must live outside scratch temp (${darwinTemp}), got ${evidenceDir}`,
    );
  }
  mkdirSync(evidenceDir, { recursive: true, mode: 0o700 });

  // Run doctor first and record doctor.json
  const doctorScript = join(import.meta.dirname, "doctor.ts");
  const doctorRun = spawnSync(
    process.execPath,
    ["--no-install", doctorScript, "--tla-jar", tlaJar, "--json"],
    { cwd: repoRoot, encoding: "utf8", timeout: 15_000 },
  );
  writeFileSync(
    join(evidenceDir, "doctor.json"),
    doctorRun.stdout || `${JSON.stringify({ exitCode: doctorRun.status })}\n`,
    { mode: 0o600 },
  );
  if (doctorRun.status !== 0) {
    throw new Error(
      `verify-formal-surfaces doctor failed (exit ${String(doctorRun.status)}): ${doctorRun.stderr || doctorRun.stdout}`,
    );
  }

  const tempDir = mkdtempSync(join(darwinTemp, "todo-verify-formal-surfaces-"));
  const activeGroup: { pgid?: number } = {};
  const terminateOwnedGroup = () => {
    const pgid = activeGroup.pgid;
    if (pgid === undefined || pgid < 2) return;
    try {
      process.kill(-pgid, "SIGTERM");
    } catch {}
    try {
      process.kill(-pgid, "SIGKILL");
    } catch {}
  };
  const onAbortSignal = (sig: NodeJS.Signals) => {
    terminateOwnedGroup();
    removeOwnedTempDir(tempDir, darwinTemp);
    process.stderr.write(`verify-formal-surfaces interrupted by ${sig}\n`);
    process.exit(sig === "SIGINT" ? 130 : 143);
  };
  process.once("SIGINT", () => onAbortSignal("SIGINT"));
  process.once("SIGTERM", () => onAbortSignal("SIGTERM"));

  const modelsToRun: readonly { model: SingleModel; checkRelPath: string }[] =
    opts.model === "all"
      ? [
          { model: "client-sync", checkRelPath: "formal/client-sync/check.ts" },
          {
            model: "search-order",
            checkRelPath: "formal/search-order/check.ts",
          },
        ]
      : [
          {
            model: opts.model,
            checkRelPath: `formal/${opts.model}/check.ts`,
          },
        ];

  const results: ModelRunSummary[] = [];
  try {
    for (const item of modelsToRun) {
      results.push(
        await runModelCheck({
          model: item.model,
          repoRoot,
          checkRelPath: item.checkRelPath,
          tlaJar,
          evidenceDir,
          tempDir,
          activeGroup,
        }),
      );
    }
  } finally {
    terminateOwnedGroup();
    removeOwnedTempDir(tempDir, darwinTemp);
  }

  assert.equal(
    existsSync(tempDir),
    false,
    `Temp scratch directory survived cleanup: ${tempDir}`,
  );
  assert.equal(existsSync(join(evidenceDir, "doctor.json")), true);
  for (const res of results) {
    assert.ok(statSync(join(evidenceDir, `${res.model}.stdout.log`)).size >= 0);
    assert.ok(res.outputFiles.length > 0);
  }

  const summary = {
    skill: "verify-formal-surfaces",
    status: "pass",
    evidenceDir,
    tempCleaned: !existsSync(tempDir),
    models: results,
  };
  writeFileSync(
    join(evidenceDir, "summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
    { mode: 0o600 },
  );

  process.stdout.write(`PASS; evidence survived cleanup (${evidenceDir})\n`);
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    const message =
      error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`verify-formal-surfaces failed: ${message}\n`);
    process.exitCode = 1;
  },
);
