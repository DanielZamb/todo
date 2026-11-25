import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const EXPECTED_TLA_JAR_SHA256 =
  "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";

type CliArgs = {
  readonly tlaJar: string;
  readonly evidenceDir: string;
};

type TlcStageSpec = {
  readonly label: string;
  readonly kind: "clean" | "mutant";
  readonly mutantConstant?: string;
  readonly live: boolean;
  readonly expectedExit: number;
  readonly expectedPattern: RegExp;
  readonly invariantOverride?: readonly string[];
  readonly cfgOverrides?: Readonly<Record<string, string>>;
};

type TlcStageResult = {
  readonly label: string;
  readonly kind: "clean" | "mutant";
  readonly mutantConstant: string | null;
  readonly exit: number | null;
  readonly durationMs: number;
  readonly statesGenerated: number | null;
  readonly distinctStates: number | null;
  readonly queueLeft: number | null;
  readonly searchDepth: number | null;
  readonly counterexampleStates: number | null;
  readonly matchedExpectation: boolean;
};

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function timestampSlug(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
}

function parseArgs(argv: readonly string[], root: string): CliArgs {
  let tlaJar = process.env.TLA2TOOLS_JAR ?? "";
  let evidenceDir = "";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg === "--tla-jar") {
      const value = argv[++i];
      if (!value) throw new Error("Missing value for --tla-jar");
      tlaJar = value;
    } else if (arg.startsWith("--tla-jar=")) {
      tlaJar = arg.slice("--tla-jar=".length);
    } else if (arg === "--evidence-dir") {
      const value = argv[++i];
      if (!value) throw new Error("Missing value for --evidence-dir");
      evidenceDir = value;
    } else if (arg.startsWith("--evidence-dir=")) {
      evidenceDir = arg.slice("--evidence-dir=".length);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (!tlaJar) {
    throw new Error(
      "Missing TLA2TOOLS_JAR. Pass --tla-jar <path> or set TLA2TOOLS_JAR.",
    );
  }

  const resolvedEvidence = evidenceDir
    ? resolve(root, evidenceDir)
    : join(root, ".scratch", "evidence", `search-order-${timestampSlug()}`);

  return {
    tlaJar: resolve(tlaJar),
    evidenceDir: resolvedEvidence,
  };
}

function resolveJavaBinary(): string {
  if (existsSync("/usr/bin/java")) return "/usr/bin/java";
  const detected = Bun.which("java");
  if (!detected) throw new Error("Could not find java executable on PATH.");
  return detected;
}

