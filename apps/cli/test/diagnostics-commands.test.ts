import { readdirSync } from "node:fs";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { createClient } from "@todo/client-core";
import { CONTRACT_MAJOR, CONTRACT_MAJOR_HEADER } from "@todo/contract";
import {
  diagnosticBuckets,
  diagnosticOutcomeOrder,
  diagnosticUnobserved,
} from "@todo/profiler";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { prepareArgv } from "../src/argv.ts";
import { type CommandHost, cliRoot } from "../src/command-context.ts";
import {
  type DiagnosticsRuntime,
  diagnosticsCommands,
} from "../src/diagnostics-commands.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure } from "../src/output.ts";
import { sessionFile } from "../src/session-files.ts";
import { cliTrace } from "../src/trace.ts";

const runUuid = "11111111-1111-4111-8111-111111111111";
const traceUuid = "22222222-2222-4222-8222-222222222222";
const reqUuid = "33333333-3333-4333-8333-333333333333";
const actUuid = "44444444-4444-4444-8444-444444444444";

function makeSnapshot(withDetail = false) {
  return {
    profiler: {
      schema_version: 2,
      run_id: runUuid,
      enabled: true,
      window_seconds: 300,
      finished: 4,
      loss: {
        dropped_batches: 0,
        dropped_events: 0,
        expired_events: 0,
        capacity_events: 0,
        storage_failures: 0,
        duplicate_batches: 0,
        admission_bytes: 0,
      },
      unit: "span",
      quantiles: "histogram_upper_bound",
      outcome_order: [...diagnosticOutcomeOrder],
      histogram: {
        upper_ms: [...diagnosticBuckets, null],
        counts: [1, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0],
      },
      stages: [
        {
          key: "handler",
          finished: 4,
          p50_ms: 4,
          p90_ms: 8,
          p99_ms: 8,
          outcomes: [4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        },
      ],
      categories: [],
      slow: [],
      budget_bytes: withDetail ? 65536 : 49152,
      omitted: { profiler_extra: 1 },
      ...(withDetail
        ? {
            detail: {
              schema_version: 1,
              run_id: runUuid,
              total_recent: 1,
              recent: [
                {
                  stage: "handler",
                  duration_ms: 4.5,
                  outcome: "completed",
                  operation: "diagnostics",
                  trace_id: traceUuid,
                  request_id: reqUuid,
                  action_id: actUuid,
                },
              ],
            },
          }
        : {}),
      unobserved: [...diagnosticUnobserved],
      extra_profiler_field: "strip-me",
    },
    generated_at: "2030-01-01T00:00:00.000Z",
    poll_interval_ms: 1000,
    runtime: {
      version: "deadbeef",
      started_at: "2030-01-01T00:00:00.000Z",
      uptime_seconds: 12,
      memory_bytes: 1_000_000,
      extra_runtime_field: "strip-me",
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
      tables: [{ name: "tasks", count: 2 }],
      entities: [
        {
          profile: "work",
          tasks: 2,
          projects: 0,
          tags: 0,
          series: 0,
          occurrences: 0,
        },
      ],
    },
    operations: {
      total: 2,
      committed: 2,
      rejected: 0,
      window_seconds: 60,
      per_second: 0.5,
      samples: [0, 0.5],
      recent: [],
    },
    clients: [],
    credentials: [],
    errors: [],
    latency: {
      window_seconds: 300,
      capacity: 2048,
      routes: [
        {
          route: "GET /diagnostics",
          count: 1,
          p50_ms: 4,
          p95_ms: 4,
          p99_ms: 4,
        },
      ],
      samples: [4],
    },
    scheduler: {
      next_wake_at: null,
      pending_reminders: 0,
      last_reminder_fired: null,
    },
    omitted: {},
    extra_top_field: "strip-me",
  };
}

async function runDiagCli(
  argv: readonly string[],
  localFactory: ReturnType<CommandHost["local"]>,
  runtime?: DiagnosticsRuntime,
) {
  const chunks: string[] = [];
  const finals: Array<boolean | undefined> = [];
  const { args, format, validate } = prepareArgv(argv);
  const host: CommandHost = {
    trace: cliTrace(prepareArgv(argv).command, "dev"),
    write: (text, _stream, final) =>
      Effect.sync(() => {
        if (text) chunks.push(text);
        finals.push(final);
      }),
    graphMermaid: false,
    local: () => localFactory,
  };
  const program = cliRoot.pipe(
    Command.withSubcommands([...diagnosticsCommands(host, runtime)]),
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
      stdout: chunks.join(""),
      chunks,
      finals,
    };
  } catch (error) {
    const failure = asCliFailure(error);
    return {
      exitCode: failure.exitCode,
      code: failure.code,
      message: failure.message,
      rendered: renderFailure(failure, format),
      chunks,
      finals,
    };
  }
}

