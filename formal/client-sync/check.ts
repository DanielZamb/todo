import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, relative, resolve } from "node:path";

const EXPECTED_JAR_SHA256 =
  "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";

const EXPECTED_SOURCE_FILES = [
  "packages/client-core/src/client.ts",
  "packages/client-core/src/profile-sync.ts",
  "packages/client-core/src/profile-store.ts",
  "packages/client-core/src/intents.ts",
  "packages/client-core/src/patch-feed.ts",
  "packages/client-core/src/query/task-query.ts",
] as const;

type CliArgs = {
  readonly tlaJar: string;
  readonly evidenceDir: string;
};

type TlcMetrics = {
  readonly statesGenerated: number | null;
  readonly distinctStates: number | null;
  readonly statesLeftOnQueue: number | null;
  readonly depth: number | null;
  readonly completedNoError: boolean;
  readonly violated: string | null;
};

type TlcRunReceipt = {
  readonly label: string;
  readonly exitCode: number;
  readonly timedOut: boolean;
  readonly durationMs: number;
  readonly stdoutLog: string;
  readonly stdoutSha256: string;
  readonly stderrLog: string;
  readonly stderrSha256: string;
  readonly metrics: TlcMetrics;
};

type MutantSpec = {
  readonly name: string;
  readonly description: string;
  readonly target: string;
  readonly replacement: string;
  readonly expectedViolation: string;
};