function parseMappedFileHashes(
  mappingPath: string,
): Array<{ readonly path: string; readonly expectedSha256: string }> {
  const text = readFileSync(mappingPath, "utf8");
  const entries: Array<{
    readonly path: string;
    readonly expectedSha256: string;
  }> = [];
  const rowPattern = /^\|\s*`([^`]+)`\s*\|\s*`([0-9a-f]{64})`\s*\|/gm;
  for (const match of text.matchAll(rowPattern)) {
    const filePath = match[1];
    const hash = match[2];
    if (filePath && hash) {
      entries.push({ path: filePath, expectedSha256: hash });
    }
  }
  return entries;
}

function runCommand(
  command: string,
  args: readonly string[],
  cwd: string,
  timeoutMs = 300_000,
): Promise<{
  readonly exit: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
}> {
  const started = performance.now();
  return new Promise((done, reject) => {
    const child = spawn(command, [...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => outChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => errChunks.push(chunk));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    const stop = () => child.kill("SIGTERM");
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    child.on("error", (err) => {
      clearTimeout(timer);
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
      reject(err);
    });
    child.on("close", (exit, signal) => {
      clearTimeout(timer);
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
      if (timedOut) {
        reject(new Error(`Command timed out after ${timeoutMs}ms: ${command}`));
        return;
      }
      done({
        exit,
        signal,
        stdout: Buffer.concat(outChunks).toString("utf8"),
        stderr: Buffer.concat(errChunks).toString("utf8"),
        durationMs: Math.round(performance.now() - started),
      });
    });
  });
}

function buildStageCfg(baseCfg: string, stage: TlcStageSpec): string {
  const overrides: Record<string, string> = {
    ...(stage.live ? {} : { EnableSettle: "FALSE" }),
    ...(stage.cfgOverrides ?? {}),
  };
  if (stage.mutantConstant) {
    overrides[stage.mutantConstant] = "TRUE";
  }

  const lines = baseCfg.split("\n");
  const out: string[] = [];
  let skipBlock = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "INVARIANTS" || trimmed === "PROPERTY") {
      skipBlock = false;
    }
    if (stage.invariantOverride && trimmed === "INVARIANTS") {
      out.push("INVARIANTS");
      for (const inv of stage.invariantOverride) out.push(`  ${inv}`);
      skipBlock = true;
      continue;
    }
    if (skipBlock) {
      if (
        trimmed === "" ||
        /^(?:CONSTANTS|SPECIFICATION|INVARIANTS|PROPERTY|CHECK_DEADLOCK)\b/.test(
          trimmed,
        )
      ) {
        skipBlock = false;
      } else {
        continue;
      }
    }
    if (!stage.live && trimmed === "PROPERTY") {
      skipBlock = true;
      continue;
    }
    if (!stage.live && trimmed === "SPECIFICATION FairSpec") {
      out.push("SPECIFICATION Spec");
      continue;
    }

    let replaced = false;
    for (const [key, val] of Object.entries(overrides)) {
      if (trimmed.startsWith(`${key} =`)) {
        out.push(`  ${key} = ${val}`);
        replaced = true;
        break;
      }
    }
    if (replaced) continue;

    out.push(line);
  }
  return out.join("\n");
}

function parseIntMaybe(raw: string | undefined): number | null {
  if (!raw) return null;
  return Number.parseInt(raw.replaceAll(",", ""), 10);
}

async function runTlcStage(
  stage: TlcStageSpec,
  javaBin: string,
  tlaJar: string,
  tlaSourcePath: string,
  baseCfgText: string,
  evidenceDir: string,
): Promise<TlcStageResult> {
  const stageDir = join(evidenceDir, `tlc-${stage.label}`);
  const statesDir = join(stageDir, "states");
  const tmpDir = join(stageDir, "tmp");
  mkdirSync(statesDir, { recursive: true });
  mkdirSync(tmpDir, { recursive: true });

  copyFileSync(tlaSourcePath, join(stageDir, "SearchOrder.tla"));
  const cfgText =
    stage.label === "clean" ? baseCfgText : buildStageCfg(baseCfgText, stage);
  writeFileSync(join(stageDir, "SearchOrder.cfg"), cfgText, "utf8");

  const args = [
    `-Djava.io.tmpdir=${tmpDir}`,
    "-Xmx2G",
    "-XX:+UseParallelGC",
    "-Dtlc2.tool.fp.FPSet.impl=tlc2.tool.fp.MemFPSet1",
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
    "-metadir",
    statesDir,
    "-config",
    "SearchOrder.cfg",
    "SearchOrder.tla",
  ];

  const res = await runCommand(javaBin, args, stageDir, 300_000);
  writeFileSync(join(evidenceDir, `${stage.label}.stdout`), res.stdout, "utf8");
  writeFileSync(join(evidenceDir, `${stage.label}.stderr`), res.stderr, "utf8");

  const countMatch = res.stdout.match(
    /([\d,]+) states generated, ([\d,]+) distinct states found, ([\d,]+) states left on queue\./,
  );
  const depthMatch = res.stdout.match(
    /The depth of the complete state graph search is (\d+)\./,
  );
  const stateMatches = [...res.stdout.matchAll(/^State (\d+):/gm)];
  const lastState = stateMatches.at(-1)?.[1];
  const counterexampleStates =
    lastState !== undefined ? Number.parseInt(lastState, 10) : null;

  assert.equal(
    res.exit,
    stage.expectedExit,
    `Stage ${stage.label} exited with ${res.exit}, expected ${stage.expectedExit}. See ${stage.label}.stdout`,
  );
  assert.match(
    res.stdout,
    stage.expectedPattern,
    `Stage ${stage.label} output did not match expected pattern ${stage.expectedPattern}`,
  );
  if (stage.kind === "clean") {
    assert.match(res.stdout, /0 states left on queue\./);
  }

  return {
    label: stage.label,
    kind: stage.kind,
    mutantConstant: stage.mutantConstant ?? null,
    exit: res.exit,
    durationMs: res.durationMs,
    statesGenerated: parseIntMaybe(countMatch?.[1]),
    distinctStates: parseIntMaybe(countMatch?.[2]),
    queueLeft: parseIntMaybe(countMatch?.[3]),
    searchDepth: depthMatch?.[1] ? Number.parseInt(depthMatch[1], 10) : null,
    counterexampleStates,
    matchedExpectation: true,
  };
}

async function main() {
  const formalDir = import.meta.dirname;
  const root = resolve(formalDir, "../..");
  const args = parseArgs(process.argv.slice(2), root);

  assert.ok(
    existsSync(args.tlaJar),
    `TLA tools jar not found at ${args.tlaJar}`,
  );
  const jarSha = sha256File(args.tlaJar);
  assert.equal(
    jarSha,
    EXPECTED_TLA_JAR_SHA256,
    `TLA tools jar SHA-256 mismatch: expected ${EXPECTED_TLA_JAR_SHA256}, got ${jarSha}`,
  );

  const javaBin = resolveJavaBinary();
  mkdirSync(args.evidenceDir, { recursive: true });

  const tlaPath = join(formalDir, "SearchOrder.tla");
  const cfgPath = join(formalDir, "SearchOrder.cfg");
  const mappingPath = join(formalDir, "MAPPING.md");
  const matcherPath = join(formalDir, "matcher-properties.ts");

  const tlaShaBefore = sha256File(tlaPath);
  const cfgShaBefore = sha256File(cfgPath);
  const baseCfgText = readFileSync(cfgPath, "utf8");

  const mappedEntries = parseMappedFileHashes(mappingPath);
  assert.ok(
    mappedEntries.length >= 16,
    `Expected at least 16 mapped source files in MAPPING.md, found ${mappedEntries.length}`,
  );
  const mappedVerification = mappedEntries.map((entry) => {
    const abs = join(root, entry.path);
    assert.ok(existsSync(abs), `Mapped source file missing: ${entry.path}`);
    const actualSha256 = sha256File(abs);
    assert.equal(
      actualSha256,
      entry.expectedSha256,
      `SHA-256 mismatch for mapped file ${entry.path}: MAPPING.md=${entry.expectedSha256} live=${actualSha256}`,
    );
    return {
      path: entry.path,
      sha256: actualSha256,
      matched: true,
    };
  });

  const stages: readonly TlcStageSpec[] = [
    {
      label: "clean",
      kind: "clean",
      live: true,
      expectedExit: 0,
      expectedPattern: /Model checking completed\. No error has been found\./,
    },
    {
      label: "clean-all-scopes",
      kind: "clean",
      live: false,
      expectedExit: 0,
      expectedPattern: /Model checking completed\. No error has been found\./,
      cfgOverrides: {
        Cuts: "{1, 2, 3, 4}",
        Views: "{1}",
        Specs: "{1, 2, 3}",
        Slots: "{1, 2}",
        MaxInFlight: "2",
      },
    },
    {
      label: "clean-views-outcomes",
      kind: "clean",
      live: false,
      expectedExit: 0,
      expectedPattern: /Model checking completed\. No error has been found\./,
      cfgOverrides: {
        Cuts: "{1, 2, 3}",
        Views: "{1, 2}",
        Specs: "{1, 2, 3}",
        Slots: "{1, 2}",
        MaxInFlight: "2",
      },
    },
    {
      label: "clean-three-slots",
      kind: "clean",
      live: false,
      expectedExit: 0,
      expectedPattern: /Model checking completed\. No error has been found\./,
      cfgOverrides: {
        Cuts: "{1, 2}",
        Views: "{1}",
        Specs: "{1, 2}",
        Slots: "{1, 2, 3}",
        MaxInFlight: "3",
      },
    },
    {
      label: "mutant-drop-publish-guard",
      kind: "mutant",
      mutantConstant: "MutantDropPublishGuard",
      live: false,
      expectedExit: 12,
      expectedPattern: /Invariant LatestPublication is violated\./,
      cfgOverrides: { Cuts: "{1, 2}", Views: "{1}", Specs: "{1, 2}" },
    },
    {
      label: "mutant-drop-view-current",
      kind: "mutant",
      mutantConstant: "MutantDropViewCurrentCheck",
      live: false,
      expectedExit: 12,
      expectedPattern: /Invariant ShowingIsCurrent is violated\./,
      cfgOverrides: { Cuts: "{1, 2}", Views: "{1}", Specs: "{1, 2}" },
    },
    {
      label: "mutant-drop-retain-scope-profile",
      kind: "mutant",
      mutantConstant: "MutantDropRetainScope",
      live: false,
      expectedExit: 12,
      expectedPattern: /Invariant RetainedScopeSafety is violated\./,
      cfgOverrides: { Cuts: "{1, 4}", Views: "{1}", Specs: "{1}" },
    },
    {
      label: "mutant-drop-retain-scope-gen",
      kind: "mutant",
      mutantConstant: "MutantDropRetainScope",
      live: false,
      expectedExit: 12,
      expectedPattern: /Invariant RetainedScopeSafety is violated\./,
      cfgOverrides: { Cuts: "{1, 3}", Views: "{1}", Specs: "{1}" },
    },
    {
      label: "mutant-drop-retain-scope-view",
      kind: "mutant",
      mutantConstant: "MutantDropRetainScope",
      live: false,
      expectedExit: 12,
      expectedPattern: /Invariant RetainedScopeSafety is violated\./,
      cfgOverrides: { Cuts: "{1}", Views: "{1, 2}", Specs: "{1}" },
    },
    {
      label: "mutant-too-broad-partial-rows",
      kind: "mutant",
      mutantConstant: "MutantTooBroadPartialRows",
      live: false,
      expectedExit: 12,
      expectedPattern: /Invariant TooBroadIsolation is violated\./,
      cfgOverrides: { Cuts: "{1, 2}", Views: "{1}", Specs: "{1, 2}" },
    },
    {
      label: "mutant-split-matches-snapshot",
      kind: "mutant",
      mutantConstant: "MutantSplitMatchesSnapshot",
      live: false,
      expectedExit: 12,
      expectedPattern: /Invariant OneSnapshot is violated\./,
      cfgOverrides: { Cuts: "{1, 2}", Views: "{1}", Specs: "{1}" },
    },
    {
      label: "mutant-break-progress",
      kind: "mutant",
      mutantConstant: "MutantBreakProgress",
      live: true,
      expectedExit: 13,
      expectedPattern: /Temporal properties were violated\./,
      cfgOverrides: {
        Cuts: "{1, 2}",
        Views: "{1}",
        Specs: "{1}",
        EnableSettle: "TRUE",
      },
    },
  ];

  const tlcResults: TlcStageResult[] = [];
  for (const stage of stages) {
    const result = await runTlcStage(
      stage,
      javaBin,
      args.tlaJar,
      tlaPath,
      baseCfgText,
      args.evidenceDir,
    );
    tlcResults.push(result);
  }

  assert.equal(
    sha256File(tlaPath),
    tlaShaBefore,
    "Tracked SearchOrder.tla changed during verification",
  );
  assert.equal(
    sha256File(cfgPath),
    cfgShaBefore,
    "Tracked SearchOrder.cfg changed during verification",
  );

  const matcherCmd = await runCommand(
    process.execPath,
    ["--no-install", matcherPath],
    root,
    120_000,
  );
  writeFileSync(
    join(args.evidenceDir, "matcher-properties.stdout"),
    matcherCmd.stdout,
    "utf8",
  );
  writeFileSync(
    join(args.evidenceDir, "matcher-properties.stderr"),
    matcherCmd.stderr,
    "utf8",
  );
  assert.equal(
    matcherCmd.exit,
    0,
    `matcher-properties.ts failed with exit ${matcherCmd.exit}: ${matcherCmd.stderr}`,
  );
  const matcherOutcome = JSON.parse(matcherCmd.stdout) as {
    readonly passed: boolean;
    readonly seed: number;
    readonly properties: readonly string[];
    readonly counts: Readonly<Record<string, number>>;
    readonly totalChecks: number;
    readonly durationMs: number;
  };
  assert.equal(matcherOutcome.passed, true);

  const cleanResult = tlcResults.find((r) => r.label === "clean");
  assert.ok(cleanResult !== undefined);
  const cleanStages = tlcResults.filter((r) => r.kind === "clean");
  const mutantStages = tlcResults.filter((r) => r.kind === "mutant");

  const fullResult = {
    kind: "formal-result",
    model: "search-order",
    status: "pass",
    tlaJarSha256: jarSha,
    modelFiles: {
      tlaSha256: tlaShaBefore,
      cfgSha256: cfgShaBefore,
      mappingSha256: sha256File(mappingPath),
      matcherPropertiesSha256: sha256File(matcherPath),
      checkSha256: sha256File(join(formalDir, "check.ts")),
    },
    mappedSourceCount: mappedVerification.length,
    mappedSources: mappedVerification,
    tlcClean: cleanResult,
    tlcStages: tlcResults,
    matcherProperties: matcherOutcome,
    evidenceDir: args.evidenceDir,
  };

  writeFileSync(
    join(args.evidenceDir, "result.json"),
    `${JSON.stringify(fullResult, null, 2)}\n`,
    "utf8",
  );

  const summaryLine = {
    kind: "formal-result",
    model: "search-order",
    status: "pass",
    cleanStagesPassed: cleanStages.length,
    cleanStatesGenerated: cleanResult.statesGenerated,
    cleanDistinctStates: cleanResult.distinctStates,
    cleanDepth: cleanResult.searchDepth,
    cleanQueueLeft: cleanResult.queueLeft,
    mutantsPassed: mutantStages.length,
    matcherTotalChecks: matcherOutcome.totalChecks,
    mappedSourcesVerified: mappedVerification.length,
    evidenceDir: args.evidenceDir,
  };
  console.log(JSON.stringify(summaryLine));
}

main().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      kind: "formal-result",
      model: "search-order",
      status: "fail",
      error:
        error instanceof Error ? (error.stack ?? error.message) : String(error),
    }),
  );
  process.exitCode = 1;
});