it("decodes real WithHeaders GET /diagnostics and ?detail=true via in-memory createClient and renders json/md/table", async () => {
  const scratch = createScratchDirectory("cli-diag-wire-");
  try {
    const database = join(scratch.path, "todo.db");
    sessionFile(database, { profile: "default" }).save("ses_diag_owner");

    const seen: Array<{
      readonly path: string;
      readonly query: string;
      readonly auth: string | null;
    }> = [];
    let signOutCount = 0;

    const baseClient = createClient({
      baseUrl: "http://127.0.0.1:4311",
      http: async (request) => {
        const url = new URL(request.url);
        seen.push({
          path: url.pathname,
          query: url.search,
          auth: request.headers.get("authorization"),
        });
        const detail = url.searchParams.get("detail") === "true";
        return new Response(JSON.stringify(makeSnapshot(detail)), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "cache-control": "no-store",
            [CONTRACT_MAJOR_HEADER]: String(CONTRACT_MAJOR),
          },
        });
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

    const jsonOne = await runDiagCli(
      ["diagnostics", "--format", "json"],
      localFactory,
    );
    expect(jsonOne.exitCode).toBe(0);
    expect(seen).toEqual([
      { path: "/diagnostics", query: "", auth: "Bearer ses_diag_owner" },
    ]);
    const parsedOne = JSON.parse(jsonOne.stdout ?? "") as Record<
      string,
      unknown
    >;
    expect(parsedOne).not.toHaveProperty("extra_top_field");
    expect(parsedOne.runtime).not.toHaveProperty("extra_runtime_field");
    expect(parsedOne.profiler).not.toHaveProperty("extra_profiler_field");
    expect(
      (parsedOne.profiler as Record<string, unknown>).detail,
    ).toBeUndefined();

    seen.length = 0;
    const jsonDetail = await runDiagCli(
      ["diagnostics", "--detail", "--format", "json"],
      localFactory,
    );
    expect(jsonDetail.exitCode).toBe(0);
    expect(seen).toEqual([
      {
        path: "/diagnostics",
        query: "?detail=true",
        auth: "Bearer ses_diag_owner",
      },
    ]);
    const parsedDetail = JSON.parse(jsonDetail.stdout ?? "") as {
      profiler?: { detail?: { total_recent: number } };
    };
    expect(parsedDetail.profiler?.detail?.total_recent).toBe(1);

    const mdRes = await runDiagCli(["diagnostics", "--detail"], localFactory);
    expect(mdRes.exitCode).toBe(0);
    expect(mdRes.stdout).toContain("# Diagnostics");
    expect(mdRes.stdout).toContain("GET /diagnostics");
    expect(mdRes.stdout).toContain("detail_recent: 1/1");

    const tableRes = await runDiagCli(
      ["diagnostics", "--format", "table"],
      localFactory,
    );
    expect(tableRes.exitCode).toBe(0);
    expect(tableRes.stdout).toContain("SECTION\tKEY\tVALUE");
    expect(tableRes.stdout).toContain("OMITTED\tprofiler.profiler_extra=1");
    expect(signOutCount).toBe(4);
  } finally {
    scratch.remove();
  }
});

it("streams bounded polls for diagnostics --follow and top across sleep intervals and AbortSignal", async () => {
  const scratch = createScratchDirectory("cli-diag-poll-");
  try {
    const database = join(scratch.path, "todo.db");
    sessionFile(database, { profile: "default" }).save("ses_poll_owner");

    const queries: string[] = [];
    const sleepCalls: number[] = [];
    const controller = new AbortController();

    const client = createClient({
      baseUrl: "http://127.0.0.1:4311",
      http: async (request) => {
        const url = new URL(request.url);
        queries.push(url.search);
        return new Response(
          JSON.stringify(
            makeSnapshot(url.searchParams.get("detail") === "true"),
          ),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "cache-control": "no-store",
              [CONTRACT_MAJOR_HEADER]: String(CONTRACT_MAJOR),
            },
          },
        );
      },
    });
    const localFactory = {
      database,
      mode: "server",
      async connect() {
        return { client };
      },
    } as unknown as ReturnType<CommandHost["local"]>;

    const followRes = await runDiagCli(
      ["diagnostics", "--follow", "--interval", "250", "--format", "json"],
      localFactory,
      {
        maxTicks: 2,
        async sleep(ms) {
          sleepCalls.push(ms);
        },
      },
    );
    expect(followRes.exitCode).toBe(0);
    expect(sleepCalls).toEqual([250]);
    expect(followRes.chunks).toHaveLength(2);
    expect(followRes.finals.at(-1)).toBe(true);
    const lines = (followRes.stdout ?? "").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0] ?? "")).toHaveProperty("poll_interval_ms", 1000);

    sleepCalls.length = 0;
    queries.length = 0;
    const topRes = await runDiagCli(
      ["top", "--detail", "--interval", "500"],
      localFactory,
      {
        signal: controller.signal,
        async sleep(ms) {
          sleepCalls.push(ms);
          controller.abort();
        },
      },
    );
    expect(topRes.exitCode).toBe(0);
    expect(queries).toEqual(["?detail=true"]);
    expect(sleepCalls).toEqual([500]);
    expect(topRes.stdout).toContain("# Todo Top");
  } finally {
    scratch.remove();
  }
});

