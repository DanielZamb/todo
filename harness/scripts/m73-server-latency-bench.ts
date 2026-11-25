import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Schema } from "effect";
import { withCleanup } from "../src/cleanup-error.mjs";
import { proveIsolation, sandboxExec } from "../src/isolation.ts";
import { loopbackPort } from "../src/listener.ts";
import {
  type GroupEvidence,
  runGroupBytes,
  startGroup,
  stopGroup,
} from "../src/process-group.ts";
import { protectScratch, withScratch } from "../src/scratch.ts";

type FixtureSize = "ordinary" | "large";

const readySchema = Schema.decodeUnknownSync(
  Schema.Struct({
    name: Schema.Literal("todo-server"),
    build: Schema.NonEmptyString,
    state: Schema.Literal("ready"),
    port: Schema.Int,
    engine: Schema.Struct({
      version: Schema.NonEmptyString,
      sourceId: Schema.NonEmptyString,
    }),
  }),
);

type Config = {
  readonly binDir: string;
  readonly outDir: string;
  readonly samples: number;
  readonly warmup: number;
  readonly fixtures: readonly FixtureSize[];
};

function parseArgs(argv: readonly string[]): Config {
  if (argv.length < 2 || !argv[0] || !argv[1]) {
    console.error(
      "Usage: m73-server-latency-bench.ts <rewrite-bin-dir> <out-dir> [--samples <n>] [--warmup <n>] [--fixtures ordinary,large]",
    );
    process.exit(2);
  }
  const binDir = resolve(argv[0]);
  const outDir = resolve(argv[1]);
  let samples = 25;
  let warmup = 5;
  let fixtures: FixtureSize[] = ["ordinary", "large"];

  for (let i = 2; i < argv.length; i++) {
    const flag = argv[i];
    const next = argv[++i];
    if (!next) {
      console.error(`Missing value for ${flag}`);
      process.exit(2);
    }
    if (flag === "--samples") samples = Number(next);
    else if (flag === "--warmup") warmup = Number(next);
    else if (flag === "--fixtures") {
      fixtures = next.split(",").map((v) => {
        if (v !== "ordinary" && v !== "large") {
          console.error(`Unknown fixture: ${v}`);
          process.exit(2);
        }
        return v;
      });
    } else {
      console.error(`Unknown flag: ${flag}`);
      process.exit(2);
    }
  }
  assert.ok(Number.isInteger(samples) && samples > 0, "Invalid --samples");
  assert.ok(Number.isInteger(warmup) && warmup >= 0, "Invalid --warmup");
  return { binDir, outDir, samples, warmup, fixtures };
}

type TimingPhases = Readonly<Record<string, number>>;
type SampleRecord = { readonly rttMs: number; readonly serverTiming: TimingPhases };
type Quantiles = {
  readonly count: number;
  readonly min: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
};

function nearestRank(sorted: readonly number[], p: number): number {
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number((sorted[index] ?? 0).toFixed(3));
}

function summarizeNumbers(values: readonly number[]): Quantiles {
  assert.ok(values.length > 0, "Expected non-empty timing series");
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: Number((sorted[0] ?? 0).toFixed(3)),
    p50: nearestRank(sorted, 50),
    p95: nearestRank(sorted, 95),
    p99: nearestRank(sorted, 99),
    max: Number((sorted[sorted.length - 1] ?? 0).toFixed(3)),
  };
}

function parseServerTiming(header: string | null): TimingPhases {
  if (!header) return {};
  const phases: Record<string, number> = {};
  for (const part of header.split(",")) {
    const match = /^\s*([a-z0-9_-]+)\s*;\s*dur=([0-9.]+)/iu.exec(part);
    if (match?.[1] && match[2]) phases[match[1]] = Number(match[2]);
  }
  return phases;
}

