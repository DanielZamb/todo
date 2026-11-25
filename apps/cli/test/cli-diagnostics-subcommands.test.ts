import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import { createClient } from "@todo/client-core";
import { CONTRACT_MAJOR, CONTRACT_MAJOR_HEADER } from "@todo/contract";
import { diagnosticBuckets, diagnosticOutcomeOrder } from "@todo/profiler";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { prepareArgv } from "../src/argv.ts";
import { type CommandHost, cliRoot } from "../src/command-context.ts";
import { diagnosticsCommands } from "../src/diagnostics-commands.ts";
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
    summary: [],
    omitted_groups: 0,
    clock_discontinuities: 0,
    sequence_gaps: 0,
    recovery_uncertain: false,
    unattributed_lost_starts: 0,
    status,
  };
}

function makeSnapshot() {
  return {
    profiler: {
      schema_version: 2,
      run_id: runA,
      enabled: true,
      window_seconds: 300,
      finished: 1,
      loss: status.loss,
      unit: "span",
      quantiles: "histogram_upper_bound",
      outcome_order: [...diagnosticOutcomeOrder],
      histogram: {
        upper_ms: [...diagnosticBuckets, null],
        counts: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      },
      stages: [],
      categories: [],
      slow: [],
      budget_bytes: 49152,
      omitted: {},
      unobserved: [],
    },
    generated_at: instant,
    poll_interval_ms: 1000,
    runtime: {
      version: "deadbeef",
      started_at: instant,
      uptime_seconds: 5,
      memory_bytes: 1_000_000,
    },
    profiles: [{ id: "work", name: "Work" }],
    deleted_profiles: [],
    storage: {
      database_bytes: 4096,
      wal_bytes: 0,
      snapshot_bytes: 4096,
      external_id_tasks: 0,
      attachments: 0,
      attachment_store_bytes: 0,
      last_snapshot: null,
      restore_generation: "fixture-generation",
      journal_pending: false,
      tables: [],
      entities: [],
    },
    operations: {
      total: 1,
      committed: 1,
      rejected: 0,
      window_seconds: 60,
      per_second: 0.2,
      samples: [0.2],
      recent: [],
    },
    clients: [],
    credentials: [],
    errors: [],
    latency: {
      window_seconds: 300,
      capacity: 2048,
      routes: [],
      samples: [],
    },
    scheduler: {
      next_wake_at: null,
      pending_reminders: 0,
      last_reminder_fired: null,
    },
    omitted: {},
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

async function runMountedDiagnostics(
  argv: readonly string[],
  options: {
    readonly localFactory: ReturnType<CommandHost["local"]>;
    readonly connectServer?: (
      baseUrl: string,
    ) => ReturnType<typeof createClient>;
    readonly maxTicks?: number;
  },
) {
  const stdoutChunks: string[] = [];
  const finals: Array<boolean | undefined> = [];
  const { args, command, format, validate } = prepareArgv(argv);
  const host: CommandHost = {
    trace: cliTrace(command, "dev"),
    write: (text, _stream, final) =>
      Effect.sync(() => {
        if (text) stdoutChunks.push(text);
        finals.push(final);
      }),
    graphMermaid: false,
    local: () => options.localFactory,
    ...(options.connectServer && { connectServer: options.connectServer }),
  };
  const runtime =
    options.maxTicks === undefined
      ? undefined
      : { maxTicks: options.maxTicks, async sleep() {} };
  const program = cliRoot.pipe(
    Command.withSubcommands([
      ...diagnosticsCommands(host, runtime),
      profilerCommand(host),
    ]),
  );
  try {
    validate();
    await Effect.runPromise(
      Command.runWith(program as never, {
        version: "test",
        renderErrors: false,
      })([...args]).pipe(Effect.provide(BunServices.layer)) as never,
    );
    return {
      exitCode: 0 as const,
      stdout: stdoutChunks.join(""),
      finals,
    };
  } catch (error) {
    const failure = asCliFailure(error);
    return {
      exitCode: failure.exitCode,
      code: failure.code,
      message: failure.message,
      rendered: renderFailure(failure, format),
      finals,
    };
  }
}

describe("Wave 6 CLI diagnostics subcommands, help, and schema parity (#4)", () => {
  it("mounts diagnostics {import,runs,show,export,compare} with --server, --ndjson pagination, --help, and todo schema", async () => {
    const scratch = createScratchDirectory("cli-diag-subcmds-");
    try {
      const database = join(scratch.path, "todo.db");
      const batchPath = join(scratch.path, "batch.json");
      writeFileSync(batchPath, JSON.stringify(incomingBatch), "utf8");
      sessionFile(database, { profile: "default" }).save("ses_diag_sub");

      const seenServers: string[] = [];
      const seenRequests: string[] = [];
      let localConnectCount = 0;

      const localFactory = {
        database,
        mode: "server",
        async connect() {
          localConnectCount += 1;
          throw new Error(
            "local.connect should not run when --server is passed",
          );
        },
      } as unknown as ReturnType<CommandHost["local"]>;

      const connectServer = (baseUrl: string) => {
        seenServers.push(baseUrl);
        return createClient({
          baseUrl,
          http: async (request) => {
            const url = new URL(request.url);
            seenRequests.push(`${request.method} ${url.pathname}${url.search}`);
            if (url.pathname === "/diagnostics") {
              return wireResponse(200, makeSnapshot());
            }
            if (url.pathname === "/diagnostics/profiler/ingest") {
              return wireResponse(200, {
                generated_at: instant,
                accepted: true,
                durability: "validated",
                duplicate: false,
                dry_run: url.searchParams.get("dry_run") === "true",
                events: 1,
                admission,
                status,
              });
            }
            if (url.pathname === "/diagnostics/profiler/runs") {
              return wireResponse(200, {
                generated_at: instant,
                runs: [
                  {
                    run: recordedRun(runA),
                    events: 1,
                    bytes: 128,
                    batches: 1,
                  },
                ],
                next_cursor: 2,
                status,
              });
            }
            if (url.pathname === `/diagnostics/profiler/runs/${runA}`) {
              return wireResponse(200, makeShow(runA));
            }
            if (url.pathname === `/diagnostics/profiler/runs/${runA}/export`) {
              const cursor = url.searchParams.get("cursor");
              return wireResponse(200, {
                generated_at: instant,
                batches: [
                  {
                    schema_version: 1,
                    batch_id: cursor === "1" ? runA : runB,
                    run: recordedRun(runA),
                    events: incomingBatch.events,
                  },
                ],
                next_cursor: cursor === "1" ? null : 1,
                status,
              });
            }
            if (url.pathname === "/diagnostics/profiler/compare") {
              return wireResponse(200, {
                generated_at: instant,
                before: makeShow(runA),
                after: makeShow(runB),
                comparable: true,
              });
            }
            throw new Error(`Unexpected path: ${url.pathname}`);
          },
        });
      };

      const diagRes = await runMountedDiagnostics(
        ["diagnostics", "--server", "http://[::1]:4311/", "--format", "json"],
        { localFactory, connectServer },
      );
      expect(diagRes.exitCode).toBe(0);

      const topRes = await runMountedDiagnostics(
        ["top", "--server", "http://localhost:4311", "--format", "json"],
        { localFactory, connectServer, maxTicks: 1 },
      );
      expect(topRes.exitCode).toBe(0);

      const impRes = await runMountedDiagnostics(
        [
          "diagnostics",
          "--server",
          "http://127.0.0.1:4311",
          "import",
          "--file",
          batchPath,
          "--dry-run",
          "--ndjson",
        ],
        { localFactory, connectServer },
      );
      expect(impRes.exitCode).toBe(0);
      expect(impRes.stdout?.trim().split("\n")).toHaveLength(1);
      expect(JSON.parse(impRes.stdout ?? "")).toMatchObject({ dry_run: true });

      const runsRes = await runMountedDiagnostics(
        [
          "diagnostics",
          "runs",
          "--cursor",
          "1",
          "--ndjson",
          "--server",
          "http://127.0.0.1:4311",
        ],
        { localFactory, connectServer },
      );
      expect(runsRes.exitCode).toBe(0);
      expect(runsRes.stdout?.trim().split("\n")).toHaveLength(1);

      const showRes = await runMountedDiagnostics(
        [
          "diagnostics",
          "show",
          "--run",
          runA,
          "--ndjson",
          "--server",
          "http://127.0.0.1:4311",
        ],
        { localFactory, connectServer },
      );
      expect(showRes.exitCode).toBe(0);
      expect(JSON.parse(showRes.stdout ?? "")).toMatchObject({
        run: { run_id: runA },
      });

      const exportNdjson = await runMountedDiagnostics(
        [
          "diagnostics",
          "export",
          "--run",
          runA,
          "--ndjson",
          "--server",
          "http://127.0.0.1:4311",
        ],
        { localFactory, connectServer },
      );
      expect(exportNdjson.exitCode).toBe(0);
      const exportLines = (exportNdjson.stdout ?? "").trim().split("\n");
      expect(exportLines).toHaveLength(2);
      expect(JSON.parse(exportLines[0] ?? "")).toMatchObject({
        next_cursor: 1,
      });
      expect(JSON.parse(exportLines[1] ?? "")).toMatchObject({
        next_cursor: null,
      });
      expect(exportNdjson.finals.at(-1)).toBe(true);

      const cmpRes = await runMountedDiagnostics(
        [
          "diagnostics",
          "compare",
          "--before",
          runA,
          "--after",
          runB,
          "--ndjson",
          "--server",
          "http://127.0.0.1:4311",
        ],
        { localFactory, connectServer },
      );
      expect(cmpRes.exitCode).toBe(0);
      expect(JSON.parse(cmpRes.stdout ?? "")).toMatchObject({
        comparable: true,
      });

      expect(localConnectCount).toBe(0);
      expect(seenServers[0]).toBe("http://[::1]:4311");
      expect(seenServers[1]).toBe("http://localhost:4311");
      expect(seenRequests).toContain(
        `GET /diagnostics/profiler/runs/${runA}/export`,
      );
      expect(seenRequests).toContain(
        `GET /diagnostics/profiler/runs/${runA}/export?cursor=1`,
      );

      for (const badArgv of [
        ["diagnostics", "import"],
        ["diagnostics", "show"],
        ["diagnostics", "show", "--run", "bad-uuid"],
        ["diagnostics", "export"],
        ["diagnostics", "compare", "--before", runA],
      ]) {
        const bad = await runMountedDiagnostics(badArgv, {
          localFactory,
          connectServer,
        });
        expect(bad.exitCode, badArgv.join(" ")).toBe(2);
        expect(bad.code).toBe("invalid_args");
      }
    } finally {
      scratch.remove();
    }
  });
});
