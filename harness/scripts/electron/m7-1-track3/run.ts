import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, normalize, resolve } from "node:path";
import type { Schema } from "effect";
import type { Evidence } from "../../../ledger/inventory.ts";
import { readRows } from "../../../ledger/inventory.ts";
import {
  type ElectronSession,
  electronDriver,
} from "../../../src/electron/driver.ts";
import type { Scenario } from "../../../src/scenario.ts";
import {
  runScenario,
  type ScenarioDriver,
  type ScenarioResult,
} from "../../../src/scenario-runner.ts";
import {
  buildTrack3EvidenceFragment,
  buildTrack3Report,
  formatTrack3EvidenceJson,
  type Track3EvidenceBuildResult,
  type Track3Report,
} from "./evidence.ts";
import {
  auditElectronParityPartition,
  type Track3BatchId,
} from "./partition.ts";
import { buildAllTrack3Scenarios, TRACK3_BATCHES } from "./scenarios.ts";

export const FORBIDDEN_TRACK3_PORTS: ReadonlySet<number> = new Set([
  4310, 14310,
]);

export type Track3RunConfig = {
  readonly scratchHome: string;
  readonly port: number;
  readonly outDir?: string | undefined;
};

export type Track3CliOptions = {
  readonly action: "audit" | "dry-run";
  readonly batches: readonly Track3BatchId[];
  readonly outDir?: string | undefined;
};

function hasProtectedTodoFolder(candidatePath: string): boolean {
  const segments = normalize(candidatePath).split("/");
  return segments.some(
    (segment) => segment === ".todo" || segment.startsWith(".todo-cli"),
  );
}

/** Refuses live/lease ports `4310` / `14310` and protected `.todo` / `.todo-cli` paths. */
export function validateTrack3Config(config: Track3RunConfig): Track3RunConfig {
  if (
    !Number.isInteger(config.port) ||
    config.port < 0 ||
    config.port > 65535
  ) {
    throw new Error(`Invalid Track 3 port: ${String(config.port)}`);
  }
  if (FORBIDDEN_TRACK3_PORTS.has(config.port)) {
    throw new Error(
      `Refusing forbidden live/lease port ${config.port} for M7-1 Track 3.`,
    );
  }
  for (const [label, pathValue] of [
    ["scratchHome", config.scratchHome],
    ["outDir", config.outDir],
  ] as const) {
    if (
      pathValue !== undefined &&
      (!isAbsolute(pathValue) || pathValue.includes("\0"))
    ) {
      throw new Error(
        `Track 3 ${label} must be an absolute path: ${pathValue}`,
      );
    }
  }
  if (hasProtectedTodoFolder(config.scratchHome)) {
    throw new Error(
      `Refusing Track 3 scratchHome referencing protected Todo folder: ${config.scratchHome}`,
    );
  }
  return config;
}

/** Parses offline Track 3 CLI flags (`--audit`, `--dry-run`, `--batch`, `--out`). */
export function parseTrack3CliArgs(argv: readonly string[]): Track3CliOptions {
  let action: Track3CliOptions["action"] = "audit";
  let batches: readonly Track3BatchId[] = TRACK3_BATCHES.map((b) => b.id);
  let outDir: string | undefined;
  const validBatches = new Set<string>(TRACK3_BATCHES.map((b) => b.id));

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) continue;
    if (arg === "--audit") {
      action = "audit";
    } else if (arg === "--dry-run") {
      action = "dry-run";
    } else if (arg === "--batch") {
      const next = argv[i + 1];
      if (!next) throw new Error("--batch requires a comma-separated value.");
      i += 1;
      const requested = next
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
      if (requested.length === 0) {
        throw new Error("--batch must name at least one Track 3 batch.");
      }
      for (const id of requested) {
        if (!validBatches.has(id)) {
          throw new Error(`Unknown Track 3 batch id: ${id}`);
        }
      }
      batches = requested as Track3BatchId[];
    } else if (arg === "--out") {
      const next = argv[i + 1];
      if (!next) throw new Error("--out requires a directory path.");
      i += 1;
      outDir = resolve(next);
    } else {
      throw new Error(`Unknown Track 3 option: ${arg}`);
    }
  }
  return { action, batches, ...(outDir !== undefined ? { outDir } : {}) };
}

export type Track3CustomStepHandler = (
  input: Schema.Json,
  session: ElectronSession,
  signal: AbortSignal,
) => Promise<Schema.Json>;