function summarizeSeries(records: readonly SampleRecord[]) {
  const rtt = summarizeNumbers(records.map((r) => r.rttMs));
  const phaseKeys = new Set<string>();
  for (const r of records) for (const key of Object.keys(r.serverTiming)) phaseKeys.add(key);
  const phases: Record<string, Quantiles> = {};
  for (const key of [...phaseKeys].sort()) {
    const vals = records.map((r) => r.serverTiming[key]).filter((v): v is number => v !== undefined);
    if (vals.length > 0) phases[key] = summarizeNumbers(vals);
  }
  return { rtt_ms: rtt, server_timing_ms: phases };
}

const sha256File = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

async function waitForReady(server: ReturnType<typeof startGroup>, signal: AbortSignal) {
  if (server.pgid === undefined) {
    await server.exited;
    throw new Error("todo-server failed to start");
  }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  while (server.running) {
    deadline.throwIfAborted();
    const firstLine = server.stdout.split("\n")[0];
    if (server.stdout.includes("\n") && firstLine) {
      const parsed = readySchema(JSON.parse(firstLine));
      const port = loopbackPort(server.pgid);
      if (port === parsed.port) {
        assert.ok(port > 0 && port !== 4310 && port !== 14310);
        return { pgid: server.pgid, ready: parsed };
      }
    }
    await delay(25, undefined, { signal: deadline });
  }
  throw new Error(`todo-server exited (${server.status}): ${server.stderr}`);
}

async function httpJson(
  baseUrl: string,
  method: string,
  path: string,
  expectedStatus: number,
  bearer?: string,
  payload?: unknown,
): Promise<{ readonly status: number; readonly body: unknown; readonly record: SampleRecord }> {
  const headers: Record<string, string> = {
    ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    ...(payload === undefined ? {} : { "content-type": "application/json" }),
  };
  const started = performance.now();
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  const rttMs = performance.now() - started;
  assert.equal(res.status, expectedStatus, `${method} ${path}: ${text}`);
  return {
    status: res.status,
    body: text ? (JSON.parse(text) as unknown) : null,
    record: { rttMs, serverTiming: parseServerTiming(res.headers.get("server-timing")) },
  };
}

async function runSeries<T>(
  warmup: number,
  samples: number,
  step: (index: number) => Promise<{ readonly record: SampleRecord; readonly value: T }>,
) {
  for (let i = 0; i < warmup; i++) await step(i);
  const collected: SampleRecord[] = [];
  for (let i = 0; i < samples; i++) collected.push((await step(warmup + i)).record);
  return summarizeSeries(collected);
}

class PatchSseWaiter {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly decoder = new TextDecoder();
  private buffer = "";

  constructor(response: Response) {
    assert.equal(response.status, 200);
    assert.ok(response.body, "Expected SSE stream body");
    this.reader = response.body.getReader();
  }

  private async nextFrame(): Promise<{ event: string; data: string }> {
    for (;;) {
      const boundary = this.buffer.indexOf("\n\n");
      if (boundary >= 0) {
        const raw = this.buffer.slice(0, boundary);
        this.buffer = this.buffer.slice(boundary + 2);
        if (raw.startsWith(":")) continue;
        let event = "";
        let data = "";
        for (const line of raw.split("\n")) {
          if (line.startsWith("event: ")) event = line.slice(7);
          else if (line.startsWith("data: ")) data = line.slice(6);
        }
        return { event, data };
      }
      const chunk = await this.reader.read();
      assert.equal(chunk.done, false, "SSE ended unexpectedly");
      this.buffer += this.decoder.decode(chunk.value, { stream: true });
    }
  }

  async consumeBootstrap() {
    assert.equal((await this.nextFrame()).event, "bootstrap");
  }

  async waitForSeq(targetSeq: number): Promise<number> {
    for (;;) {
      const frame = await this.nextFrame();
      if (frame.event !== "patch") continue;
      const parsed = JSON.parse(frame.data) as { through?: { seq?: number } };
      if ((parsed.through?.seq ?? 0) >= targetSeq) {
        assert.equal(parsed.through?.seq, targetSeq);
        return performance.now();
      }
    }
  }

  close() {
    return this.reader.cancel();
  }
}

