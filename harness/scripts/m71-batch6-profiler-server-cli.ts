import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  type BatchInvariantCheck,
  type BatchSideRun,
  type CliCommandObservation,
  type PairStepObservation,
} from "../src/m71-offer8-model.ts";
import {
  finalizeBatchPair,
  parsePairCliArgs,
  runIsolatedServerSide,
} from "./m71-pair-runtime.ts";

const BATCH_ID = "batch6-profiler-and-server-cli";
const { args, initialDigests } = parsePairCliArgs(
  "m71-batch6-profiler-server-cli.ts",
);

const COMPARISON = {
  fixture_hash: "1".repeat(64),
  script_hash: "2".repeat(64),
  environment_hash: "3".repeat(64),
  configuration: "release",
  render_stage: "presented_frame",
  concurrency: 4,
} as const;

function makeProfilerBatch(
  side: "candidate" | "rewrite",
  runId: string,
  batchId: string,
  durationScale: number,
  extraRun: Record<string, unknown> = {},
) {
  const buildId = side === "candidate" ? "d9a9ef9a" : "f5461cb6";
  const contractId = "c".repeat(64);
  const actionId = randomUUID();
  return {
    schema_version: 1,
    batch_id: batchId,
    run: {
      run_id: runId,
      app: "cli",
      build_id: buildId,
      contract_id: contractId,
      comparison: COMPARISON,
      ...extraRun,
    },
    events: [
      {
        schema_version: 1,
        run_id: runId,
        process_role: "cli",
        build_id: buildId,
        contract_id: contractId,
        category: { inventory_id: "C02", subtype: "list" },
        mode: "terminal",
        input_kind: "command",
        workload: "warm",
        sequence: 1,
        monotonic_ms: 10,
        clock_unit: "ms",
        trace_id: randomUUID(),
        span_id: randomUUID(),
        action_id: actionId,
        name: "ui.input.observed",
      },
      {
        schema_version: 1,
        run_id: runId,
        process_role: "cli",
        build_id: buildId,
        contract_id: contractId,
        category: { inventory_id: "C02", subtype: "list" },
        mode: "terminal",
        input_kind: "command",
        workload: "warm",
        sequence: 2,
        monotonic_ms: 10 + durationScale,
        clock_unit: "ms",
        trace_id: randomUUID(),
        span_id: randomUUID(),
        action_id: actionId,
        name: "ui.result.committed",
        duration_ms: durationScale,
        outcome: "completed",
        render_stage: "stdout_drain",
        correct: true,
      },
    ],
  };
}

