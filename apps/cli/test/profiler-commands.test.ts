import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { createClient } from "@todo/client-core";
import { CONTRACT_MAJOR, CONTRACT_MAJOR_HEADER } from "@todo/contract";
import { recordingLimits } from "@todo/profiler";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { prepareArgv } from "../src/argv.ts";
import { type CommandHost, cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure } from "../src/output.ts";
import { profilerCommand } from "../src/profiler-commands.ts";
import { sessionFile } from "../src/session-files.ts";
import { cliTrace } from "../src/trace.ts";

const runA = "11111111-1111-4111-8111-111111111111";
const runB = "22222222-2222-4222-8222-222222222222";
const traceA = "33333333-3333-4333-8333-333333333333";
const spanA = "44444444-4444-4444-8444-444444444444";
const instant = "2030-01-01T00:00:00.000Z";

const admission = {
  schema_version: 1,
  policy: "whole_batch",
  refused_batches: 0,
  unadmitted_events: 0,
  incomplete: false,
} as const;

const status = {
  bytes: 128,
  queued_bytes: 0,
  batches: 1,
  loss: {
    dropped_batches: 0,
    dropped_events: 0,
    expired_events: 0,
    capacity_events: 0,
    storage_failures: 0,
    duplicate_batches: 0,
    admission_bytes: 0,
  },
  admission_bytes: 0,
} as const;

const recordedRun = (runId = runA) => ({
  run_id: runId,
  app: "cli",
  build_id: "deadbeef",
  contract_id: "unknown",
  engine: {
    version: "1.0.0",
    sourceId: `2026-11-21 09:19:48 ${"a".repeat(64)}`,
  },
  admission,
});

const incomingBatch = {
  schema_version: 1,
  batch_id: runB,
  run: {
    run_id: runA,
    app: "cli",
    build_id: "deadbeef",
    contract_id: "unknown",
  },
  events: [
    {
      schema_version: 1,
      run_id: runA,
      process_role: "cli",
      build_id: "deadbeef",
      contract_id: "unknown",
      mode: "terminal",
      input_kind: "command",
      workload: "unknown",
      category: { inventory_id: "C01", subtype: "whoami" },
      sequence: 1,
      monotonic_ms: 12.5,
      clock_unit: "ms",
      trace_id: traceA,
      span_id: spanA,
      name: "ui.input.observed",
      action_id: spanA,
    },
  ],
};

function makeShow(runId = runA) {
  return {
    generated_at: instant,
    run: recordedRun(runId),
    summary: [
      {
        process_role: "cli",
        category: { inventory_id: "C01", subtype: "whoami" },
        mode: "terminal",
        input_kind: "command",
        workload: "unknown",
        starts: 10,
        completed_samples: 10,
        by_outcome: {
          completed: 10,
          pending: 0,
          superseded: 0,
          refused: 0,
          conflicted: 0,
          failed: 0,
          cancelled: 0,
          unavailable: 0,
          crashed: 0,
          timed_out: 0,
          lost: 0,
        },
        p50_ms: 5,
        p90_ms: 9,
        p99_ms: 12,
        max_ms: 14,
        by_20_ms: 10,
        by_300_ms: 10,
        fraction_by_20_ms: 1,
        fraction_by_300_ms: 1,
        oldest_incomplete_ms: null,
        evidence: "sparse",
      },
    ],
    omitted_groups: 0,
    clock_discontinuities: 0,
    sequence_gaps: 0,
    recovery_uncertain: false,
    unattributed_lost_starts: 0,
    status,
  };
}

const wireResponse = (code: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      [CONTRACT_MAJOR_HEADER]: String(CONTRACT_MAJOR),
    },
  });

