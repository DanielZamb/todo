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

const PINNED_ELECTRON_SHA256 =
  "113960c9bbaeb4c45e9d7080b2f94135a4b3c2cc285de312fb337fb834e3c34c";

type CheckStatus = "pass" | "fail" | "warn";

interface CheckRecord {
  readonly id: string;
  readonly status: CheckStatus;
  readonly detail: string;
  readonly data?: Record<string, unknown>;
}

function usage(): string {
  return [
    "Usage: doctor.ts [--bin-dir <dir>] [--dist-dir <dir>] [--electron-bin <path>] [--strict-digest] [--offline-authoring] [--json] [--help]",
    "",
    "Read-only, lease-free prerequisite and digest check for verify-electron.",
    "",
    "Options:",
    "  --bin-dir <dir>       Directory holding todo, todo-server, libtodo-sqlite3.dylib",
    "  --dist-dir <dir>      Electron dist dir (default <repo>/apps/electron/dist)",
    "  --electron-bin <path> Electron MacOS binary path",
    "  --strict-digest       Fail if Electron binary SHA-256 differs from pinned M7 digest",
    "  --offline-authoring   Warn instead of failing when node_modules/Electron/dist/bins are unbuilt",
    "  --json                Emit machine-readable JSON summary",
    "  --help                Show this help and exit 0",
  ].join("\n");
}

function parseArgs(argv: readonly string[]) {
  let binDir: string | undefined;
  let distDir: string | undefined;
  let electronBin: string | undefined;
  let strictDigest = false;
  let offlineAuthoring = false;
  let json = false;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--strict-digest") {
      strictDigest = true;
    } else if (arg === "--offline-authoring") {
      offlineAuthoring = true;
    } else if (arg === "--json") {
      json = true;
    } else if (
      arg === "--bin-dir" ||
      arg === "--dist-dir" ||
      arg === "--electron-bin"
    ) {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error(`${arg} requires a path argument`);
      }
      if (arg === "--bin-dir") binDir = next;
      else if (arg === "--dist-dir") distDir = next;
      else electronBin = next;
      i += 1;
    } else if (arg?.startsWith("--bin-dir=")) {
      binDir = arg.slice("--bin-dir=".length);
    } else if (arg?.startsWith("--dist-dir=")) {
      distDir = arg.slice("--dist-dir=".length);
    } else if (arg?.startsWith("--electron-bin=")) {
      electronBin = arg.slice("--electron-bin=".length);
    } else {
      throw new Error(`Unknown argument: ${String(arg)}`);
    }
  }
  return {
    binDir,
    distDir,
    electronBin,
    strictDigest,
    offlineAuthoring,
    json,
    help,
  };
}

