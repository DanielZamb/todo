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
type TimingPhases = Readonly<Record<string, number>>;
type SampleRecord = {
  readonly rttMs: number;
  readonly serverTiming: TimingPhases;
};
type HttpResult = {
  readonly status: number;
  readonly body: unknown;
  readonly record: SampleRecord;
};
type Quantiles = {
  readonly count: number;
  readonly min: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
};
type Config = {
  readonly binDir: string;
  readonly outDir: string;
  readonly samples: number;
  readonly warmup: number;
  readonly fixtures: readonly FixtureSize[];
};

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

const round3 = (n: number) => Number(n.toFixed(3));
const sha256File = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

function failUsage(msg: string): never {
  console.error(msg);
  process.exit(2);
}

function parseArgs(argv: readonly string[]): Config {
  if (argv.length < 2 || !argv[0] || !argv[1]) {
    failUsage(
      "Usage: m73-server-latency-bench.ts <rewrite-bin-dir> <out-dir> [--samples <n>] [--warmup <n>] [--fixtures ordinary,large]",
    );
  }
  const binDir = resolve(argv[0]);
  const outDir = resolve(argv[1]);
  let samples = 25;
  let warmup = 5;
  let fixtures: FixtureSize[] = ["ordinary", "large"];

  for (let i = 2; i < argv.length; i++) {
    const flag = argv[i];
    const next = argv[++i];
    if (!next) failUsage(`Missing value for ${flag}`);
    if (flag === "--samples") samples = Number(next);
    else if (flag === "--warmup") warmup = Number(next);
    else if (flag === "--fixtures") {
      fixtures = next.split(",").map((v) => {
        if (v !== "ordinary" && v !== "large")
          failUsage(`Unknown fixture: ${v}`);
        return v;
      });
    } else failUsage(`Unknown flag: ${flag}`);
  }
  assert.ok(Number.isInteger(samples) && samples > 0, "Invalid --samples");
  assert.ok(Number.isInteger(warmup) && warmup >= 0, "Invalid --warmup");
  return { binDir, outDir, samples, warmup, fixtures };
}

function nearestRank(sorted: readonly number[], p: number): number {
  const raw = Math.ceil((p / 100) * sorted.length) - 1;
  return round3(sorted[Math.min(sorted.length - 1, Math.max(0, raw))] ?? 0);
}

function summarizeNumbers(values: readonly number[]): Quantiles {
  assert.ok(values.length > 0, "Expected non-empty timing series");
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: round3(sorted[0] ?? 0),
    p50: nearestRank(sorted, 50),
    p95: nearestRank(sorted, 95),
    p99: nearestRank(sorted, 99),
    max: round3(sorted[sorted.length - 1] ?? 0),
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
  const keys = new Set<string>();
  for (const r of records) {
    for (const k of Object.keys(r.serverTiming)) keys.add(k);
  }
  const phases: Record<string, Quantiles> = {};
  for (const k of [...keys].sort()) {
    const vals = records
      .map((r) => r.serverTiming[k])
      .filter((v): v is number => v !== undefined);
    if (vals.length > 0) phases[k] = summarizeNumbers(vals);
  }
  return { rtt_ms: rtt, server_timing_ms: phases };
}