async function runProfilerCli(
  argv: readonly string[],
  localFactory: ReturnType<CommandHost["local"]>,
  readText?: (file: string) => string,
) {
  const chunks: string[] = [];
  const { args, format, validate } = prepareArgv(argv);
  const host: CommandHost = {
    trace: cliTrace(prepareArgv(argv).command, "dev"),
    write: (text) =>
      Effect.sync(() => {
        chunks.push(text);
      }),
    graphMermaid: false,
    local: () => localFactory,
  };
  const program = cliRoot.pipe(
    Command.withSubcommands([profilerCommand(host, readText)]),
  );
  try {
    validate();
    await Effect.runPromise(
      Command.runWith(program as never, {
        version: "test",
        renderErrors: false,
      })([...args]).pipe(Effect.provide(BunServices.layer)) as never,
    );
    return { exitCode: 0 as const, stdout: chunks.join("") };
  } catch (error) {
    const failure = asCliFailure(error);
    return {
      exitCode: failure.exitCode,
      code: failure.code,
      message: failure.message,
      rendered: renderFailure(failure, format),
    };
  }
}

it("decodes all 5 WithHeaders profiler routes end-to-end via in-memory createClient", async () => {
  const scratch = createScratchDirectory("cli-prof-wire-");
  try {
    const database = join(scratch.path, "todo.db");
    const batchPath = join(scratch.path, "batch.json");
    writeFileSync(batchPath, JSON.stringify(incomingBatch), "utf8");
    sessionFile(database, { profile: "default" }).save("ses_prof_owner");

    const requests: Array<{
      readonly method: string;
      readonly pathname: string;
      readonly search: string;
      readonly auth: string | null;
    }> = [];
    let signOutCount = 0;

    const baseClient = createClient({
      baseUrl: "http://127.0.0.1:4311",
      http: async (request) => {
        const url = new URL(request.url);
        requests.push({
          method: request.method,
          pathname: url.pathname,
          search: url.search,
          auth: request.headers.get("authorization"),
        });
        if (url.pathname === "/diagnostics/profiler/ingest") {
          const dryRun = url.searchParams.get("dry_run") === "true";
          return wireResponse(200, {
            generated_at: instant,
            accepted: true,
            durability: dryRun ? "validated" : "stored",
            duplicate: false,
            dry_run: dryRun,
            events: 1,
            admission,
            status,
            extra_wire_field: "strip-me",
          });
        }
        if (url.pathname === "/diagnostics/profiler/runs") {
          return wireResponse(200, {
            generated_at: instant,
            runs: [
              { run: recordedRun(runA), events: 1, bytes: 128, batches: 1 },
            ],
            next_cursor: 42,
            status,
            extra_wire_field: "strip-me",
          });
        }
        if (url.pathname === `/diagnostics/profiler/runs/${runA}`) {
          return wireResponse(200, {
            ...makeShow(runA),
            extra_wire_field: "strip-me",
          });
        }
        if (url.pathname === `/diagnostics/profiler/runs/${runA}/export`) {
          return wireResponse(200, {
            generated_at: instant,
            batches: [
              {
                schema_version: 1,
                batch_id: runB,
                run: recordedRun(runA),
                events: incomingBatch.events,
              },
            ],
            next_cursor: 5,
            status,
            extra_wire_field: "strip-me",
          });
        }
        if (url.pathname === "/diagnostics/profiler/compare") {
          return wireResponse(200, {
            generated_at: instant,
            before: makeShow(runA),
            after: makeShow(runB),
            comparable: true,
            extra_wire_field: "strip-me",
          });
        }
        throw new Error(
          `Unexpected profiler request: ${request.method} ${url.pathname}`,
        );
      },
    });
    const client = {
      ...baseClient,
      signOut() {
        signOutCount++;
        baseClient.signOut();
      },
    };
    const localFactory = {
      database,
      mode: "server",
      async connect() {
        return { client };
      },
    } as unknown as ReturnType<CommandHost["local"]>;

    const ingestDry = await runProfilerCli(
      ["profiler", "ingest", batchPath, "--dry-run", "--format", "json"],
      localFactory,
    );
    expect(ingestDry.exitCode).toBe(0);
    expect(JSON.parse(ingestDry.stdout ?? "")).not.toHaveProperty(
      "extra_wire_field",
    );
    expect(JSON.parse(ingestDry.stdout ?? "")).toMatchObject({
      durability: "validated",
      dry_run: true,
    });

    const ingestStdin = await runProfilerCli(
      ["profiler", "ingest", "-"],
      localFactory,
      () => JSON.stringify(incomingBatch),
    );
    expect(ingestStdin.exitCode).toBe(0);
    expect(ingestStdin.stdout).toContain("- durability: stored");

    const runsJson = await runProfilerCli(
      ["profiler", "runs", "--cursor", "10", "--format", "json"],
      localFactory,
    );
    expect(runsJson.exitCode).toBe(0);
    expect(JSON.parse(runsJson.stdout ?? "")).toMatchObject({
      next_cursor: 42,
    });

    const runsTable = await runProfilerCli(
      ["profiler", "runs", "--format", "table"],
      localFactory,
    );
    expect(runsTable.exitCode).toBe(0);
    expect(runsTable.stdout).toContain("RUN_ID\tAPP\tBUILD_ID");

    const showMd = await runProfilerCli(
      ["profiler", "show", runA],
      localFactory,
    );
    expect(showMd.exitCode).toBe(0);
    expect(showMd.stdout).toContain(`# Profiler Run ${runA}`);

    const exportJson = await runProfilerCli(
      ["profiler", "export", runA, "--cursor", "3", "--format", "json"],
      localFactory,
    );
    expect(exportJson.exitCode).toBe(0);
    const parsedExport = JSON.parse(exportJson.stdout ?? "") as {
      batches: Array<{ events: unknown[] }>;
      next_cursor: number;
    };
    expect(parsedExport).not.toHaveProperty("extra_wire_field");
    expect(parsedExport.batches[0]?.events).toHaveLength(1);
    expect(parsedExport.next_cursor).toBe(5);

    const compareMd = await runProfilerCli(
      ["profiler", "compare", "--before", runA, "--after", runB],
      localFactory,
    );
    expect(compareMd.exitCode).toBe(0);
    expect(compareMd.stdout).toContain("- comparable: true");

    expect(requests).toEqual([
      {
        method: "POST",
        pathname: "/diagnostics/profiler/ingest",
        search: "?dry_run=true",
        auth: "Bearer ses_prof_owner",
      },
      {
        method: "POST",
        pathname: "/diagnostics/profiler/ingest",
        search: "",
        auth: "Bearer ses_prof_owner",
      },
      {
        method: "GET",
        pathname: "/diagnostics/profiler/runs",
        search: "?cursor=10",
        auth: "Bearer ses_prof_owner",
      },
      {
        method: "GET",
        pathname: "/diagnostics/profiler/runs",
        search: "",
        auth: "Bearer ses_prof_owner",
      },
      {
        method: "GET",
        pathname: `/diagnostics/profiler/runs/${runA}`,
        search: "",
        auth: "Bearer ses_prof_owner",
      },
      {
        method: "GET",
        pathname: `/diagnostics/profiler/runs/${runA}/export`,
        search: "?cursor=3",
        auth: "Bearer ses_prof_owner",
      },
      {
        method: "GET",
        pathname: "/diagnostics/profiler/compare",
        search: `?before=${runA}&after=${runB}`,
        auth: "Bearer ses_prof_owner",
      },
    ]);
    expect(signOutCount).toBe(7);
  } finally {
    scratch.remove();
  }
});