it("refuses --detail --follow and invalid --interval before connecting, and leaves missing-credential HOME empty", async () => {
  const scratch = createScratchDirectory("cli-diag-refuse-");
  try {
    const database = join(scratch.path, ".todo", "todo.db");
    let connectCount = 0;
    const localFactory = {
      database,
      mode: "server",
      async connect() {
        connectCount += 1;
        return {
          client: createClient({
            baseUrl: "http://127.0.0.1:4311",
            http: async () => new Response("{}", { status: 500 }),
          }),
        };
      },
    } as unknown as ReturnType<CommandHost["local"]>;

    const clash = await runDiagCli(
      ["diagnostics", "--detail", "--follow"],
      localFactory,
    );
    expect(clash.exitCode).toBe(2);
    expect(clash.code).toBe("invalid_args");
    expect(clash.message).toBe("--detail cannot be used with --follow");

    for (const badInterval of [
      ["diagnostics", "--interval", "99"],
      ["diagnostics", "--interval", "60001"],
      ["top", "--interval", "fast"],
    ]) {
      const res = await runDiagCli(badInterval, localFactory);
      expect(res.exitCode, badInterval.join(" ")).toBe(2);
      expect(res.code).toBe("invalid_args");
    }

    const noCred = await runDiagCli(["diagnostics"], localFactory);
    expect(noCred.exitCode).toBe(3);
    expect(noCred.code).toBe("auth_required");
    expect(connectCount).toBe(0);
    expect(readdirSync(scratch.path)).toEqual([]);

    sessionFile(database, { profile: "default" }).save("tok_non_owner");
    const forbiddenClient = createClient({
      baseUrl: "http://127.0.0.1:4311",
      http: async () =>
        new Response(
          JSON.stringify({
            _tag: "Forbidden",
            message: "owner_required",
            exit_code: 3,
            exit_meaning: "not found or auth missing",
          }),
          {
            status: 403,
            headers: {
              "content-type": "application/json",
              [CONTRACT_MAJOR_HEADER]: String(CONTRACT_MAJOR),
            },
          },
        ),
    });
    const forbidden = await runDiagCli(["top", "--format", "json"], {
      database,
      mode: "server",
      async connect() {
        return { client: forbiddenClient };
      },
    } as unknown as ReturnType<CommandHost["local"]>);
    expect(forbidden.exitCode).toBe(3);
    expect(forbidden.code).toBe("forbidden");
    expect(forbidden.message).toContain("Owner Session required");
  } finally {
    scratch.remove();
  }
});
