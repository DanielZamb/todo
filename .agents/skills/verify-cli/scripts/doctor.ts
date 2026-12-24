#!/usr/bin/env bun

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

type CheckStatus = "pass" | "fail" | "warn";

interface CheckRecord {
  readonly id: string;
  readonly status: CheckStatus;
  readonly detail: string;
  readonly data?: Record<string, unknown>;
}

function usage(): string {
  return [
    "Usage: doctor.ts [--bin-dir <dir>] [--offline-authoring] [--json] [--help]",
    "",
    "Read-only, lease-free health check for verify-cli prerequisites and binaries.",
    "",
    "Options:",
    "  --bin-dir <dir>       Directory holding todo, todo-server, libtodo-sqlite3.dylib",
    "                        (defaults to $TODO_BIN_DIR or <repo>/.scratch/bin)",
    "  --offline-authoring   Allow missing compiled binaries when checking offline readiness",
    "  --json                Emit machine-readable JSON summary",
    "  --help                Show this help and exit 0",
  ].join("\n");
}

function parseArgs(argv: readonly string[]) {
  let binDir: string | undefined;
  let offlineAuthoring = false;
  let json = false;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--offline-authoring") {
      offlineAuthoring = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--bin-dir") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("--bin-dir requires a directory argument");
      }
      binDir = next;
      i += 1;
    } else if (arg?.startsWith("--bin-dir=")) {
      const value = arg.slice("--bin-dir=".length);
      if (!value) throw new Error("--bin-dir= requires a directory value");
      binDir = value;
    } else {
      throw new Error(`Unknown argument: ${String(arg)}`);
    }
  }
  return { binDir, offlineAuthoring, json, help };
}

function resolveRepoRoot(): string {
  const out = execFileSync("/usr/bin/git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    timeout: 5_000,
  }).trim();
  if (!out) throw new Error("Could not resolve git repository root");
  return realpathSync(out);
}