it("refuses malformed inputs pre-connect and maps 400/403/404/409/503 HTTP refusals accurately", async () => {
  const scratch = createScratchDirectory("cli-prof-refuse-");
  try {
    const database = join(scratch.path, "todo.db");
    sessionFile(database, { profile: "default" }).save("ses_prof_owner");
    let connectCount = 0;

    const noConnectFactory = {
      database,
      mode: "server",
      async connect() {
        connectCount += 1;
        return {
          client: createClient({
            baseUrl: "http://127.0.0.1:4311",
            http: async () => wireResponse(500, {}),
          }),
        };
      },
    } as unknown as ReturnType<CommandHost["local"]>;

    const oversized = `${" ".repeat(recordingLimits.batchBytes)}${JSON.stringify(incomingBatch)}`;
    const bigRes = await runProfilerCli(
      ["profiler", "ingest", "big.json"],
      noConnectFactory,
      () => oversized,
    );
    expect(bigRes.exitCode).toBe(2);
    expect(bigRes.code).toBe("invalid_args");
    expect(bigRes.message).toContain(
      `exceeds ${recordingLimits.batchBytes} byte limit`,
    );

    for (const [argv, reader] of [
      [["profiler", "ingest", "/nonexistent.json"], undefined],
      [["profiler", "ingest", "bad.json"], () => "{not json"],
      [
        ["profiler", "ingest", "forged.json"],
        () =>
          JSON.stringify({
            ...incomingBatch,
            run: { ...incomingBatch.run, app: "server" },
          }),
      ],
      [["profiler", "runs", "--cursor", "5121"], undefined],
      [["profiler", "show", "not-a-uuid"], undefined],
      [["profiler", "export", runA, "--cursor", "-1"], undefined],
      [["profiler", "compare", "--before", runA], undefined],
      [["profiler", "compare", "--before", runA, "--after", "bad"], undefined],
    ] as const) {
      const res = await runProfilerCli(argv, noConnectFactory, reader);
      expect(res.exitCode, argv.join(" ")).toBe(2);
      expect(res.code).toBe("invalid_args");
    }
    expect(connectCount).toBe(0);

    const refusalCases = [
      {
        status: 403,
        body: {
          _tag: "Forbidden",
          message: "direct_loopback_required",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
        },
        exitCode: 3,
        code: "forbidden",
        messagePart: "Direct loopback",
      },
      {
        status: 404,
        body: {
          _tag: "NotFound",
          message: "Recording unavailable: the run is missing or expired.",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
        },
        exitCode: 3,
        code: "not_found",
        messagePart: "Recording unavailable: the run is missing or expired.",
      },
      {
        status: 409,
        body: {
          _tag: "RecordingConflict",
          reason: "recording_changed",
          message: "Recording changed during the read; retry the request.",
          exit_code: 4,
          exit_meaning: "Conflict",
        },
        exitCode: 4,
        code: "recording_changed",
        messagePart: "Recording changed",
      },
      {
        status: 400,
        body: {
          _tag: "RecordingBadRequest",
          reason: "incomplete_run",
          message:
            "Recording comparison refused: a run is incomplete because admission facts are missing.",
          exit_code: 2,
          exit_meaning: "validation or usage",
        },
        exitCode: 2,
        code: "incomplete_run",
        messagePart: "incomplete",
      },
      {
        status: 503,
        body: {
          _tag: "ServiceUnavailable",
          reason: "held_reader",
          message:
            "Recording storage capacity held by an open reader; retry later.",
          exit_code: 1,
          exit_meaning: "runtime failure",
        },
        exitCode: 1,
        code: "held_reader",
        messagePart: "open reader",
      },
    ] as const;

    for (const item of refusalCases) {
      const client = createClient({
        baseUrl: "http://127.0.0.1:4311",
        http: async () => wireResponse(item.status, item.body),
      });
      const factory = {
        database,
        mode: "server",
        async connect() {
          return { client };
        },
      } as unknown as ReturnType<CommandHost["local"]>;
      const res = await runProfilerCli(
        ["profiler", "compare", "--before", runA, "--after", runB],
        factory,
      );
      expect(res.exitCode, String(item.status)).toBe(item.exitCode);
      expect(res.code).toBe(item.code);
      expect(res.message).toContain(item.messagePart);
    }
  } finally {
    scratch.remove();
  }
});
