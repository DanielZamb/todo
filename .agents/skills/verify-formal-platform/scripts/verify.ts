#!/usr/bin/env bun
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createScratchDirectory } from "../../../../scripts/scratch-directory.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const EXPECTED_TLA_JAR_SHA256 =
  "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";
const MIN_JAVA_MAJOR = 21;
const MODELS = ["append-cas", "dependency-dag", "patch-replay"] as const;
const SCRATCH_PREFIX = "vtlc-";
const DEFAULT_WORKERS = 2;
const DEFAULT_TIMEOUT_MS = 300_000;

type ModelName = (typeof MODELS)[number];
type ModeName = "doctor" | "all" | "clean" | "mutants";

interface CliOptions {
  readonly help: boolean;
  readonly tlaJar: string | undefined;
  readonly model: "all" | ModelName;
  readonly mode: ModeName;
  readonly workers: number;
  readonly evidenceDir: string | undefined;
  readonly runId: string;
  readonly timeoutMs: number;
  readonly cleanupScratch: string | undefined;
  readonly json: boolean;
}

interface DoctorCheck {
  readonly ok: boolean;
  readonly checkedAt: string;
  readonly java: {
    readonly path: string;
    readonly ok: boolean;
    readonly major: number | null;
    readonly versionLine: string;
    readonly error?: string;
  };
  readonly bun: {
    readonly ok: boolean;
    readonly version: string;
  };
  readonly tlaJar: {
    readonly ok: boolean;
    readonly source: "--tla-jar" | "TLA2TOOLS_JAR" | "unset";
    readonly path: string | null;
    readonly expectedSha256: string;
    readonly actualSha256: string | null;
    readonly error?: string;
  };
  readonly diskGuard: {
    readonly ok: boolean;
    readonly output: string;
  };
  readonly models: ReadonlyArray<{
    readonly model: ModelName;
    readonly runnerPath: string;
    readonly exists: boolean;
    readonly selected: boolean;
  }>;
  readonly errors: readonly string[];
}

interface ModelRunResult {
  readonly model: ModelName;
  readonly runnerPath: string;
  readonly evidenceDir: string;
  readonly command: readonly string[];
  readonly ok: boolean;
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly timedOut: boolean;
  readonly durationMs: number;
  readonly stdoutLog: string;
  readonly stderrLog: string;
  readonly scratchCleaned: boolean;
  readonly parsedJson: unknown;
}

function usage(): string {
  return [
    "verify-formal-platform — Verify PLATFORM TLA+ formal models (Append CAS, Dependency DAG, Patch Replay)",
    "",
    "Usage:",
    "  bun --no-install .agents/skills/verify-formal-platform/scripts/verify.ts [options]",
    "",
    "Options:",
    "  --tla-jar <path>          Path to tla2tools.jar (overrides TLA2TOOLS_JAR env var)",
    "  --model <name>            all | append-cas | dependency-dag | patch-replay (default: all)",
    "  --mode <mode>             doctor | all | clean | mutants (default: all)",
    "  --workers <n>             TLC worker threads >= 1 (default: 2)",
    "  --evidence-dir <dir>      Durable output directory (default: .scratch/verify-formal-platform/<run-id>)",
    "  --timeout-ms <ms>         Per-model timeout in milliseconds (default: 300000)",
    "  --cleanup-scratch <dir>   Safely delete a vtlc-* temp dir via scripts/remove-scratch.sh",
    "  --json                    Emit machine-readable JSON output",
    "  --help, -h                Show this help and exit 0",
    "",
    "Environment:",
    "  TLA2TOOLS_JAR             Absolute path to tla2tools-1.7.4.jar",
    `                            Expected SHA-256: ${EXPECTED_TLA_JAR_SHA256}`,
  ].join("\n");
}

function makeRunId(): string {
  const stamp = new Date()
    .toISOString()
    .replaceAll(":", "")
    .replace(/\.\d+Z$/u, "Z");
  return `${stamp}-${process.pid}`;
}

