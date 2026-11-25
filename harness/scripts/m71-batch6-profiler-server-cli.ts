import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  type BatchInvariantCheck,
  type BatchSideRun,
  type CliCommandObservation,
  isRecord,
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
  runId: string,
  batchId: string,
  durationScale: number,
  extraRun: Record<string, unknown> = {},
) {
  const buildId = "11111111";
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

function stripRunEngine(run: unknown): unknown {
  if (!isRecord(run)) return run;
  const { engine: _engine, ...rest } = run;
  return rest;
}

function projectIngest(body: unknown): unknown {
  if (!isRecord(body)) return body;
  const { status: _status, ...rest } = body;
  return rest;
}

function projectShow(body: unknown): unknown {
  if (!isRecord(body)) return body;
  const { status: _status, ...rest } = body;
  return { ...rest, run: stripRunEngine(rest.run) };
}

function projectExport(body: unknown): unknown {
  if (!isRecord(body)) return body;
  const batches = Array.isArray(body.batches)
    ? body.batches.map((b) =>
        isRecord(b) ? { ...b, run: stripRunEngine(b.run) } : b,
      )
    : body.batches;
  return { batches, hasNextCursor: body.next_cursor !== null };
}

function projectCompare200(body: unknown): unknown {
  if (!isRecord(body)) return body;
  const { status: _status, before, after, ...rest } = body;
  return {
    ...rest,
    ...(before !== undefined ? { before: projectShow(before) } : {}),
    ...(after !== undefined ? { after: projectShow(after) } : {}),
  };
}

function projectErrorExit(body: unknown): unknown {
  if (!isRecord(body)) return body;
  return { exit_code: body.exit_code, exit_meaning: body.exit_meaning };
}

function hasSideRecordingStatus(
  side: "candidate" | "rewrite",
  body: unknown,
): boolean {
  if (!isRecord(body) || !isRecord(body.status)) return false;
  const st = body.status;
  return side === "rewrite"
    ? typeof st.batches === "number" &&
        isRecord(st.loss) &&
        typeof st.loss.admission_bytes === "number"
    : typeof st.segments === "number" &&
        isRecord(st.loss) &&
        typeof st.loss.corrupt_segments === "number";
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

      // --- 1. Profiler HTTP parity (ingest, runs, show, export, compare) + M6-8c rulings ---
      const dryRunId = randomUUID();
      const dryIngest = await ctx.request(
        "/diagnostics/profiler/ingest?dry_run=true",
        "POST",
        owner,
        makeProfilerBatch(dryRunId, randomUUID(), 12),
      );
      invariants.push({
        id: "profiler-ingest-dry-status-shape",
        passed:
          dryIngest.status === 200 &&
          hasSideRecordingStatus(side, dryIngest.body),
        detail: `status=${dryIngest.status}`,
      });
      steps.push({
        id: "profiler-ingest-dry",
        method: "POST",
        path: "/diagnostics/profiler/ingest?dry_run=true",
        status: dryIngest.status,
        body: projectIngest(dryIngest.body),
      });

      const dryShow = await ctx.request(
        `/diagnostics/profiler/runs/${dryRunId}`,
        "GET",
        owner,
      );
      const dryShowBody = isRecord(dryShow.body) ? dryShow.body : {};
      invariants.push({
        id: "profiler-dry-not-persisted-m68c-q1",
        passed:
          (side === "rewrite"
            ? dryShow.status === 404 && dryShowBody._tag === "NotFound"
            : dryShow.status === 400 && dryShowBody._tag === "BadRequest") &&
          String(dryShowBody.message ?? "").includes(
            "the run is missing or expired",
          ),
        detail: `status=${dryShow.status} tag=${String(dryShowBody._tag)}`,
      });

      const runBefore = randomUUID();
      const batchBefore = randomUUID();
      const beforePayload = makeProfilerBatch(runBefore, batchBefore, 15);
      const ingestBefore = await ctx.request(
        "/diagnostics/profiler/ingest",
        "POST",
        owner,
        beforePayload,
      );
      steps.push({
        id: "profiler-ingest-before",
        method: "POST",
        path: "/diagnostics/profiler/ingest",
        status: ingestBefore.status,
        body: projectIngest(ingestBefore.body),
      });

      // Exact identical payload -> idempotent duplicate: true on both builds
      const ingestDup = await ctx.request(
        "/diagnostics/profiler/ingest",
        "POST",
        owner,
        beforePayload,
      );
      steps.push({
        id: "profiler-ingest-duplicate",
        method: "POST",
        path: "/diagnostics/profiler/ingest",
        status: ingestDup.status,
        body: projectIngest(ingestDup.body),
      });

      // Separate conflicting batch -> keeps runBefore complete for compare, proves M6-8c Q1 409 vs 400
      const runConflict = randomUUID();
      const batchConflict = randomUUID();
      const conflictSeed = await ctx.request(
        "/diagnostics/profiler/ingest",
        "POST",
        owner,
        makeProfilerBatch(runConflict, batchConflict, 20),
      );
      assert.equal(conflictSeed.status, 200);
      const ingestConflict = await ctx.request(
        "/diagnostics/profiler/ingest",
        "POST",
        owner,
        makeProfilerBatch(runConflict, batchConflict, 99),
      );
      const conflictBody = isRecord(ingestConflict.body)
        ? ingestConflict.body
        : {};
      invariants.push({
        id: "profiler-ingest-conflict-m68c-q1",
        passed:
          side === "rewrite"
            ? ingestConflict.status === 409 &&
              conflictBody._tag === "RecordingConflict" &&
              conflictBody.reason === "batch_conflict"
            : ingestConflict.status === 400 &&
              conflictBody._tag === "BadRequest",
        detail: `status=${ingestConflict.status} tag=${String(conflictBody._tag)} reason=${String(conflictBody.reason)}`,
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
        body: projectErrorExit(ingestBad.body),
      });

      const runAfter = randomUUID();
      const ingestAfter = await ctx.request(
        "/diagnostics/profiler/ingest",
        "POST",
        owner,
        makeProfilerBatch(runAfter, randomUUID(), 10),
      );
      assert.equal(ingestAfter.status, 200);

      const runIncompatible = randomUUID();
      const ingestIncomp = await ctx.request(
        "/diagnostics/profiler/ingest",
        "POST",
        owner,
        makeProfilerBatch(runIncompatible, randomUUID(), 10, {
          comparison: { ...COMPARISON, configuration: "debug" },
        }),
      );
      assert.equal(ingestIncomp.status, 200);

      const runsOwner = await ctx.request(
        "/diagnostics/profiler/runs",
        "GET",
        owner,
      );
      const runsList =
        (runsOwner.body as { runs?: { run?: { run_id?: string } }[] }).runs ??
        [];
      const seenRunIds = new Set(runsList.map((r) => r.run?.run_id));
      invariants.push({
        id: "profiler-runs-lists-ingested",
        passed:
          runsOwner.status === 200 &&
          seenRunIds.has(runBefore) &&
          seenRunIds.has(runConflict) &&
          seenRunIds.has(runAfter) &&
          seenRunIds.has(runIncompatible),
        detail: `status=${runsOwner.status} count=${runsList.length}`,
      });

      const runsNonOwner = await ctx.request(
        "/diagnostics/profiler/runs",
        "GET",
        nonOwner,
      );
      const runsNoBody = isRecord(runsNonOwner.body) ? runsNonOwner.body : {};
      invariants.push({
        id: "profiler-runs-nonowner-m68c-q1",
        passed:
          runsNonOwner.status === 403 &&
          (side === "rewrite"
            ? runsNoBody._tag === "Forbidden" &&
              runsNoBody.message === "owner_required"
            : runsNoBody.code === "forbidden"),
        detail: `status=${runsNonOwner.status}`,
      });
      steps.push({
        id: "profiler-runs-nonowner-403",
        method: "GET",
        path: "/diagnostics/profiler/runs",
        status: runsNonOwner.status,
        body: projectErrorExit(runsNonOwner.body),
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
        body: projectShow(showBefore.body),
      });

      const exportPage = await ctx.request(
        `/diagnostics/profiler/runs/${runBefore}/export`,
        "GET",
        owner,
      );
      steps.push({
        id: "profiler-export-page0",
        method: "GET",
        path: `/diagnostics/profiler/runs/${runBefore}/export`,
        status: exportPage.status,
        body: projectExport(exportPage.body),
      });
      const exportNonOwner = await ctx.request(
        `/diagnostics/profiler/runs/${runBefore}/export`,
        "GET",
        nonOwner,
      );
      steps.push({
        id: "profiler-export-nonowner-403",
        method: "GET",
        path: `/diagnostics/profiler/runs/${runBefore}/export`,
        status: exportNonOwner.status,
        body: projectErrorExit(exportNonOwner.body),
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
        body: projectCompare200(compareOk.body),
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
        body: projectErrorExit(compareIncomp.body),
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
        const combined = `${res.stdout}\n${res.stderr}`;
        const diag = combined.includes(
          "Usage: todo-server [install|uninstall|status]",
        )
          ? "<usage>"
          : combined.includes("Unexpected arguments")
            ? "<unexpected>"
            : combined;
        cli.push({
          id,
          argv,
          exitCode: res.exitCode,
          stdout: diag,
          stderr: "",
        });
        invariants.push({
          id,
          passed:
            (res.exitCode ?? 0) !== 0 &&
            (diag === "<usage>" || diag === "<unexpected>"),
          detail: `argv=${argv.join(" ")} exit=${res.exitCode} diag=${diag}`,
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

const candidate = await runSide(
  "candidate",
  args.candidateDir,
  signal,
  groups,
  ports,
);
const rewrite = await runSide(
  "rewrite",
  args.rewriteDir,
  signal,
  groups,
  ports,
);

finalizeBatchPair(args, initialDigests, candidate, rewrite, groups, ports);