const MUTANTS: readonly MutantSpec[] = [
  {
    name: "covers-drop-generation",
    description:
      "Drop through.gen = pos.gen check from Covers so stale-generation confirmed writes settle on a newer generation",
    target:
      "Covers(through, pos) == through.gen = pos.gen /\\ through.seq >= pos.seq",
    replacement: "Covers(through, pos) == through.seq >= pos.seq",
    expectedViolation: "SettledCoveredBySnapshot",
  },
  {
    name: "transfer-drop-db-profile",
    description:
      "Weaken PreserveCarry to check only credential equality, allowing confirmed intents to cross databaseIdentity or profile boundaries",
    target:
      "dstDeclDb /= NoDb /\\ dstDeclDb = srcDeclDb /\\ dstCred = srcCred /\\ dstProf = srcProf",
    replacement: "dstCred = srcCred",
    expectedViolation: "NoCrossProfileOrDatabaseCarry",
  },
  {
    name: "stale-epoch-publish",
    description:
      "Allow an aborted-epoch async prepare callback (StalePrepareDeliver) to publish without checking signal.aborted",
    target: [
      "StalePrepareDeliver ==",
      "  /\\ stalePrepare",
      "  /\\ stalePrepare' = FALSE",
      "  /\\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,",
      "               activeEpoch, nextEpoch, pendingReconnect, credRejected,",
      "               sync, queryCut, nextIntent,",
      "               intents, staleEpochPublished, monotonicViolated, patchWithoutBootstrap,",
      "               staleScopeCommitted, staleQueryPublished>>",
    ].join("\n"),
    replacement: [
      "StalePrepareDeliver ==",
      "  /\\ stalePrepare",
      "  /\\ stalePrepare' = FALSE",
      "  /\\ staleEpochPublished' = TRUE",
      "  /\\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,",
      "               activeEpoch, nextEpoch, pendingReconnect, credRejected,",
      "               sync, queryCut, nextIntent,",
      "               intents, monotonicViolated, patchWithoutBootstrap,",
      "               staleScopeCommitted, staleQueryPublished>>",
    ].join("\n"),
    expectedViolation: "NoStaleEpochPublish",
  },
  {
    name: "scope-changed-no-clear",
    description:
      "Skip ClearIntents on scope_changed Reset so in-flight intents leak into probing/profile reselection",
    target: [
      "     /\\ IF isScopeChanged THEN",
      '          intents\' = ClearIntents(intents, sync.epoch, "stale_scope", sync.transferring)',
      "        ELSE",
      "          intents' = CloseScopeIntents(intents, sync.epoch)",
    ].join("\n"),
    replacement: "     /\\ intents' = CloseScopeIntents(intents, sync.epoch)",
    expectedViolation: "NoStaleScopeLeak",
  },
];

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function parseArgs(argv: readonly string[], repoRoot: string): CliArgs {
  let tlaJar = process.env.TLA2TOOLS_JAR ?? "";
  let evidenceDir = "";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg === "--tla-jar") {
      const value = argv[i + 1];
      if (!value) throw new Error("Missing value for --tla-jar");
      tlaJar = value;
      i += 1;
    } else if (arg.startsWith("--tla-jar=")) {
      tlaJar = arg.slice("--tla-jar=".length);
    } else if (arg === "--evidence-dir") {
      const value = argv[i + 1];
      if (!value) throw new Error("Missing value for --evidence-dir");
      evidenceDir = value;
      i += 1;
    } else if (arg.startsWith("--evidence-dir=")) {
      evidenceDir = arg.slice("--evidence-dir=".length);
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: bun formal/client-sync/check.ts [--tla-jar <path>] [--evidence-dir <dir>]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (!tlaJar) {
    throw new Error(
      "Missing TLA2 tools jar: pass --tla-jar <path> or set TLA2TOOLS_JAR.",
    );
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const resolvedEvidence = evidenceDir
    ? resolve(repoRoot, evidenceDir)
    : join(repoRoot, ".scratch", "evidence", `client-sync-${stamp}`);

  return {
    tlaJar: resolve(repoRoot, tlaJar),
    evidenceDir: resolvedEvidence,
  };
}

function resolveJavaBinary(): string {
  if (existsSync("/usr/bin/java")) {
    return "/usr/bin/java";
  }
  const found = Bun.which("java");
  if (!found) {
    throw new Error("Java runtime not found at /usr/bin/java or on PATH.");
  }
  return found;
}

function verifyMappedSources(
  repoRoot: string,
  mappingPath: string,
): Record<string, string> {
  const mappingText = readFileSync(mappingPath, "utf8");
  const recorded = new Map<string, string>();
  const rowPattern =
    /^\|\s*`(packages\/client-core\/src\/[^`]+)`\s*\|\s*`([0-9a-f]{64})`\s*\|/gm;
  for (const match of mappingText.matchAll(rowPattern)) {
    const filePath = match[1];
    const digest = match[2];
    if (filePath && digest) {
      recorded.set(filePath, digest);
    }
  }

  for (const expected of EXPECTED_SOURCE_FILES) {
    if (!recorded.has(expected)) {
      throw new Error(
        `MAPPING.md is missing SHA-256 entry for mapped source file: ${expected}`,
      );
    }
  }
  if (recorded.size !== EXPECTED_SOURCE_FILES.length) {
    throw new Error(
      `MAPPING.md source table count mismatch: expected ${EXPECTED_SOURCE_FILES.length}, got ${recorded.size}`,
    );
  }

  const verified: Record<string, string> = {};
  for (const [relPath, expectedHash] of recorded) {
    const fullPath = join(repoRoot, relPath);
    if (!existsSync(fullPath)) {
      throw new Error(`Mapped source file missing: ${relPath}`);
    }
    const actualHash = sha256File(fullPath);
    if (actualHash !== expectedHash) {
      throw new Error(
        `Source drift detected for ${relPath}: MAPPING.md=${expectedHash}, actual=${actualHash}`,
      );
    }
    verified[relPath] = actualHash;
  }
  return verified;
}

function parseTlcMetrics(stdout: string, stderr: string): TlcMetrics {
  const combined = `${stdout}\n${stderr}`;
  const stateMatch =
    /(\d+)\s+states generated,\s+(\d+)\s+distinct states found,\s+(\d+)\s+states left on queue\./.exec(
      combined,
    );
  const depthMatch =
    /The depth of the complete state graph search is (\d+)\./.exec(combined);
  const invMatch = /Error:\s+Invariant\s+(\S+)\s+is violated\./.exec(combined);
  const propMatch = /Error:\s+Temporal properties were violated\./.exec(
    combined,
  );
  const deadlockMatch = /Error:\s+Deadlock reached\./.exec(combined);

  return {
    statesGenerated: stateMatch?.[1] ? Number(stateMatch[1]) : null,
    distinctStates: stateMatch?.[2] ? Number(stateMatch[2]) : null,
    statesLeftOnQueue: stateMatch?.[3] ? Number(stateMatch[3]) : null,
    depth: depthMatch?.[1] ? Number(depthMatch[1]) : null,
    completedNoError: combined.includes(
      "Model checking completed. No error has been found.",
    ),
    violated:
      invMatch?.[1] ??
      (propMatch ? "TemporalProperties" : deadlockMatch ? "Deadlock" : null),
  };
}

async function runTlc(options: {
  readonly label: string;
  readonly javaBin: string;
  readonly tlaJar: string;
  readonly tlaPath: string;
  readonly cfgPath: string;
  readonly evidenceDir: string;
  readonly timeoutMs?: number;
}): Promise<TlcRunReceipt> {
  const {
    label,
    javaBin,
    tlaJar,
    tlaPath,
    cfgPath,
    evidenceDir,
    timeoutMs = 600_000,
  } = options;
  const metaDir = join(evidenceDir, `meta-${label}`);
  mkdirSync(metaDir, { recursive: true });

  const start = performance.now();
  const proc = Bun.spawn(
    [
      javaBin,
      "-Xmx2G",
      "-cp",
      tlaJar,
      "tlc2.TLC",
      "-workers",
      "1",
      "-fp",
      "17",
      "-seed",
      "1",
      "-fpmem",
      "0.5",
      "-cleanup",
      "-metadir",
      metaDir,
      "-config",
      cfgPath,
      tlaPath,
    ],
    {
      cwd: evidenceDir,
      stdout: "pipe",
      stderr: "pipe",
    },
  );

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
  }, timeoutMs);

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]).finally(() => clearTimeout(timer));

  const durationMs = Math.round(performance.now() - start);
  const stdoutPath = join(evidenceDir, `${label}.stdout.log`);
  const stderrPath = join(evidenceDir, `${label}.stderr.log`);
  writeFileSync(stdoutPath, stdout, "utf8");
  writeFileSync(stderrPath, stderr, "utf8");

  return {
    label,
    exitCode,
    timedOut,
    durationMs,
    stdoutLog: basename(stdoutPath),
    stdoutSha256: sha256Text(stdout),
    stderrLog: basename(stderrPath),
    stderrSha256: sha256Text(stderr),
    metrics: parseTlcMetrics(stdout, stderr),
  };
}

function assertCleanRun(run: TlcRunReceipt): void {
  if (run.timedOut) {
    throw new Error(`${run.label}: TLC timed out`);
  }
  if (run.exitCode !== 0) {
    throw new Error(
      `${run.label}: TLC exited with ${run.exitCode} (violated=${run.metrics.violated ?? "none"})`,
    );
  }
  if (!run.metrics.completedNoError) {
    throw new Error(
      `${run.label}: TLC stdout missing 'Model checking completed. No error has been found.'`,
    );
  }
  if (run.metrics.statesLeftOnQueue !== 0) {
    throw new Error(
      `${run.label}: expected 0 states left on queue, got ${String(run.metrics.statesLeftOnQueue)}`,
    );
  }
}

async function main(): Promise<void> {
  const formalDir = import.meta.dirname;
  const repoRoot = resolve(formalDir, "../..");
  const args = parseArgs(Bun.argv.slice(2), repoRoot);

  if (!existsSync(args.tlaJar) || !statSync(args.tlaJar).isFile()) {
    throw new Error("Configured TLA2 tools jar does not exist.");
  }
  const actualJarSha = sha256File(args.tlaJar);
  if (actualJarSha !== EXPECTED_JAR_SHA256) {
    throw new Error(
      `TLA2 tools jar SHA-256 mismatch: expected ${EXPECTED_JAR_SHA256}, got ${actualJarSha}`,
    );
  }

  const tlaPath = join(formalDir, "ClientSync.tla");
  const cfgPath = join(formalDir, "ClientSync.cfg");
  const mappingPath = join(formalDir, "MAPPING.md");
  const checkPath = join(formalDir, "check.ts");

  const verifiedSources = verifyMappedSources(repoRoot, mappingPath);
  const javaBin = resolveJavaBinary();

  mkdirSync(args.evidenceDir, { recursive: true });

  const initialTlaSha = sha256File(tlaPath);
  const initialCfgSha = sha256File(cfgPath);
  const mappingSha = sha256File(mappingPath);
  const checkSha = sha256File(checkPath);

  const cleanRun = await runTlc({
    label: "clean",
    javaBin,
    tlaJar: args.tlaJar,
    tlaPath,
    cfgPath,
    evidenceDir: args.evidenceDir,
  });
  assertCleanRun(cleanRun);

  const originalTlaText = readFileSync(tlaPath, "utf8");
  const originalCfgText = readFileSync(cfgPath, "utf8");

  const mutantResults: Array<{
    readonly name: string;
    readonly description: string;
    readonly expectedViolation: string;
    readonly caught: boolean;
    readonly run: TlcRunReceipt;
  }> = [];

  for (const mutant of MUTANTS) {
    if (!originalTlaText.includes(mutant.target)) {
      throw new Error(
        `Mutant ${mutant.name}: target pattern not found in ClientSync.tla`,
      );
    }
    const occurrences = originalTlaText.split(mutant.target).length - 1;
    if (occurrences !== 1) {
      throw new Error(
        `Mutant ${mutant.name}: expected 1 target occurrence, found ${occurrences}`,
      );
    }
    const mutatedTla = originalTlaText.replace(
      mutant.target,
      mutant.replacement,
    );
    if (mutatedTla === originalTlaText) {
      throw new Error(`Mutant ${mutant.name}: replacement produced no change`);
    }

    const mutantDir = join(args.evidenceDir, "mutants", mutant.name);
    mkdirSync(mutantDir, { recursive: true });
    const mutantTlaPath = join(mutantDir, "ClientSync.tla");
    const mutantCfgPath = join(mutantDir, "ClientSync.cfg");
    writeFileSync(mutantTlaPath, mutatedTla, "utf8");
    writeFileSync(mutantCfgPath, originalCfgText, "utf8");

    const run = await runTlc({
      label: `mutant-${mutant.name}`,
      javaBin,
      tlaJar: args.tlaJar,
      tlaPath: mutantTlaPath,
      cfgPath: mutantCfgPath,
      evidenceDir: args.evidenceDir,
    });

    const caught =
      !run.timedOut &&
      run.exitCode !== 0 &&
      run.metrics.violated === mutant.expectedViolation;

    mutantResults.push({
      name: mutant.name,
      description: mutant.description,
      expectedViolation: mutant.expectedViolation,
      caught,
      run,
    });

    if (!caught) {
      throw new Error(
        `Mutant ${mutant.name} was not caught as expected (exitCode=${run.exitCode}, expected=${mutant.expectedViolation}, actual=${run.metrics.violated ?? "none"})`,
      );
    }
  }

  if (
    sha256File(tlaPath) !== initialTlaSha ||
    sha256File(cfgPath) !== initialCfgSha
  ) {
    throw new Error(
      "Tracked ClientSync.tla or ClientSync.cfg changed during mutant check",
    );
  }

  const cleanRerun = await runTlc({
    label: "clean-rerun",
    javaBin,
    tlaJar: args.tlaJar,
    tlaPath,
    cfgPath,
    evidenceDir: args.evidenceDir,
  });
  assertCleanRun(cleanRerun);

  if (
    cleanRerun.metrics.statesGenerated !== cleanRun.metrics.statesGenerated ||
    cleanRerun.metrics.distinctStates !== cleanRun.metrics.distinctStates ||
    cleanRerun.metrics.depth !== cleanRun.metrics.depth
  ) {
    throw new Error(
      "Restored clean rerun metrics diverged from initial clean run",
    );
  }

  const evidenceRel = relative(repoRoot, args.evidenceDir);
  const resultPayload = {
    kind: "formal-result",
    model: "client-sync",
    status: "pass",
    timestamp: new Date().toISOString(),
    tlcFlags: ["-workers", "1", "-fp", "17", "-seed", "1", "-fpmem", "0.5"],
    tlaJarSha256: actualJarSha,
    evidenceDir: evidenceRel,
    modelFiles: {
      "formal/client-sync/ClientSync.tla": initialTlaSha,
      "formal/client-sync/ClientSync.cfg": initialCfgSha,
      "formal/client-sync/MAPPING.md": mappingSha,
      "formal/client-sync/check.ts": checkSha,
    },
    sourceFiles: verifiedSources,
    clean: cleanRun,
    mutants: mutantResults,
    cleanRerun,
  };

  const resultPath = join(args.evidenceDir, "result.json");
  const resultJson = `${JSON.stringify(resultPayload, null, 2)}\n`;
  writeFileSync(resultPath, resultJson, "utf8");
  const resultSha256 = sha256Text(resultJson);

  const summaryLine = {
    kind: "formal-result",
    model: "client-sync",
    status: "pass",
    evidenceDir: evidenceRel,
    resultSha256,
    statesGenerated: cleanRun.metrics.statesGenerated,
    distinctStates: cleanRun.metrics.distinctStates,
    statesLeftOnQueue: cleanRun.metrics.statesLeftOnQueue,
    depth: cleanRun.metrics.depth,
    mutantsCaught: mutantResults.length,
    mutantsTotal: mutantResults.length,
  };
  console.log(JSON.stringify(summaryLine));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.log(
    JSON.stringify({
      kind: "formal-result",
      model: "client-sync",
      status: "fail",
      error: message,
    }),
  );
  process.exit(1);
});