function resolveRepoRoot(): string {
  return realpathSync(
    execFileSync("/usr/bin/git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      timeout: 5_000,
    }).trim(),
  );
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
  if (probe.error) throw new Error(`lsof failed: ${probe.error.message}`);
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
  const binDir = resolve(
    repoRoot,
    opts.binDir ?? process.env.TODO_BIN_DIR ?? join(repoRoot, ".scratch/bin"),
  );
  const distDir = resolve(
    repoRoot,
    opts.distDir ?? join(repoRoot, "apps/electron/dist"),
  );
  const electronBin = resolve(
    repoRoot,
    opts.electronBin ??
      join(
        repoRoot,
        "apps/electron/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",
      ),
  );
  const checks: CheckRecord[] = [];

  // 1. Electron manifest & harness scripts
  const electronPkgPath = join(repoRoot, "apps/electron/package.json");
  const requiredHarnessFiles = [
    "harness/src/isolation.ts",
    "harness/scripts/isolation-controls.mjs",
    "harness/scripts/electron/control-lease.ts",
    "harness/scripts/electron/keychain-watch.ts",
    "harness/scripts/electron/keychain-attribution.ts",
    "harness/src/electron/pipe.ts",
    "harness/src/electron/chromium.ts",
    "harness/scripts/electron/m4-9/observe-window.ts",
    "harness/scripts/electron/m5-9/selectors.ts",
    "scripts/packaged/isolation.sb",
  ];
  const missingHarness = requiredHarnessFiles.filter(
    (rel) => !existsSync(join(repoRoot, rel)),
  );
  let electronDepVersion: string | null = null;
  if (existsSync(electronPkgPath)) {
    const manifest = JSON.parse(readFileSync(electronPkgPath, "utf8")) as {
      devDependencies?: Record<string, string>;
    };
    electronDepVersion = manifest.devDependencies?.electron ?? null;
  }
  checks.push({
    id: "harness-anchors",
    status:
      existsSync(electronPkgPath) && missingHarness.length === 0
        ? "pass"
        : "fail",
    detail:
      missingHarness.length === 0
        ? `Harness CDP/isolation files present (apps/electron declares electron=${String(electronDepVersion)})`
        : `Missing harness files: ${missingHarness.join(", ")}`,
    data: { electronDepVersion, missingHarness },
  });

  // 2. Toolchain & system utilities
  const bunVerRaw = execFileSync(process.execPath, ["--version"], {
    encoding: "utf8",
    timeout: 5_000,
  }).trim();
  const nodePath = execFileSync("/usr/bin/which", ["node"], {
    encoding: "utf8",
    timeout: 5_000,
  }).trim();
  const nodeVerRaw = execFileSync(nodePath, ["--version"], {
    encoding: "utf8",
    timeout: 5_000,
  }).trim();
  const systemTools = [
    "/usr/bin/sandbox-exec",
    "/usr/bin/log",
    "/usr/sbin/lsof",
    "/bin/ps",
    "/usr/bin/getconf",
  ];
  const missingTools = systemTools.filter((tool) => !isExecutable(tool));
  const toolchainOk =
    versionAtLeast(parseSemver(bunVerRaw), [1, 4, 4]) &&
    versionAtLeast(parseSemver(nodeVerRaw), [22, 12, 0]) &&
    missingTools.length === 0;
  checks.push({
    id: "toolchain-and-os-tools",
    status: toolchainOk ? "pass" : "fail",
    detail: toolchainOk
      ? `Bun ${bunVerRaw}, Node ${nodeVerRaw}, sandbox-exec, log, lsof, ps ready`
      : `Toolchain/tool failure (bun=${bunVerRaw}, node=${nodeVerRaw}, missing=${missingTools.join(",")})`,
    data: { bun: bunVerRaw, node: nodeVerRaw, missingTools },
  });

  // 3. Env hygiene & passive port 14310 check
  const darwinTemp = realpathSync(
    execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
      encoding: "utf8",
      timeout: 5_000,
    }).trim(),
  );
  const envErrors: string[] = [];
  if (process.env.TODO_PORT === "4310" || process.env.TODO_PORT === "14310") {
    envErrors.push(`Forbidden TODO_PORT=${process.env.TODO_PORT}`);
  }
  if (process.env.TODO_PORT_TRAP === "1") {
    envErrors.push("TODO_PORT_TRAP=1 is active");
  }
  if (process.env.TODO_DB !== undefined) {
    if (!isAbsolute(process.env.TODO_DB)) {
      envErrors.push("TODO_DB must be absolute when set");
    } else if (!resolve(process.env.TODO_DB).startsWith(`${darwinTemp}/`)) {
      envErrors.push(`TODO_DB must reside inside ${darwinTemp}`);
    }
  }
  checks.push({
    id: "env-hygiene",
    status: envErrors.length === 0 ? "pass" : "fail",
    detail:
      envErrors.length === 0
        ? `Clean env; scratch base ${darwinTemp}; port 4310 untouched by policy`
        : envErrors.join("; "),
    data: { darwinTemp, port4310Policy: "never-touched" },
  });

  const pids14310 = lsofPortPids(14310);
  checks.push({
    id: "port-14310-passive",
    status: pids14310.length === 0 ? "pass" : "fail",
    detail:
      pids14310.length === 0
        ? "Port 14310 has no active listener (ready for exclusive lease before verify.ts)"
        : `Port 14310 is held by PID(s): ${pids14310.join(", ")}`,
    data: { port14310Free: pids14310.length === 0, pids: pids14310 },
  });

  // 4. Electron runtime binary & digest
  if (!existsSync(electronBin) || !isExecutable(electronBin)) {
    checks.push({
      id: "electron-binary",
      status: opts.offlineAuthoring ? "warn" : "fail",
      detail: opts.offlineAuthoring
        ? `Offline authoring mode: Electron runtime absent at ${electronBin}`
        : `Missing Electron runtime at ${electronBin} (run pnpm install --offline)`,
      data: { electronBin, pinnedSha256: PINNED_ELECTRON_SHA256 },
    });
  } else {
    const actualDigest = sha256File(electronBin);
    const matchesPinned = actualDigest === PINNED_ELECTRON_SHA256;
    checks.push({
      id: "electron-binary",
      status: matchesPinned ? "pass" : opts.strictDigest ? "fail" : "warn",
      detail: matchesPinned
        ? `Electron binary present and matches pinned SHA-256 ${PINNED_ELECTRON_SHA256}`
        : `Electron binary SHA-256 ${actualDigest} differs from pinned ${PINNED_ELECTRON_SHA256}`,
      data: {
        electronBin,
        sha256: actualDigest,
        pinnedSha256: PINNED_ELECTRON_SHA256,
        matchesPinned,
      },
    });
  }

  // 5. Electron dist bundle
  const distFiles = [
    "desktop/main.cjs",
    "desktop/preload.cjs",
    "renderer/index.html",
  ];
  const missingDist = distFiles.filter(
    (rel) => !existsSync(join(distDir, rel)),
  );
  if (missingDist.length > 0) {
    checks.push({
      id: "electron-dist",
      status: opts.offlineAuthoring ? "warn" : "fail",
      detail: opts.offlineAuthoring
        ? `Offline authoring mode: dist files absent in ${distDir} (${missingDist.join(", ")})`
        : `Missing dist files in ${distDir}: ${missingDist.join(", ")} (run pnpm --filter @todo/electron build)`,
      data: { distDir, missingDist },
    });
  } else {
    const distDigests = Object.fromEntries(
      distFiles.map((rel) => [rel, sha256File(join(distDir, rel))]),
    );
    checks.push({
      id: "electron-dist",
      status: "pass",
      detail: `Electron dist main.cjs, preload.cjs, and renderer/index.html present at ${distDir}`,
      data: { distDir, digests: distDigests },
    });
  }

  // 6. Compiled CLI + server + sqlite binaries
  const requiredBins = [
    join(binDir, "todo"),
    join(binDir, "todo-server"),
    join(binDir, "libtodo-sqlite3.dylib"),
  ];
  const missingBins = requiredBins.filter((p) => !existsSync(p));
  if (missingBins.length > 0) {
    checks.push({
      id: "compiled-server-and-cli",
      status: opts.offlineAuthoring ? "warn" : "fail",
      detail: opts.offlineAuthoring
        ? `Offline authoring mode: compiled binaries absent in ${binDir}`
        : `Missing compiled binaries in ${binDir} (run pnpm compile or pass --bin-dir)`,
      data: { binDir, missingBins },
    });
  } else {
    checks.push({
      id: "compiled-server-and-cli",
      status: "pass",
      detail: `Found compiled todo, todo-server, and libtodo-sqlite3.dylib in ${binDir}`,
      data: {
        binDir,
        digests: {
          todo: sha256File(join(binDir, "todo")),
          server: sha256File(join(binDir, "todo-server")),
          engine: sha256File(join(binDir, "libtodo-sqlite3.dylib")),
        },
      },
    });
  }

  const ok = checks.every((c) => c.status !== "fail");
  const summary = {
    skill: "verify-electron",
    ok,
    offlineAuthoring: opts.offlineAuthoring,
    repoRoot,
    binDir,
    distDir,
    electronBin,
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
      `verify-electron doctor: ${ok ? "PASS" : "FAIL"} (${checks.length} checks)\n`,
    );
  }
  return ok ? 0 : 1;
}

try {
  process.exitCode = runDoctor(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`verify-electron doctor error: ${message}\n`);
  process.exitCode = 1;
}