function parseArgs(argv: readonly string[]): CliOptions {
  let help = false;
  let tlaJar: string | undefined;
  let model: "all" | ModelName = "all";
  let mode: ModeName = "all";
  let workers = DEFAULT_WORKERS;
  let evidenceDir: string | undefined;
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let cleanupScratch: string | undefined;
  let json = false;

  const takeValue = (index: number, flag: string): [string, number] => {
    const val = argv[index + 1];
    if (val === undefined || val.length === 0 || val.startsWith("--")) {
      throw new Error(`${flag} requires a value`);
    }
    return [val, index + 1];
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;
    switch (arg) {
      case "--help":
      case "-h":
        help = true;
        break;
      case "--json":
        json = true;
        break;
      case "--tla-jar": {
        const [val, next] = takeValue(i, arg);
        tlaJar = val;
        i = next;
        break;
      }
      case "--model": {
        const [val, next] = takeValue(i, arg);
        if (val !== "all" && !(MODELS as readonly string[]).includes(val)) {
          throw new Error(
            `Invalid --model ${JSON.stringify(val)}: expected all | ${MODELS.join(" | ")}`,
          );
        }
        model = val as "all" | ModelName;
        i = next;
        break;
      }
      case "--mode": {
        const [val, next] = takeValue(i, arg);
        if (
          val !== "doctor" &&
          val !== "all" &&
          val !== "clean" &&
          val !== "mutants"
        ) {
          throw new Error(
            `Invalid --mode ${JSON.stringify(val)}: expected doctor | all | clean | mutants`,
          );
        }
        mode = val;
        i = next;
        break;
      }
      case "--workers": {
        const [val, next] = takeValue(i, arg);
        const parsed = Number(val);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 64) {
          throw new Error(
            `Invalid --workers ${JSON.stringify(val)}: expected integer 1..64`,
          );
        }
        workers = parsed;
        i = next;
        break;
      }
      case "--evidence-dir": {
        const [val, next] = takeValue(i, arg);
        evidenceDir = resolve(val);
        i = next;
        break;
      }
      case "--timeout-ms": {
        const [val, next] = takeValue(i, arg);
        const parsed = Number(val);
        if (!Number.isInteger(parsed) || parsed < 1000) {
          throw new Error(
            `Invalid --timeout-ms ${JSON.stringify(val)}: expected integer >= 1000`,
          );
        }
        timeoutMs = parsed;
        i = next;
        break;
      }
      case "--cleanup-scratch": {
        const [val, next] = takeValue(i, arg);
        cleanupScratch = val;
        i = next;
        break;
      }
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return {
    help,
    tlaJar,
    model,
    mode,
    workers,
    evidenceDir,
    runId: makeRunId(),
    timeoutMs,
    cleanupScratch,
    json,
  };
}

function selectedModels(selection: "all" | ModelName): readonly ModelName[] {
  return selection === "all" ? MODELS : [selection];
}

function checkJava(): DoctorCheck["java"] {
  const javaPath = "/usr/bin/java";
  const res = spawnSync(javaPath, ["-version"], { encoding: "utf8" });
  const combined = `${res.stderr ?? ""}\n${res.stdout ?? ""}`.trim();
  const firstLine = combined.split("\n")[0]?.trim() ?? "";
  if (res.status !== 0) {
    return {
      path: javaPath,
      ok: false,
      major: null,
      versionLine: firstLine,
      error: `${javaPath} -version exited ${String(res.status)}`,
    };
  }
  const match = combined.match(/version\s+"(\d+)(?:\.(\d+))?/u);
  const rawFirst = match?.[1] ? Number(match[1]) : null;
  const rawSecond = match?.[2] ? Number(match[2]) : null;
  const major = rawFirst === 1 && rawSecond !== null ? rawSecond : rawFirst;
  if (major === null || major < MIN_JAVA_MAJOR) {
    return {
      path: javaPath,
      ok: false,
      major,
      versionLine: firstLine,
      error: `Java >= ${MIN_JAVA_MAJOR} required; found ${firstLine || "unknown"}`,
    };
  }
  return {
    path: javaPath,
    ok: true,
    major,
    versionLine: firstLine,
  };
}

function checkTlaJar(explicitJar: string | undefined): DoctorCheck["tlaJar"] {
  const envJar = process.env.TLA2TOOLS_JAR?.trim();
  const trimmedExplicit = explicitJar?.trim();
  const source: DoctorCheck["tlaJar"]["source"] = trimmedExplicit
    ? "--tla-jar"
    : envJar
      ? "TLA2TOOLS_JAR"
      : "unset";
  const rawPath = trimmedExplicit || envJar;
  if (!rawPath) {
    return {
      ok: false,
      source,
      path: null,
      expectedSha256: EXPECTED_TLA_JAR_SHA256,
      actualSha256: null,
      error: [
        "TLA2TOOLS_JAR is unset and --tla-jar was not provided.",
        "Provide --tla-jar <path-to-tla2tools.jar> or export TLA2TOOLS_JAR=<path-to-tla2tools.jar>.",
        `Expected SHA-256: ${EXPECTED_TLA_JAR_SHA256}`,
      ].join(" "),
    };
  }

  const resolved = resolve(rawPath);
  const st = lstatSync(resolved, { throwIfNoEntry: false });
  if (!st) {
    return {
      ok: false,
      source,
      path: resolved,
      expectedSha256: EXPECTED_TLA_JAR_SHA256,
      actualSha256: null,
      error: `TLA+ JAR does not exist: ${resolved}`,
    };
  }
  const targetStat = statSync(resolved, { throwIfNoEntry: false });
  if (!targetStat?.isFile()) {
    return {
      ok: false,
      source,
      path: resolved,
      expectedSha256: EXPECTED_TLA_JAR_SHA256,
      actualSha256: null,
      error: `TLA+ JAR path is not a regular file: ${resolved}`,
    };
  }

  const bytes = readFileSync(resolved);
  const actualSha256 = createHash("sha256").update(bytes).digest("hex");
  if (actualSha256 !== EXPECTED_TLA_JAR_SHA256) {
    return {
      ok: false,
      source,
      path: resolved,
      expectedSha256: EXPECTED_TLA_JAR_SHA256,
      actualSha256,
      error: `TLA+ JAR SHA-256 mismatch: expected ${EXPECTED_TLA_JAR_SHA256}, got ${actualSha256}`,
    };
  }

  return {
    ok: true,
    source,
    path: realpathSync(resolved),
    expectedSha256: EXPECTED_TLA_JAR_SHA256,
    actualSha256,
  };
}

function checkDiskGuard(): DoctorCheck["diskGuard"] {
  const res = spawnSync("/bin/sh", [join(REPO_ROOT, "scripts/disk-guard.sh")], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`.trim();
  return {
    ok: res.status === 0,
    output,
  };
}

function runDoctor(options: CliOptions): DoctorCheck {
  const java = checkJava();
  const tlaJar = checkTlaJar(options.tlaJar);
  const diskGuard = checkDiskGuard();
  const bunRes = spawnSync("bun", ["--version"], { encoding: "utf8" });
  const bunOk = bunRes.status === 0;
  const bunVersion = bunRes.stdout?.trim() ?? "";

  const chosen = new Set<ModelName>(selectedModels(options.model));
  const models = MODELS.map((model) => {
    const runnerPath = join(REPO_ROOT, "formal", model, "run.ts");
    return {
      model,
      runnerPath,
      exists: existsSync(runnerPath),
      selected: chosen.has(model),
    };
  });

  const errors: string[] = [];
  if (!java.ok && java.error) errors.push(java.error);
  if (!bunOk) errors.push("bun --version failed");
  if (!tlaJar.ok && tlaJar.error) errors.push(tlaJar.error);
  if (!diskGuard.ok) errors.push(`disk-guard failed: ${diskGuard.output}`);
  for (const m of models) {
    if (m.selected && !m.exists) {
      errors.push(
        `Missing formal runner ${m.runnerPath} (Stage 2 requires formal/ from M8-1..3 merged on line/platform)`,
      );
    }
  }

  return {
    ok: errors.length === 0,
    checkedAt: new Date().toISOString(),
    java,
    bun: { ok: bunOk, version: bunVersion },
    tlaJar,
    diskGuard,
    models,
    errors,
  };
}

function killGroup(pgid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pgid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

function sanitizedEnv(extra: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(process.env)) {
    if (val !== undefined && !key.startsWith("TODO_")) out[key] = val;
  }
  return { ...out, ...extra };
}

async function runSingleModel(
  model: ModelName,
  jarPath: string,
  mode: Exclude<ModeName, "doctor">,
  workers: number,
  evidenceRoot: string,
  timeoutMs: number,
): Promise<ModelRunResult> {
  const modelEvidenceDir = join(evidenceRoot, model);
  mkdirSync(modelEvidenceDir, { recursive: true });
  const stdoutLog = join(modelEvidenceDir, "runner.stdout.log");
  const stderrLog = join(modelEvidenceDir, "runner.stderr.log");
  const runnerPath = join(REPO_ROOT, "formal", model, "run.ts");
  const args = [
    "--no-install",
    runnerPath,
    "--tla-jar",
    jarPath,
    "--mode",
    mode,
    "--evidence-dir",
    modelEvidenceDir,
    "--workers",
    String(workers),
    "--json",
  ];

  const scratch = createScratchDirectory(SCRATCH_PREFIX);
  let scratchCleaned = false;
  const started = Date.now();
  let child: ChildProcess | undefined;
  let pgid: number | undefined;
  let timedOut = false;

  const onParentSignal = () => {
    if (pgid !== undefined) killGroup(pgid, "SIGTERM");
  };
  process.on("SIGINT", onParentSignal);
  process.on("SIGTERM", onParentSignal);

  try {
    const result = await new Promise<{
      code: number | null;
      signal: NodeJS.Signals | null;
      stdout: string;
      stderr: string;
    }>((resolveRun, rejectRun) => {
      child = spawn("bun", args, {
        cwd: REPO_ROOT,
        env: sanitizedEnv({
          TLA2TOOLS_JAR: jarPath,
          TMPDIR: scratch.path,
        }),
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      pgid = child.pid;
      let stdout = "";
      let stderr = "";
      child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
        stderr += chunk;
      });
      const timer = setTimeout(() => {
        timedOut = true;
        if (pgid !== undefined) killGroup(pgid, "SIGKILL");
      }, timeoutMs);
      child.once("error", (err) => {
        clearTimeout(timer);
        rejectRun(err);
      });
      child.once("close", (code, signal) => {
        clearTimeout(timer);
        resolveRun({ code, signal, stdout, stderr });
      });
    });

    writeFileSync(stdoutLog, result.stdout, "utf8");
    writeFileSync(stderrLog, result.stderr, "utf8");

    let parsedJson: unknown = null;
    const trimmed = result.stdout.trim();
    if (trimmed.length > 0) {
      try {
        parsedJson = JSON.parse(trimmed);
      } catch {
        const lastLine = trimmed.split("\n").at(-1)?.trim() ?? "";
        try {
          parsedJson = JSON.parse(lastLine);
        } catch {
          parsedJson = null;
        }
      }
    }

    return {
      model,
      runnerPath,
      evidenceDir: modelEvidenceDir,
      command: ["bun", ...args],
      ok: !timedOut && result.code === 0 && result.signal === null,
      exitCode: result.code,
      signal: result.signal,
      timedOut,
      durationMs: Date.now() - started,
      stdoutLog,
      stderrLog,
      scratchCleaned: false,
      parsedJson,
    };
  } finally {
    process.off("SIGINT", onParentSignal);
    process.off("SIGTERM", onParentSignal);
    if (pgid !== undefined) killGroup(pgid, "SIGKILL");
    scratch.remove();
    scratchCleaned = !existsSync(scratch.path);
    void scratchCleaned;
  }
}

function cleanupScratchCommand(target: string): void {
  const scriptPath = join(REPO_ROOT, "scripts/remove-scratch.sh");
  const res = spawnSync("/bin/sh", [scriptPath, target, SCRATCH_PREFIX], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });
  process.exitCode = res.status ?? 1;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (options.cleanupScratch !== undefined) {
    cleanupScratchCommand(options.cleanupScratch);
    return;
  }

  const doctor = runDoctor(options);
  if (options.mode === "doctor") {
    if (options.evidenceDir !== undefined) {
      mkdirSync(options.evidenceDir, { recursive: true });
      writeFileSync(
        join(options.evidenceDir, "doctor.json"),
        `${JSON.stringify(doctor, null, 2)}\n`,
        "utf8",
      );
    }
    if (options.json) {
      process.stdout.write(`${JSON.stringify(doctor, null, 2)}\n`);
    } else {
      process.stdout.write(
        `doctor: ${doctor.ok ? "OK" : "FAILED"} (java=${doctor.java.major ?? "none"}, bun=${doctor.bun.version || "none"}, jar=${doctor.tlaJar.ok ? "sha256-ok" : "missing/invalid"})\n`,
      );
      for (const err of doctor.errors) {
        process.stderr.write(`  - ${err}\n`);
      }
    }
    process.exitCode = doctor.ok ? 0 : 2;
    return;
  }

  if (!doctor.ok || doctor.tlaJar.path === null) {
    if (options.json) {
      process.stdout.write(
        `${JSON.stringify({ ok: false, doctor }, null, 2)}\n`,
      );
    } else {
      for (const err of doctor.errors) {
        process.stderr.write(`verify-formal-platform: ${err}\n`);
      }
    }
    process.exitCode = 2;
    return;
  }

  const evidenceRoot =
    options.evidenceDir ??
    join(REPO_ROOT, ".scratch/verify-formal-platform", options.runId);
  mkdirSync(evidenceRoot, { recursive: true });
  writeFileSync(
    join(evidenceRoot, "doctor.json"),
    `${JSON.stringify(doctor, null, 2)}\n`,
    "utf8",
  );

  const models = selectedModels(options.model);
  const results: ModelRunResult[] = [];
  for (const model of models) {
    const res = await runSingleModel(
      model,
      doctor.tlaJar.path,
      options.mode,
      options.workers,
      evidenceRoot,
      options.timeoutMs,
    );
    results.push({ ...res, scratchCleaned: true });
  }

  const ok = results.every((r) => r.ok);
  const summary = {
    ok,
    runId: options.runId,
    completedAt: new Date().toISOString(),
    mode: options.mode,
    workers: options.workers,
    evidenceDir: evidenceRoot,
    tlaJarSha256: doctor.tlaJar.actualSha256,
    javaMajor: doctor.java.major,
    models: results,
  };
  writeFileSync(
    join(evidenceRoot, "summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
    "utf8",
  );

  if (options.json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    for (const r of results) {
      process.stdout.write(
        `[${r.ok ? "PASS" : "FAIL"}] ${r.model} (${r.durationMs} ms, exit=${String(r.exitCode)})\n`,
      );
    }
    process.stdout.write(`Evidence retained at ${evidenceRoot}\n`);
  }
  process.exitCode = ok ? 0 : 1;
}

main().catch((error) => {
  process.stderr.write(
    `verify-formal-platform: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