function parseSemver(text: string): readonly [number, number, number] | null {
  const match = /(\d+)\.(\d+)\.(\d+)/u.exec(text);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function versionAtLeast(
  actual: readonly [number, number, number] | null,
  min: readonly [number, number, number],
): boolean {
  if (!actual) return false;
  for (let i = 0; i < 3; i++) {
    const a = actual[i] ?? 0;
    const b = min[i] ?? 0;
    if (a > b) return true;
    if (a < b) return false;
  }
  return true;
}

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function lsofPortPids(port: number): number[] {
  const probe = spawnSync(
    "/usr/sbin/lsof",
    ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"],
    { encoding: "utf8", timeout: 5_000 },
  );
  if (probe.error) {
    throw new Error(`lsof failed: ${probe.error.message}`);
  }
  return (probe.stdout ?? "")
    .split("\n")
    .filter((line) => /^p\d+$/u.test(line))
    .map((line) => Number(line.slice(1)));
}

function runDoctor(argv: readonly string[]): number {
  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }

  const repoRoot = resolveRepoRoot();
  const resolvedBinDir = resolve(
    repoRoot,
    opts.binDir ?? process.env.TODO_BIN_DIR ?? join(repoRoot, ".scratch/bin"),
  );
  const checks: CheckRecord[] = [];

  // 1. Repository anchors
  const pkgPath = join(repoRoot, "package.json");
  const cliEntry = join(repoRoot, "apps/cli/src/main.ts");
  const isolationFiles = [
    "harness/src/isolation.ts",
    "harness/scripts/isolation-controls.mjs",
    "scripts/packaged/isolation.sb",
  ];
  const missingRepoFiles = [
    ...(existsSync(pkgPath) ? [] : ["package.json"]),
    ...(existsSync(cliEntry) ? [] : ["apps/cli/src/main.ts"]),
    ...isolationFiles.filter((rel) => !existsSync(join(repoRoot, rel))),
  ];
  checks.push({
    id: "repo-anchors",
    status: missingRepoFiles.length === 0 ? "pass" : "fail",
    detail:
      missingRepoFiles.length === 0
        ? `Rewrite CLI & isolation sources present at ${repoRoot}`
        : `Missing required files: ${missingRepoFiles.join(", ")}`,
    data: { repoRoot, missingRepoFiles },
  });

  // 2. Toolchain versions & macOS utilities
  const bunVerRaw = execFileSync(process.execPath, ["--version"], {
    encoding: "utf8",
    timeout: 5_000,
  }).trim();
  const bunSemver = parseSemver(bunVerRaw);
  checks.push({
    id: "bun-version",
    status: versionAtLeast(bunSemver, [1, 4, 4]) ? "pass" : "fail",
    detail: `Bun ${bunVerRaw} (requires >= 1.4.4)`,
    data: { version: bunVerRaw },
  });

  const nodePath = execFileSync("/usr/bin/which", ["node"], {
    encoding: "utf8",
    timeout: 5_000,
  }).trim();
  const nodeVerRaw = execFileSync(nodePath, ["--version"], {
    encoding: "utf8",
    timeout: 5_000,
  }).trim();
  const nodeSemver = parseSemver(nodeVerRaw);
  checks.push({
    id: "node-version",
    status: versionAtLeast(nodeSemver, [22, 12, 0]) ? "pass" : "fail",
    detail: `Node ${nodeVerRaw} at ${nodePath} (requires >= 22.12.0)`,
    data: { version: nodeVerRaw, path: nodePath },
  });

  const requiredTools = [
    "/usr/bin/sandbox-exec",
    "/usr/sbin/lsof",
    "/bin/ps",
    "/usr/bin/getconf",
  ];
  const missingTools = requiredTools.filter((tool) => !isExecutable(tool));
  checks.push({
    id: "system-tools",
    status: missingTools.length === 0 ? "pass" : "fail",
    detail:
      missingTools.length === 0
        ? "sandbox-exec, lsof, ps, and getconf are executable"
        : `Missing system tools: ${missingTools.join(", ")}`,
    data: { requiredTools, missingTools },
  });

  // 3. Environment hygiene (zero real-home or forbidden-port contamination)
  const darwinTempRaw = execFileSync(
    "/usr/bin/getconf",
    ["DARWIN_USER_TEMP_DIR"],
    { encoding: "utf8", timeout: 5_000 },
  ).trim();
  const darwinTemp = realpathSync(darwinTempRaw);
  const envPort = process.env.TODO_PORT;
  const envDb = process.env.TODO_DB;
  const portTrap = process.env.TODO_PORT_TRAP === "1";
  const envErrors: string[] = [];
  if (envPort === "4310" || envPort === "14310") {
    envErrors.push(`Forbidden TODO_PORT=${envPort}`);
  }
  if (portTrap) {
    envErrors.push(
      "TODO_PORT_TRAP=1 is active (port-free trap forbids isolation controls)",
    );
  }
  if (envDb !== undefined) {
    if (!isAbsolute(envDb)) {
      envErrors.push(`TODO_DB must be absolute when set (got ${envDb})`);
    } else {
      const normalizedDb = resolve(envDb);
      if (!normalizedDb.startsWith(`${darwinTemp}/`)) {
        envErrors.push(
          `TODO_DB=${normalizedDb} must point inside scratch temp dir (${darwinTemp})`,
        );
      }
    }
  }
  checks.push({
    id: "env-hygiene",
    status: envErrors.length === 0 ? "pass" : "fail",
    detail:
      envErrors.length === 0
        ? `Clean env; scratch base ${darwinTemp}; port 4310 untouched by policy`
        : envErrors.join("; "),
    data: {
      darwinTemp,
      todoPortEnv: envPort ?? null,
      todoPortTrap: portTrap,
      port4310Policy: "never-touched",
    },
  });

  // 4. Passive port 14310 check
  const pids14310 = lsofPortPids(14310);
  checks.push({
    id: "port-14310-passive",
    status: pids14310.length === 0 ? "pass" : "fail",
    detail:
      pids14310.length === 0
        ? "Port 14310 has no active listener (ready for exclusive lease before verify.ts)"
        : `Port 14310 is currently held by PID(s): ${pids14310.join(", ")}`,
    data: { port14310Free: pids14310.length === 0, pids: pids14310 },
  });

  // 5. Compiled CLI/server/sqlite binaries
  const cliPath = join(resolvedBinDir, "todo");
  const serverPath = join(resolvedBinDir, "todo-server");
  const enginePath = join(resolvedBinDir, "libtodo-sqlite3.dylib");
  const present = {
    todo: existsSync(cliPath) && isExecutable(cliPath),
    server: existsSync(serverPath) && isExecutable(serverPath),
    engine: existsSync(enginePath) && statSync(enginePath).isFile(),
  };
  const allPresent = present.todo && present.server && present.engine;

  if (!allPresent) {
    checks.push({
      id: "compiled-binaries",
      status: opts.offlineAuthoring ? "warn" : "fail",
      detail: opts.offlineAuthoring
        ? `Offline authoring mode: compiled binaries absent in ${resolvedBinDir} (run pnpm compile under lease when ready)`
        : `Missing or non-executable binaries in ${resolvedBinDir} (run pnpm compile or pass --bin-dir)`,
      data: { binDir: resolvedBinDir, present },
    });
  } else {
    const digests = {
      todo: sha256File(cliPath),
      server: sha256File(serverPath),
      engine: sha256File(enginePath),
    };
    checks.push({
      id: "compiled-binaries",
      status: "pass",
      detail: `Found compiled todo, todo-server, libtodo-sqlite3.dylib in ${resolvedBinDir}`,
      data: { binDir: resolvedBinDir, digests },
    });

    const versionRun = spawnSync(cliPath, ["--version"], {
      encoding: "utf8",
      timeout: 5_000,
      env: {
        HOME: darwinTemp, USERPROFILE: darwinTemp,
        TMPDIR: darwinTemp,
        PATH: "/usr/bin:/bin",
      },
    });
    const versionOut = (versionRun.stdout ?? "").trim();
    const versionOk =
      versionRun.status === 0 &&
      /^todo 0\.1\.0 build=\S+ contract=[0-9a-f]{64}$/u.test(versionOut);
    checks.push({
      id: "cli-version",
      status: versionOk ? "pass" : "fail",
      detail: versionOk
        ? `Version contract ok: ${versionOut}`
        : `Unexpected todo --version output (exit ${String(versionRun.status)}): ${versionOut} ${(versionRun.stderr ?? "").trim()}`,
      data: { exitCode: versionRun.status, output: versionOut },
    });
  }

  const ok = checks.every((c) => c.status !== "fail");
  const summary = {
    skill: "verify-cli",
    ok,
    offlineAuthoring: opts.offlineAuthoring,
    repoRoot,
    binDir: resolvedBinDir,
    checks,
  };

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    for (const check of checks) {
      process.stdout.write(
        `[${check.status.toUpperCase()}] ${check.id}: ${check.detail}\n`,
      );
    }
    process.stdout.write(
      `verify-cli doctor: ${ok ? "PASS" : "FAIL"} (${checks.length} checks)\n`,
    );
  }
  return ok ? 0 : 1;
}

try {
  process.exitCode = runDoctor(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`verify-cli doctor error: ${message}\n`);
  process.exitCode = 1;
}