export function createTrack3Driver(options?: {
  readonly waitMs?: number | undefined;
  readonly handleCustomStep?: Track3CustomStepHandler | undefined;
}): ScenarioDriver<ElectronSession> {
  const baseDriver = electronDriver(options?.waitMs ?? 6_000);
  return async (context) => {
    const raw = context.input;
    const kind =
      raw && typeof raw === "object" && "kind" in raw
        ? (raw as { readonly kind: unknown }).kind
        : undefined;
    if (
      typeof kind === "string" &&
      kind.startsWith("assert-") &&
      options?.handleCustomStep
    ) {
      return await options.handleCustomStep(
        raw,
        context.session,
        context.signal,
      );
    }
    if (typeof kind === "string" && kind.startsWith("assert-")) {
      return raw;
    }
    return await baseDriver(context);
  };
}

export type Track3BatchResult = {
  readonly batchId: Track3BatchId;
  readonly title: string;
  readonly result: ScenarioResult;
};

/** Executes selected Track 3 Bucket B batched scenarios sequentially via caller-supplied sessions. */
export async function runTrack3BatchSuite(
  scenarios: ReadonlyMap<Track3BatchId, Scenario>,
  options: {
    readonly batchIds?: readonly Track3BatchId[] | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly withSession: <A>(
      use: (session: ElectronSession) => Promise<A>,
      signal: AbortSignal,
    ) => Promise<A>;
    readonly driver: ScenarioDriver<ElectronSession>;
  },
): Promise<readonly Track3BatchResult[]> {
  const selected = new Set(options.batchIds ?? TRACK3_BATCHES.map((b) => b.id));
  const results: Track3BatchResult[] = [];
  for (const batch of TRACK3_BATCHES) {
    if (!selected.has(batch.id)) continue;
    const scenario = scenarios.get(batch.id);
    if (!scenario) continue;
    const result = await runScenario(scenario, {
      withSession: options.withSession,
      drivers: { electron: options.driver },
      ...(options.signal ? { signal: options.signal } : {}),
    });
    results.push({ batchId: batch.id, title: batch.title, result });
  }
  if (results.length === 0) {
    throw new Error("Expected at least one Track 3 batch scenario to run.");
  }
  return results;
}

/** Atomically writes `track3-evidence.json` and `track3-report.json` (`0600`, `wx`) without overwriting. */
export function writeTrack3EvidenceArtifacts(
  outDir: string,
  artifact: {
    readonly evidenceResult: Track3EvidenceBuildResult;
    readonly report: Track3Report;
  },
): { readonly evidencePath: string; readonly reportPath: string } {
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const evidencePath = join(outDir, "track3-evidence.json");
  const reportPath = join(outDir, "track3-report.json");
  for (const path of [evidencePath, reportPath]) {
    if (existsSync(path)) {
      throw new Error(`Refusing to overwrite Track 3 artifact: ${path}`);
    }
  }
  writeFileSync(
    evidencePath,
    formatTrack3EvidenceJson(artifact.evidenceResult.entries),
    { flag: "wx", mode: 0o600 },
  );
  writeFileSync(reportPath, `${JSON.stringify(artifact.report, null, 2)}\n`, {
    flag: "wx",
    mode: 0o600,
  });
  return { evidencePath, reportPath };
}

if (import.meta.main) {
  const opts = parseTrack3CliArgs(process.argv.slice(2));
  const ledgerDir = new URL("../../../ledger/", import.meta.url);
  const electronRows = readRows(
    readFileSync(new URL("data/electron.tsv", ledgerDir), "utf8"),
    "electron.tsv",
  );
  const existingEvidence = JSON.parse(
    readFileSync(new URL("evidence.json", ledgerDir), "utf8"),
  ) as Record<string, Evidence>;
  const audit = auditElectronParityPartition(electronRows, existingEvidence);
  const scenarios = buildAllTrack3Scenarios();
  const evidenceResult = buildTrack3EvidenceFragment({
    electronRows,
    receipts: [],
  });
  const report = buildTrack3Report({
    mode: opts.action,
    audit,
    evidenceResult,
    batches: opts.batches,
  });
  if (opts.outDir !== undefined) {
    writeTrack3EvidenceArtifacts(opts.outDir, { evidenceResult, report });
  }
  process.stdout.write(
    `${JSON.stringify({
      ...report,
      decodedScenarios: [...scenarios.keys()],
    })}\n`,
  );
}
