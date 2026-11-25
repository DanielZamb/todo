#!/usr/bin/env bun

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const EXPECTED_TLA_JAR_SHA256 =
  "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";
const MIN_JAVA_MAJOR = 11;

type CheckStatus = "pass" | "fail" | "warn";

interface CheckRecord {
  readonly id: string;
  readonly status: CheckStatus;
  readonly detail: string;
  readonly data?: Record<string, unknown>;
}

function usage(): string {
  return [
    "Usage: doctor.ts [--tla-jar <path>] [--offline-authoring] [--json] [--help]",
    "",
    "Read-only, offline, lease-free prerequisite check for verify-formal-surfaces.",
    "",
    "Options:",
    "  --tla-jar <path>      Path to tla2tools-1.7.4.jar (defaults to $TLA2TOOLS_JAR)",
    "  --offline-authoring   Warn instead of failing if formal/*/check.ts is pending L2 merge",
    "  --json                Emit machine-readable JSON summary",
    "  --help                Show this help and exit 0",
  ].join("\n");
}

function parseArgs(argv: readonly string[]) {
  let tlaJar: string | undefined;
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
    } else if (arg === "--tla-jar") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("--tla-jar requires a file path argument");
      }
      tlaJar = next;
      i += 1;
    } else if (arg?.startsWith("--tla-jar=")) {
      tlaJar = arg.slice("--tla-jar=".length);
    } else {
      throw new Error(`Unknown argument: ${String(arg)}`);
    }
  }
  return { tlaJar, offlineAuthoring, json, help };
}

function resolveRepoRoot(): string {
  return realpathSync(
    execFileSync("/usr/bin/git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      timeout: 5_000,
    }).trim(),
  );
}

function parseJavaMajor(output: string): number | null {
  const match = /version\s+"(\d+)(?:\.(\d+))?/u.exec(output);
  if (!match) return null;
  const first = Number(match[1]);
  const second = match[2] ? Number(match[2]) : 0;
  return first === 1 ? second : first;
}

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function runDoctor(argv: readonly string[]): number {
  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }

  const repoRoot = resolveRepoRoot();
  const checks: CheckRecord[] = [];

  // 1. Bun version
  const bunVer = execFileSync(process.execPath, ["--version"], {
    encoding: "utf8",
    timeout: 5_000,
  }).trim();
  checks.push({
    id: "bun-runtime",
    status: bunVer.length > 0 ? "pass" : "fail",
    detail: `Bun ${bunVer}`,
    data: { version: bunVer },
  });

  // 2. Java runtime (/usr/bin/java >= 11)
  const javaBin = "/usr/bin/java";
  if (!existsSync(javaBin)) {
    checks.push({
      id: "java-runtime",
      status: "fail",
      detail: `Missing Java binary at ${javaBin}`,
      data: { javaBin },
    });
  } else {
    const javaRun = spawnSync(javaBin, ["-version"], {
      encoding: "utf8",
      timeout: 5_000,
    });
    const combined = `${javaRun.stdout ?? ""}\n${javaRun.stderr ?? ""}`.trim();
    const major = parseJavaMajor(combined);
    const ok =
      javaRun.status === 0 && major !== null && major >= MIN_JAVA_MAJOR;
    checks.push({
      id: "java-runtime",
      status: ok ? "pass" : "fail",
      detail: ok
        ? `Java major=${String(major)} ready (${combined.split("\n")[0] ?? ""})`
        : `Java >= ${MIN_JAVA_MAJOR} required; got exit ${String(javaRun.status)}: ${combined}`,
      data: { javaBin, major, rawFirstLine: combined.split("\n")[0] ?? null },
    });
  }

  // 3. tla2tools-1.7.4.jar existence & SHA-256
  const rawJar = opts.tlaJar ?? process.env.TLA2TOOLS_JAR;
  if (!rawJar) {
    checks.push({
      id: "tla2tools-jar",
      status: "fail",
      detail:
        "Provide --tla-jar <path> or export TLA2TOOLS_JAR pointing to tla2tools-1.7.4.jar",
      data: { expectedSha256: EXPECTED_TLA_JAR_SHA256 },
    });
  } else {
    const resolvedJar = resolve(repoRoot, rawJar);
    if (!existsSync(resolvedJar) || !statSync(resolvedJar).isFile()) {
      checks.push({
        id: "tla2tools-jar",
        status: "fail",
        detail: `tla2tools jar not found or not a file: ${resolvedJar}`,
        data: { resolvedJar, expectedSha256: EXPECTED_TLA_JAR_SHA256 },
      });
    } else {
      const actualSha = sha256File(resolvedJar);
      const matches = actualSha === EXPECTED_TLA_JAR_SHA256;
      checks.push({
        id: "tla2tools-jar",
        status: matches ? "pass" : "fail",
        detail: matches
          ? `tla2tools-1.7.4.jar verified (SHA-256 ${actualSha})`
          : `tla2tools jar SHA-256 mismatch: got ${actualSha}, expected ${EXPECTED_TLA_JAR_SHA256}`,
        data: {
          resolvedJar,
          sha256: actualSha,
          expectedSha256: EXPECTED_TLA_JAR_SHA256,
        },
      });
    }
  }

  // 4. Formal check entry points (W1 client-sync + W2 search-order)
  const modelEntries = [
    { id: "client-sync", path: "formal/client-sync/check.ts" },
    { id: "search-order", path: "formal/search-order/check.ts" },
  ] as const;
  const missingModels = modelEntries.filter(
    (entry) => !existsSync(join(repoRoot, entry.path)),
  );
  checks.push({
    id: "formal-entrypoints",
    status:
      missingModels.length === 0
        ? "pass"
        : opts.offlineAuthoring
          ? "warn"
          : "fail",
    detail:
      missingModels.length === 0
        ? "Found formal/client-sync/check.ts and formal/search-order/check.ts"
        : opts.offlineAuthoring
          ? `Offline authoring mode: pending L2 merge of ${missingModels.map((m) => m.path).join(", ")}`
          : `Missing formal check script(s): ${missingModels.map((m) => m.path).join(", ")}`,
    data: {
      pendingMerge: missingModels.length > 0,
      missingModels: missingModels.map((m) => m.path),
    },
  });

  // 5. Mapped SURFACES implementation files
  const mappedSources = [
    "packages/client-core/src/profile-sync.ts",
    "packages/client-core/src/profile-store.ts",
    "packages/client-core/src/intents.ts",
    "packages/client-core/src/query/task-query.ts",
    "apps/electron/src/search/use-search-results.ts",
  ];
  const missingSources = mappedSources.filter(
    (rel) => !existsSync(join(repoRoot, rel)),
  );
  checks.push({
    id: "surfaces-mapped-sources",
    status: missingSources.length === 0 ? "pass" : "fail",
    detail:
      missingSources.length === 0
        ? "All 5 mapped SURFACES client-core/electron source modules present"
        : `Missing mapped source module(s): ${missingSources.join(", ")}`,
    data: { mappedSources, missingSources },
  });

  const ok = checks.every((c) => c.status !== "fail");
  const summary = {
    skill: "verify-formal-surfaces",
    ok,
    offlineAuthoring: opts.offlineAuthoring,
    repoRoot,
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
      `verify-formal-surfaces doctor: ${ok ? "PASS" : "FAIL"} (${checks.length} checks)\n`,
    );
  }
  return ok ? 0 : 1;
}

try {
  process.exitCode = runDoctor(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`verify-formal-surfaces doctor error: ${message}\n`);
  process.exitCode = 1;
}