async function waitForReady(
  server: ReturnType<typeof startGroup>,
  signal: AbortSignal,
) {
  if (server.pgid === undefined) {
    await server.exited;
    throw new Error("todo-server failed to start");
  }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  while (server.running) {
    deadline.throwIfAborted();
    const first = server.stdout.split("\n")[0];
    if (server.stdout.includes("\n") && first) {
      const parsed = readySchema(JSON.parse(first));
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
): Promise<HttpResult> {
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
    record: {
      rttMs,
      serverTiming: parseServerTiming(res.headers.get("server-timing")),
    },
  };
}

async function runSeries(
  warmup: number,
  samples: number,
  step: (index: number) => Promise<SampleRecord>,
) {
  for (let i = 0; i < warmup; i++) await step(i);
  const collected: SampleRecord[] = [];
  for (let i = 0; i < samples; i++) collected.push(await step(warmup + i));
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
      const idx = this.buffer.indexOf("\n\n");
      if (idx >= 0) {
        const raw = this.buffer.slice(0, idx);
        this.buffer = this.buffer.slice(idx + 2);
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
      env: {
        ...env,
        TODO_DB: database,
        TODO_PORT: "0",
        TODO_DIAGNOSTICS_RECORDING: "1",
      },
    });

    return withCleanup(
      async () => {
        const { ready } = await waitForReady(server, signal);
        const baseUrl = `http://127.0.0.1:${ready.port}`;
        const initRes = await runGroupBytes(
          [
            sandboxExec,
            "-f",
            profile,
            cliBin,
            ..."init --profile default --password-stdin --format json".split(
              " ",
            ),
          ],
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

        const login = await httpJson(
          baseUrl,
          "POST",
          "/auth/sessions",
          200,
          undefined,
          { passphrase },
        );
        const token = (login.body as { credential: string }).credential;
        const p = "/profiles/default";
        const req = (m: string, path: string, body?: unknown) =>
          httpJson(baseUrl, m, path, 200, token, body);

        const seedIds: string[] = [];
        for (let i = 0; i < count; i++) {
          const priority = (["P1", "P2", "P3", "P4"] as const)[i % 4];
          const res = await req("POST", `${p}/tasks`, {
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
        const tp = `${p}/tasks/${primaryId}`;
        const gc = `${p}/tasks/${graphC}`;

        await req("POST", `${p}/tasks/${graphB}/dependencies`, {
          blocker_id: graphA,
          from_version: 1,
        });
        let graphCVersion = 1;
        await req("POST", `${gc}/dependencies`, {
          blocker_id: graphB,
          from_version: graphCVersion++,
        });

        let primaryVersion = 1;
        const patchPrimary = async (title: string) => {
          const r = await req("PATCH", tp, {
            from_version: primaryVersion,
            changes: { title },
          });
          const b = r.body as {
            version: number;
            operation_position: { seq: number };
          };
          primaryVersion = b.version;
          return { record: r.record, seq: b.operation_position.seq };
        };

        const series = (fn: (i: number) => Promise<SampleRecord>) =>
          runSeries(config.warmup, config.samples, fn);
        const edit = await series(
          async (i) => (await patchPrimary(`Edited ${i}`)).record,
        );

        const transition = await series(async (i) => {
          const action = i % 2 === 0 ? "complete" : "reopen";
          const r = await req("POST", `${tp}/transition`, {
            from_version: primaryVersion,
            action,
          });
          primaryVersion = (r.body as { version: number }).version;
          return r.record;
        });
        const total = config.warmup + config.samples;
        if (total % 2 === 1) {
          const r = await req("POST", `${tp}/transition`, {
            from_version: primaryVersion,
            action: "reopen",
          });
          primaryVersion = (r.body as { version: number }).version;
        }

        const created: { id: string }[] = [];
        const create = await series(async (i) => {
          const r = await req("POST", `${p}/tasks`, {
            title: `Transient ${i}`,
            priority: "P3",
          });
          created.push(r.body as { id: string });
          return r.record;
        });

        let deleteIdx = 0;
        const del = await series(async () => {
          const target = created[deleteIdx++];
          if (!target) throw new Error("Missing created task to delete");
          return (await req("DELETE", `${p}/tasks/${target.id}?from_version=1`))
            .record;
        });

        const dependSamples: SampleRecord[] = [];
        const undependSamples: SampleRecord[] = [];
        for (let i = 0; i < total; i++) {
          const addRes = await req("POST", `${gc}/dependencies`, {
            blocker_id: primaryId,
            from_version: graphCVersion,
          });
          graphCVersion = (addRes.body as { to_version: number }).to_version;
          const remRes = await req("POST", `${gc}/dependencies/remove`, {
            blocker_id: primaryId,
            from_version: graphCVersion,
          });
          graphCVersion = (remRes.body as { to_version: number }).to_version;
          if (i >= config.warmup) {
            dependSamples.push(addRes.record);
            undependSamples.push(remRes.record);
          }
        }

        const get = (path: string) =>
          series(async () => (await req("GET", path)).record);

        const listPath = `${p}/tasks?status=open&priority=P1`;
        const show = await get(tp);
        const history = await get(`${tp}/history`);
        const list = await get(listPath);
        const catalog_warm = await get(`${p}/catalog`);
        const head = (await req("GET", `${p}/catalog`)).body as {
          position: { generation: string; seq: number };
          day: string;
          stamp: string;
        };
        const cq = new URLSearchParams({
          known_generation: head.position.generation,
          known_seq: String(head.position.seq),
          known_day: head.day,
          known_stamp: head.stamp,
        }).toString();
        const catalog_unchanged = await get(`${p}/catalog?${cq}`);
        const graph = await get(`${gc}/graph`);
        const diagnostics = await get("/diagnostics");
        const diagnostics_detail = await get("/diagnostics?detail=true");

        const sseAbort = new AbortController();
        const sseRes = await fetch(`${baseUrl}${p}/patches`, {
          headers: {
            authorization: `Bearer ${token}`,
            accept: "text/event-stream",
          },
          signal: AbortSignal.any([signal, sseAbort.signal]),
        });
        const sseWaiter = new PatchSseWaiter(sseRes);
        const sseEndToEndMs: number[] = [];
        try {
          await sseWaiter.consumeBootstrap();
          for (let i = 0; i < config.warmup + config.samples; i++) {
            const tStart = performance.now();
            const wrote = await patchPrimary(`SSE edit ${i}`);
            const tPatch = await sseWaiter.waitForSeq(wrote.seq);
            if (i >= config.warmup) sseEndToEndMs.push(tPatch - tStart);
          }
        } finally {
          sseAbort.abort();
          await sseWaiter.close().catch(() => undefined);
        }

        const concurrentReadSamples: SampleRecord[] = [];
        const concurrentWriteSamples: SampleRecord[] = [];
        let writingActive = true;
        const readPaths = [tp, listPath, `${p}/catalog`, `${gc}/graph`];
        const readers = Array.from({ length: 4 }, (_, readerIdx) =>
          (async () => {
            let iter = 0;
            while (writingActive) {
              const path = readPaths[
                (readerIdx + iter++) % readPaths.length
              ] as string;
              concurrentReadSamples.push((await req("GET", path)).record);
            }
          })(),
        );
        try {
          for (let i = 0; i < config.samples; i++) {
            concurrentWriteSamples.push(
              (await patchPrimary(`Concurrent ${i}`)).record,
            );
          }
        } finally {
          writingActive = false;
          await Promise.all(readers);
        }

        const reqProfiler = async (path: string) => {
          for (let attempt = 0; attempt < 30; attempt++) {
            const res = await fetch(`${baseUrl}${path}`, {
              headers: { authorization: `Bearer ${token}` },
              signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
            });
            const text = await res.text();
            if (res.status === 200) return JSON.parse(text) as unknown;
            assert.equal(res.status, 503, `${path} (${res.status}): ${text}`);
            await delay(200, undefined, { signal });
          }
          throw new Error(`Profiler busy after retries: ${path}`);
        };
        const runsRes = (await reqProfiler("/diagnostics/profiler/runs")) as {
          runs: Array<{ run: { run_id: string } }>;
        };
        const latestRunId = runsRes.runs[0]?.run.run_id;
        const runShow = latestRunId
          ? await reqProfiler(`/diagnostics/profiler/runs/${latestRunId}`)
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
          catalog_warm,
          catalog_unchanged,
          graph,
          diagnostics,
          diagnostics_detail,
        };
        const budgetViolations = Object.entries(routes)
          .filter(([, s]) => s.rtt_ms.p50 > 20 || s.rtt_ms.p99 > 300)
          .map(([route, s]) => ({
            route,
            p50_ms: s.rtt_ms.p50,
            p99_ms: s.rtt_ms.p99,
          }));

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
  for (const fixture of config.fixtures) {
    results.push(await measureFixture(config, fixture));
  }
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
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, {
    mode: 0o600,
  });
  process.stdout.write(`${JSON.stringify({ outPath, digests, results })}\n`);
}

await main();