async function runSide(
  side: "candidate" | "rewrite",
  binDir: string,
  signal: AbortSignal,
  groups: { pgid: number; remaining: number; unreaped: number }[],
  ports: number[],
): Promise<BatchSideRun> {
  return runIsolatedServerSide(
    side,
    binDir,
    "b6",
    signal,
    groups,
    ports,
    async (ctx) => {
      const steps: PairStepObservation[] = [];
      const cli: CliCommandObservation[] = [];
      const invariants: BatchInvariantCheck[] = [];

      await ctx.initProfile("work", true);
      const owner = await ctx.signIn(ctx.passphrase);
      const nonOwnerRes = await ctx.request("/auth/tokens", "POST", owner, {
        name: "work-rw",
        profile: "work",
        scope: "read-write",
      });
      assert.equal(nonOwnerRes.status, 200);
      const nonOwner = (nonOwnerRes.body as { credential: string }).credential;

      // --- 1. Profiler HTTP parity (ingest, runs, show, export, compare) ---
      const dryRunId = randomUUID();
      const dryIngest = await ctx.request(
        "/diagnostics/profiler/ingest?dry_run=true",
        "POST",
        owner,
        makeProfilerBatch(side, dryRunId, randomUUID(), 12),
      );
      steps.push({
        id: "profiler-ingest-dry",
        method: "POST",
        path: "/diagnostics/profiler/ingest?dry_run=true",
        status: dryIngest.status,
        body: dryIngest.body,
      });

      const dryShow = await ctx.request(
        `/diagnostics/profiler/runs/${dryRunId}`,
        "GET",
        owner,
      );
      steps.push({
        id: "profiler-dry-not-persisted-404",
        method: "GET",
        path: `/diagnostics/profiler/runs/${dryRunId}`,
        status: dryShow.status,
        body: dryShow.body,
      });

      const runBefore = randomUUID();
      const batchBefore = randomUUID();
      const ingestBefore = await ctx.request(
        "/diagnostics/profiler/ingest",
        "POST",
        owner,
        makeProfilerBatch(side, runBefore, batchBefore, 15),
      );
      steps.push({
        id: "profiler-ingest-before",
        method: "POST",
        path: "/diagnostics/profiler/ingest",
        status: ingestBefore.status,
        body: ingestBefore.body,
      });

      const ingestDup = await ctx.request(
        "/diagnostics/profiler/ingest",
        "POST",
        owner,
        makeProfilerBatch(side, runBefore, batchBefore, 15),
      );
      steps.push({
        id: "profiler-ingest-duplicate",
        method: "POST",
        path: "/diagnostics/profiler/ingest",
        status: ingestDup.status,
        body: ingestDup.body,
      });

      const ingestBad = await ctx.request(
        "/diagnostics/profiler/ingest",
        "POST",
        owner,
        { invalid: true },
      );
      steps.push({
        id: "profiler-ingest-invalid-400",
        method: "POST",
        path: "/diagnostics/profiler/ingest",
        status: ingestBad.status,
        body: ingestBad.body,
      });

      const runAfter = randomUUID();
      await ctx.request(
        "/diagnostics/profiler/ingest",
        "POST",
        owner,
        makeProfilerBatch(side, runAfter, randomUUID(), 10),
      );

      const runIncompatible = randomUUID();
      await ctx.request(
        "/diagnostics/profiler/ingest",
        "POST",
        owner,
        makeProfilerBatch(side, runIncompatible, randomUUID(), 10, {
          app: "electron",
        }),
      );

      const runsOwner = await ctx.request("/diagnostics/profiler/runs", "GET", owner);
      const runsList = (runsOwner.body as { runs?: unknown[] }).runs ?? [];
      invariants.push({
        id: "profiler-runs-lists-ingested",
        passed: runsOwner.status === 200 && runsList.length >= 3,
        detail: `status=${runsOwner.status} count=${runsList.length}`,
      });

      const runsNonOwner = await ctx.request(
        "/diagnostics/profiler/runs",
        "GET",
        nonOwner,
      );
      steps.push({
        id: "profiler-runs-nonowner-403",
        method: "GET",
        path: "/diagnostics/profiler/runs",
        status: runsNonOwner.status,
        body: runsNonOwner.body,
      });

      const showBefore = await ctx.request(
        `/diagnostics/profiler/runs/${runBefore}`,
        "GET",
        owner,
      );
      steps.push({
        id: "profiler-show-before",
        method: "GET",
        path: `/diagnostics/profiler/runs/${runBefore}`,
        status: showBefore.status,
        body: showBefore.body,
      });

      const exportPage = await ctx.request(
        `/diagnostics/profiler/runs/${runBefore}/export?cursor=0`,
        "GET",
        owner,
      );
      steps.push({
        id: "profiler-export-page0",
        method: "GET",
        path: `/diagnostics/profiler/runs/${runBefore}/export?cursor=0`,
        status: exportPage.status,
        body: exportPage.body,
      });
      const exportNonOwner = await ctx.request(
        `/diagnostics/profiler/runs/${runBefore}/export?cursor=0`,
        "GET",
        nonOwner,
      );
      steps.push({
        id: "profiler-export-nonowner-403",
        method: "GET",
        path: `/diagnostics/profiler/runs/${runBefore}/export?cursor=0`,
        status: exportNonOwner.status,
        body: exportNonOwner.body,
      });

      const compareOk = await ctx.request(
        `/diagnostics/profiler/compare?before=${runBefore}&after=${runAfter}`,
        "GET",
        owner,
      );
      steps.push({
        id: "profiler-compare-compatible",
        method: "GET",
        path: `/diagnostics/profiler/compare?before=${runBefore}&after=${runAfter}`,
        status: compareOk.status,
        body: compareOk.body,
      });

      const compareIncomp = await ctx.request(
        `/diagnostics/profiler/compare?before=${runBefore}&after=${runIncompatible}`,
        "GET",
        owner,
      );
      steps.push({
        id: "profiler-compare-incompatible",
        method: "GET",
        path: `/diagnostics/profiler/compare?before=${runBefore}&after=${runIncompatible}`,
        status: compareIncomp.status,
        body: compareIncomp.body,
      });

      // --- 2. Server CLI safe subset: cli.server.{version,usage,serve} (zero launchctl!) ---
      const verRes = await ctx.runServerBin(["--version"], {
        HOME: ctx.root,
        TODO_HOME: ctx.root,
      });
      const verOk =
        verRes.exitCode === 0 &&
        /^todo-server build=[0-9a-f]{7,40} contract=[0-9a-f]{64}\n$/.test(
          verRes.stdout,
        );
      invariants.push({
        id: "cli-server-version-format",
        passed: verOk,
        detail: `exit=${verRes.exitCode} stdout=${JSON.stringify(verRes.stdout)}`,
      });
      cli.push({
        id: "server-version",
        argv: ["--version"],
        exitCode: verRes.exitCode,
        stdout: { ok: verOk },
        stderr: verRes.stderr,
      });

      for (const [id, argv] of [
        ["server-usage-bogus", ["bogus"]],
        ["server-usage-install-extra", ["install", "extra"]],
        ["server-usage-uninstall-extra", ["uninstall", "extra"]],
        ["server-usage-status-extra", ["status", "extra"]],
        ["server-usage-version-extra", ["--version", "extra"]],
      ] as const) {
        const res = await ctx.runServerBin(argv, { HOME: ctx.root });
        cli.push({
          id,
          argv,
          exitCode: res.exitCode,
          stdout: res.stdout,
          stderr: res.stderr.includes("Usage: todo-server") || res.stderr.includes("Unexpected arguments") ? "<usage-or-unexpected>" : res.stderr,
        });
        invariants.push({
          id,
          passed: (res.exitCode ?? 0) !== 0,
          detail: `argv=${argv.join(" ")} exit=${res.exitCode} stderr=${res.stderr.slice(0, 120)}`,
        });
      }

      const badPort = await ctx.runServerBin([], {
        TODO_DB: ctx.database,
        TODO_PORT: "not-a-port",
      });
      invariants.push({
        id: "cli-server-invalid-port-refused",
        passed: (badPort.exitCode ?? 0) !== 0,
        detail: `exit=${badPort.exitCode}`,
      });
      cli.push({
        id: "server-bad-port",
        argv: [],
        exitCode: badPort.exitCode,
        stdout: "",
        stderr: "<bad-port-refusal>",
      });

      // Verify live serve on TODO_PORT=0 /health
      const liveHealth = await ctx.request("/health", "GET");
      invariants.push({
        id: "cli-server-serve-ephemeral-health",
        passed: liveHealth.status === 200,
        detail: `port=${ctx.port} health=${liveHealth.status}`,
      });

      return {
        batchId: BATCH_ID,
        side,
        steps,
        sse: [],
        cli,
        invariants,
      };
    },
  );
}

const signal = AbortSignal.timeout(120_000);
const groups: { pgid: number; remaining: number; unreaped: number }[] = [];
const ports: number[] = [];

const candidate = await runSide("candidate", args.candidateDir, signal, groups, ports);
const rewrite = await runSide("rewrite", args.rewriteDir, signal, groups, ports);

finalizeBatchPair(args, initialDigests, candidate, rewrite, groups, ports);