async function measureFixture(config: Config, size: FixtureSize) {
  const count = size === "ordinary" ? 40 : 480;
  const passphrase = `m73-bench-${randomUUID()}`;
  const groups: { pgid: number; remaining: number; unreaped: number }[] = [];
  const onExit: GroupEvidence = (pgid, remaining, unreaped) => {
    groups.push({ pgid, remaining, unreaped });
    assert.equal(remaining + unreaped, 0);
  };
  const serverBin = join(config.binDir, "todo-server");
  const cliBin = join(config.binDir, "todo");

  return withScratch(`m73-${size}`, async (root, env) => {
    const signal = AbortSignal.timeout(180_000);
    const profile = await proveIsolation(root, env, undefined, onExit);
    const database = join(root, "todo.db");
    const server = startGroup([sandboxExec, "-f", profile, serverBin], {
      cwd: root,
      env: { ...env, TODO_DB: database, TODO_PORT: "0", TODO_DIAGNOSTICS_RECORDING: "1" },
    });

    return withCleanup(
      async () => {
        const { ready } = await waitForReady(server, signal);
        const baseUrl = `http://127.0.0.1:${ready.port}`;
        const initRes = await runGroupBytes(
          [sandboxExec, "-f", profile, cliBin, "init", "--profile", "default", "--password-stdin", "--format", "json"],
          {
            cwd: root,
            env: { ...env, TODO_DB: database },
            stdin: `${passphrase}\n`,
            timeoutMs: 30_000,
            signal,
            evidence: onExit,
          },
        );
        assert.equal(initRes.exitCode, 0, initRes.stderrBytes.toString("utf8"));

        const login = await httpJson(baseUrl, "POST", "/auth/sessions", 200, undefined, { passphrase });
        const token = (login.body as { credential: string }).credential;

        const seedIds: string[] = [];
        for (let i = 0; i < count; i++) {
          const priority = (["P1", "P2", "P3", "P4"] as const)[i % 4];
          const res = await httpJson(baseUrl, "POST", "/profiles/default/tasks", 200, token, {
            title: `${size} task ${i} benchmark`,
            priority,
            project_name: `Project ${(i % 4) + 1}`,
            tag_names: [`tag-${(i % 6) + 1}`],
            energy: (i % 5) + 1,
          });
          seedIds.push((res.body as { id: string }).id);
        }

        const primaryId = seedIds[0] as string;
        const graphA = seedIds[1] as string;
        const graphB = seedIds[2] as string;
        const graphC = seedIds[3] as string;
        await httpJson(baseUrl, "POST", `/profiles/default/tasks/${graphB}/dependencies`, 200, token, {
          blocker_id: graphA,
          from_version: 1,
        });
        let graphCVersion = 1;
        await httpJson(baseUrl, "POST", `/profiles/default/tasks/${graphC}/dependencies`, 200, token, {
          blocker_id: graphB,
          from_version: graphCVersion++,
        });

        let primaryVersion = 1;
        const edit = await runSeries(config.warmup, config.samples, async (i) => {
          const r = await httpJson(baseUrl, "PATCH", `/profiles/default/tasks/${primaryId}`, 200, token, {
            from_version: primaryVersion,
            changes: { title: `Edited ${i}` },
          });
          primaryVersion = (r.body as { version: number }).version;
          return { record: r.record, value: primaryVersion };
        });

        const transition = await runSeries(config.warmup, config.samples, async (i) => {
          const action = i % 2 === 0 ? "complete" : "reopen";
          const r = await httpJson(baseUrl, "POST", `/profiles/default/tasks/${primaryId}/transition`, 200, token, {
            from_version: primaryVersion,
            action,
          });
          primaryVersion = (r.body as { version: number }).version;
          return { record: r.record, value: primaryVersion };
        });
        if ((config.warmup + config.samples) % 2 === 1) {
          const reopened = await httpJson(
            baseUrl,
            "POST",
            `/profiles/default/tasks/${primaryId}/transition`,
            200,
            token,
            { from_version: primaryVersion, action: "reopen" },
          );
          primaryVersion = (reopened.body as { version: number }).version;
        }

        const createdForDelete: { id: string }[] = [];
        const create = await runSeries(config.warmup, config.samples, async (i) => {
          const r = await httpJson(baseUrl, "POST", "/profiles/default/tasks", 200, token, {
            title: `Transient ${i}`,
            priority: "P3",
          });
          createdForDelete.push(r.body as { id: string });
          return { record: r.record, value: r.body };
        });

        let deleteIdx = 0;
        const del = await runSeries(config.warmup, config.samples, async () => {
          const target = createdForDelete[deleteIdx++];
          if (!target) throw new Error("Missing created task to delete");
          const r = await httpJson(baseUrl, "DELETE", `/profiles/default/tasks/${target.id}?from_version=1`, 200, token);
          return { record: r.record, value: r.body };
        });

        const dependSamples: SampleRecord[] = [];
        const undependSamples: SampleRecord[] = [];
        for (let i = 0; i < config.warmup + config.samples; i++) {
          const addRes = await httpJson(baseUrl, "POST", `/profiles/default/tasks/${graphC}/dependencies`, 200, token, {
            blocker_id: primaryId,
            from_version: graphCVersion,
          });
          graphCVersion = (addRes.body as { to_version: number }).to_version;
          const remRes = await httpJson(
            baseUrl,
            "POST",
            `/profiles/default/tasks/${graphC}/dependencies/remove`,
            200,
            token,
            { blocker_id: primaryId, from_version: graphCVersion },
          );
          graphCVersion = (remRes.body as { to_version: number }).to_version;
          if (i >= config.warmup) {
            dependSamples.push(addRes.record);
            undependSamples.push(remRes.record);
          }
        }

        const getSeries = (path: string) =>
          runSeries(config.warmup, config.samples, async () => {
            const r = await httpJson(baseUrl, "GET", path, 200, token);
            return { record: r.record, value: r.body };
          });

        const show = await getSeries(`/profiles/default/tasks/${primaryId}`);
        const history = await getSeries(`/profiles/default/tasks/${primaryId}/history`);
        const list = await getSeries("/profiles/default/tasks?status=open&priority=P1");
        const catalogWarm = await getSeries("/profiles/default/catalog");

        const head = (await httpJson(baseUrl, "GET", "/profiles/default/catalog", 200, token)).body as {
          position: { generation: string; seq: number };
          day: string;
          stamp: string;
        };
        const catalogQuery = new URLSearchParams({
          known_generation: head.position.generation,
          known_seq: String(head.position.seq),
          known_day: head.day,
          known_stamp: head.stamp,
        }).toString();
        const catalogUnchanged = await getSeries(`/profiles/default/catalog?${catalogQuery}`);
        const graph = await getSeries(`/profiles/default/tasks/${graphC}/graph`);
        const diagnostics = await getSeries("/diagnostics");
        const diagnosticsDetail = await getSeries("/diagnostics?detail=true");

        const sseAbort = new AbortController();
        const sseRes = await fetch(`${baseUrl}/profiles/default/patches`, {
          headers: { authorization: `Bearer ${token}`, accept: "text/event-stream" },
          signal: AbortSignal.any([signal, sseAbort.signal]),
        });
        const sseWaiter = new PatchSseWaiter(sseRes);
        const sseEndToEndMs: number[] = [];
        try {
          await sseWaiter.consumeBootstrap();
          for (let i = 0; i < config.warmup + config.samples; i++) {
            const tStart = performance.now();
            const res = await httpJson(baseUrl, "PATCH", `/profiles/default/tasks/${primaryId}`, 200, token, {
              from_version: primaryVersion,
              changes: { title: `SSE edit ${i}` },
            });
            const wrote = res.body as { version: number; operation_position: { seq: number } };
            primaryVersion = wrote.version;
            const tPatch = await sseWaiter.waitForSeq(wrote.operation_position.seq);
            if (i >= config.warmup) sseEndToEndMs.push(tPatch - tStart);
          }
        } finally {
          sseAbort.abort();
          await sseWaiter.close().catch(() => undefined);
        }

        const concurrentReadSamples: SampleRecord[] = [];
        const concurrentWriteSamples: SampleRecord[] = [];
        let writingActive = true;
        const readers = Array.from({ length: 4 }, (_, readerIdx) =>
          (async () => {
            const paths = [
              `/profiles/default/tasks/${primaryId}`,
              "/profiles/default/tasks?status=open&priority=P1",
              "/profiles/default/catalog",
              `/profiles/default/tasks/${graphC}/graph`,
            ];
            let iter = 0;
            while (writingActive) {
              const path = paths[(readerIdx + iter++) % paths.length] as string;
              concurrentReadSamples.push((await httpJson(baseUrl, "GET", path, 200, token)).record);
            }
          })(),
        );
        try {
          for (let i = 0; i < config.samples; i++) {
            const w = await httpJson(baseUrl, "PATCH", `/profiles/default/tasks/${primaryId}`, 200, token, {
              from_version: primaryVersion,
              changes: { title: `Concurrent ${i}` },
            });
            primaryVersion = (w.body as { version: number }).version;
            concurrentWriteSamples.push(w.record);
          }
        } finally {
          writingActive = false;
          await Promise.all(readers);
        }

        const runsRes = (await httpJson(baseUrl, "GET", "/diagnostics/profiler/runs", 200, token)).body as {
          runs: Array<{ run: { run_id: string }; events: number; batches: number }>;
        };
        const latestRunId = runsRes.runs[0]?.run.run_id;
        const runShow = latestRunId
          ? (await httpJson(baseUrl, "GET", `/diagnostics/profiler/runs/${latestRunId}`, 200, token)).body
          : null;

        const routes = {
          create,
          edit,
          transition,
          delete: del,
          depend: summarizeSeries(dependSamples),
          undepend: summarizeSeries(undependSamples),
          show,
          history,
          list,
          catalog_warm: catalogWarm,
          catalog_unchanged: catalogUnchanged,
          graph,
          diagnostics,
          diagnostics_detail: diagnosticsDetail,
        };
        const budgetViolations = Object.entries(routes)
          .filter(([, series]) => series.rtt_ms.p50 > 20 || series.rtt_ms.p99 > 300)
          .map(([route, series]) => ({ route, p50_ms: series.rtt_ms.p50, p99_ms: series.rtt_ms.p99 }));

        return {
          fixture: size,
          seeded_tasks: count,
          engine: ready.engine,
          routes,
          sse_patch_commit_to_frame_ms: summarizeNumbers(sseEndToEndMs),
          concurrent_contention: {
            writes: summarizeSeries(concurrentWriteSamples),
            reads: summarizeSeries(concurrentReadSamples),
          },
          within_budget: budgetViolations.length === 0,
          budget_violations: budgetViolations,
          groups_checked: groups.length,
          profiler_summary: runShow,
        };
      },
      () => protectScratch(root, () => stopGroup(server.pgid, onExit)),
    );
  });
}

async function main() {
  const config = parseArgs(process.argv.slice(2));
  mkdirSync(config.outDir, { recursive: true, mode: 0o700 });
  const digests = {
    server: sha256File(join(config.binDir, "todo-server")),
    cli: sha256File(join(config.binDir, "todo")),
    engine: sha256File(join(config.binDir, "libtodo-sqlite3.dylib")),
  };
  const results = [];
  for (const fixture of config.fixtures) results.push(await measureFixture(config, fixture));
  const report = {
    benchmark: "m7-3-server-latency",
    generated_at: new Date().toISOString(),
    budget_ms: { median: 20, p99: 300 },
    samples: config.samples,
    warmup: config.warmup,
    digests,
    results,
  };
  const outPath = join(config.outDir, "m73-latency-report.json");
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  process.stdout.write(`${JSON.stringify({ outPath, digests, results })}\n`);
}

await main();
