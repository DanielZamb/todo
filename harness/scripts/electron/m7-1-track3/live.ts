import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { Schema } from "effect";
import { withCleanup } from "../../../src/cleanup-error.mjs";
import { chromiumWindow } from "../../../src/electron/chromium.ts";
import { chromiumPipe } from "../../../src/electron/pipe.ts";
import { sandboxExec } from "../../../src/isolation.ts";
import {
  startGroup,
  stopGroup,
  untilAborted,
} from "../../../src/process-group.ts";
import type { Scenario } from "../../../src/scenario.ts";
import {
  runScenario,
  type ScenarioResult,
} from "../../../src/scenario-runner.ts";
import { protectScratch, withScratch } from "../../../src/scratch.ts";
import { withKeychainWatch } from "../candidate/watch.ts";
import { openControlLease } from "../control-lease.ts";
import { FORBIDDEN_M69_PORTS, validateM69Config } from "../m6-9/driver.ts";
import {
  buildTrack3LiveScenario,
  buildTrack3LiveSignInScenario,
  createTrack3LiveDriver,
  TRACK3_LIVE_BATCHES,
  TRACK3_LIVE_FIXTURE,
  type Track3ExternalWriteAction,
} from "./live-scenarios.ts";
import type { Track3BatchId } from "./partition.ts";

const ELECTRON_FLAGS = [
  "--no-sandbox",
  "--disable-gpu",
  "--use-mock-keychain",
  "--remote-debugging-pipe",
] as const;

const ReadyLine = Schema.decodeUnknownSync(
  Schema.Struct({
    name: Schema.Literal("todo-server"),
    state: Schema.Literal("ready"),
    port: Schema.Int,
  }),
);

export type Track3LiveCliArgs = {
  readonly cliBin: string;
  readonly serverBin: string;
  readonly electronBin: string;
  readonly distDir: string;
  readonly outDir: string;
  readonly batchIds: readonly Track3BatchId[];
};

/** Parses CLI arguments for the packaged M7-1 Track 3 Bucket B live runner. */
export function parseTrack3LiveCliArgs(
  argv: readonly string[],
): Track3LiveCliArgs {
  const [cliBin, serverBin, electronBin, distDir, ...rest] = argv;
  if (!cliBin || !serverBin || !electronBin || !distDir) {
    throw new Error(
      "Usage: live.ts <cliBin> <serverBin> <electronBin> <distDir> --out <outDir> [--batch <id,...>]",
    );
  }
  let outDir: string | undefined;
  const requested: Track3BatchId[] = [];
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (flag === "--out" && value) outDir = resolve(value);
    else if (flag === "--batch" && value) {
      for (const rawId of value.split(",")) {
        const found = TRACK3_LIVE_BATCHES.find((b) => b.id === rawId.trim());
        if (!found) throw new Error(`Unknown --batch ${rawId.trim()}`);
        if (!requested.includes(found.id)) requested.push(found.id);
      }
    } else throw new Error(`Unexpected Track 3 live argument ${String(flag)}`);
  }
  if (!outDir) throw new Error("--out <outDir> is required");
  return {
    cliBin: resolve(cliBin),
    serverBin: resolve(serverBin),
    electronBin: resolve(electronBin),
    distDir: resolve(distDir),
    outDir,
    batchIds:
      requested.length > 0 ? requested : TRACK3_LIVE_BATCHES.map((b) => b.id),
  };
}

type Track3LiveSeed = {
  readonly profileId: string;
  readonly credential: string;
  readonly editorTargetId: string;
};

type HttpMethod = "GET" | "POST" | "PATCH";

async function httpJson(
  url: string,
  method: HttpMethod,
  credential: string | undefined,
  body: unknown,
  signal: AbortSignal,
): Promise<unknown> {
  const res = await fetch(url, {
    method,
    headers: {
      ...(body !== undefined && { "content-type": "application/json" }),
      ...(credential && { authorization: `Bearer ${credential}` }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
    signal,
  });
  if (!res.ok)
    throw new Error(`${method} ${url} -> ${res.status}: ${await res.text()}`);
  return res.json();
}

const taskRecordOf = (v: unknown) => {
  const r = (v ?? {}) as Record<string, unknown>;
  return typeof r.task === "object" && r.task !== null
    ? (r.task as Record<string, unknown>)
    : r;
};

async function seedTrack3LiveFixtures(
  baseUrl: string,
  passphrase: string,
  signal: AbortSignal,
): Promise<Track3LiveSeed> {
  const f = TRACK3_LIVE_FIXTURE;
  const session = (await httpJson(
    `${baseUrl}/auth/sessions`,
    "POST",
    undefined,
    { passphrase },
    signal,
  )) as Record<string, unknown>;
  const credential = String(session.credential ?? "");
  assert.ok(credential.length > 0, "Missing owner credential");
  const api = (path: string, method: HttpMethod, body?: unknown) =>
    httpJson(`${baseUrl}${path}`, method, credential, body, signal);
  const profiles = (await api("/profiles", "GET")) as {
    id: string;
    name: string;
  }[];
  const profileId =
    profiles.find((p) => p.name === f.defaultProfileName)?.id ??
    profiles[0]?.id ??
    "default";
  const tp = `/profiles/${encodeURIComponent(profileId)}/tasks`;
  const create = async (payload: Record<string, unknown>) =>
    String(taskRecordOf(await api(tp, "POST", payload)).id);
  const t = f.tasks;
  const blockerId = await create({ title: t.blocker, priority: "P3" });
  const anchorId = await create({
    title: t.anchor,
    priority: "P1",
    energy: 3,
    project_name: f.projectName,
  });
  await api(`${tp}/${encodeURIComponent(anchorId)}/dependencies`, "POST", {
    blocker_id: blockerId,
    from_version: 1,
  });
  await create({
    title: t.companion,
    priority: "P2",
    project_name: f.otherProjectName,
    tag_names: [f.tagName],
  });
  const editorTargetId = await create({
    title: t.editorTarget,
    priority: "P3",
    energy: 2,
  });
  return { profileId, credential, editorTargetId };
}

async function performTrack3ExternalWrite(
  baseUrl: string,
  seed: Track3LiveSeed,
  action: Track3ExternalWriteAction,
  signal: AbortSignal,
) {
  const tp = `/profiles/${encodeURIComponent(seed.profileId)}/tasks`;
  const api = (path: string, method: HttpMethod, body?: unknown) =>
    httpJson(`${baseUrl}${path}`, method, seed.credential, body, signal);
  if (action === "bump-editor-target") {
    const taskPath = `${tp}/${encodeURIComponent(seed.editorTargetId)}`;
    const cur = taskRecordOf(await api(taskPath, "GET"));
    const title = TRACK3_LIVE_FIXTURE.editorUpdated.conflictExternalTitle;
    await api(taskPath, "PATCH", {
      from_version: Number(cur.version),
      changes: { title },
    });
    return;
  }
  const title =
    action === "create-sse-task"
      ? TRACK3_LIVE_FIXTURE.sseTasks.externalWrite
      : TRACK3_LIVE_FIXTURE.sseTasks.postReconnect;
  await api(tp, "POST", { title, priority: "P2" });
}

export type Track3LiveBatchReportRow = {
  readonly number: number;
  readonly id: Track3BatchId;
  readonly title: string;
  readonly status: ScenarioResult["kind"];
  readonly screenshot: string;
  readonly ledgerRows: readonly string[];
};

/** Builds an honest rewrite-only live report (no fabricated candidate citations). */
export function buildTrack3LiveReport(
  rows: readonly Track3LiveBatchReportRow[],
  keychainEventCount: number,
) {
  const passed = rows.filter((r) => r.status === "passed");
  const coveredRows = passed.flatMap((r) => r.ledgerRows);
  return {
    track: "m7-1-track3-electron" as const,
    mode: "rewrite-only" as const,
    batchesPassed: passed.length,
    batchesTotal: rows.length,
    coveredRowCount: coveredRows.length,
    coveredRows,
    rewriteOnlyBatches: passed.map((r) => r.id),
    pendingCandidateRows: [...coveredRows].sort(),
    batches: rows,
    keychainEventCount,
  };
}

const lsofPortPids = (port: number) =>
  spawnSync("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"], {
    encoding: "utf8",
    timeout: 5_000,
  })
    .stdout.split("\n")
    .filter((l) => /^p\d+$/u.test(l))
    .map((l) => Number(l.slice(1)));

function waitLineMatch(
  stdout: Readable,
  timeoutMs: number,
  label: string,
  onLine: (line: string) => boolean,
) {
  return new Promise<void>((res, rej) => {
    const lines = createInterface({ input: stdout });
    const t = setTimeout(() => rej(new Error(label)), timeoutMs);
    lines.on("line", (line) => {
      if (onLine(line)) {
        clearTimeout(t);
        lines.close();
        res();
      }
    });
  });
}

async function initScratchProfiles(
  profile: string,
  cliBin: string,
  cwd: string,
  env: Record<string, string>,
  signal: AbortSignal,
) {
  for (const [name, pass] of [
    [TRACK3_LIVE_FIXTURE.defaultProfileName, TRACK3_LIVE_FIXTURE.passphrase],
    [TRACK3_LIVE_FIXTURE.secondaryProfileName, undefined],
  ] as const) {
    const g = startGroup(
      [
        sandboxExec,
        "-f",
        profile,
        cliBin,
        "init",
        "--profile",
        name,
        ...(pass ? ["--password-stdin"] : []),
        "--format",
        "json",
      ],
      { cwd, env, ...(pass && { stdin: `${pass}\n` }) },
    );
    const done = await untilAborted(signal, () => g.exited);
    assert.equal(done.exitCode, 0, g.stderr);
  }
}

async function waitServerPort(stdout: Readable): Promise<number> {
  let port = 0;
  await waitLineMatch(stdout, 15_000, "todo-server ready timeout", (line) => {
    try {
      port = ReadyLine(JSON.parse(line)).port;
      return true;
    } catch {
      return false;
    }
  });
  return port;
}

async function waitElectronReady(
  child: ReturnType<typeof spawn>,
  onLeaseInherited: () => void,
) {
  let stderr = "";
  let closed = false;
  child.stderr?.on("data", (c: Buffer) => {
    stderr += c.toString("utf8");
  });
  assert.ok(child.stdout);
  await waitLineMatch(
    child.stdout,
    45_000,
    `Renderer load timeout: ${stderr}`,
    (line) => {
      if (!closed && line.includes('"kind":"electron-main-controls"')) {
        closed = true;
        assert.match(line, /inherited: all four controls reproduced/u);
        onLeaseInherited();
      }
      return line.includes('"kind":"renderer-loaded"');
    },
  );
}

const w0600 = (path: string, text: string) =>
  writeFileSync(path, text, { mode: 0o600 });

type PageWin = Awaited<ReturnType<typeof chromiumWindow>>;
type BatchMeta = (typeof TRACK3_LIVE_BATCHES)[number];

async function runElectronBatches(
  page: PageWin,
  baseUrl: string,
  seed: Track3LiveSeed,
  outDir: string,
  targets: readonly BatchMeta[],
  rows: Track3LiveBatchReportRow[],
  signal: AbortSignal,
) {
  const cmd = <T>(
    m: string,
    params: Parameters<PageWin["command"]>[1],
    s = signal,
  ) => page.command(m, params, s) as Promise<T>;
  const shotPath = (b: BatchMeta, suf = "") =>
    join(outDir, `${String(b.number).padStart(2, "0")}-${b.id}${suf}.png`);
  const capturePng = async (file: string) => {
    const { data } = await cmd<{ data: string }>("Page.captureScreenshot", {
      format: "png",
    });
    writeFileSync(file, Buffer.from(data, "base64"), { mode: 0o600 });
  };
  const driver = createTrack3LiveDriver({
    evaluateDom: async (e, s) =>
      (
        await cmd<{ result?: { value?: unknown } }>(
          "Runtime.evaluate",
          { expression: e, returnByValue: true },
          s,
        )
      ).result?.value,
    onExternalWrite: (a, s) => performTrack3ExternalWrite(baseUrl, seed, a, s),
    onCaptureBatch: async (id) => {
      const m = TRACK3_LIVE_BATCHES.find((b) => b.id === id);
      await capturePng(m ? shotPath(m) : join(outDir, `00-${id}.png`));
    },
  });
  const exec = (sc: Scenario) =>
    runScenario(sc, {
      signal,
      withSession: (u) => u({ window: page }),
      drivers: { electron: driver },
    });
  const pass = TRACK3_LIVE_FIXTURE.passphrase;
  if (targets[0]?.id !== "m71-t3-signin-and-window") {
    const signIn = await exec(buildTrack3LiveSignInScenario(pass));
    assert.equal(signIn.kind, "passed", JSON.stringify(signIn));
  }
  for (const batch of targets) {
    const res = await exec(buildTrack3LiveScenario(batch.id, pass));
    const shot = shotPath(batch);
    if (res.kind !== "passed") {
      const ax = (await page.elements(signal)).map((e) => ({
        role: e.role,
        name: e.name,
      }));
      w0600(
        shot.replace(/\.png$/u, ".ax.json"),
        `${JSON.stringify(ax, null, 2)}\n`,
      );
      await capturePng(shotPath(batch, "-failed"));
    }
    rows.push({
      number: batch.number,
      id: batch.id,
      title: batch.title,
      status: res.kind,
      screenshot: shot,
      ledgerRows: batch.ledgerRows,
    });
    assert.equal(res.kind, "passed", JSON.stringify(res));
  }
}

/** Runs packaged M7-1 Track 3 Bucket B live batches off port 14310 under A.6 Keychain watch. */
export async function runTrack3LiveWalkthrough(argv: readonly string[]) {
  const parsed = parseTrack3LiveCliArgs(argv);
  const controller = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const)
    process.once(sig, () => controller.abort(new Error(sig)));
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(240_000),
  ]);
  let launchedPort = 0;
  const events: object[] = [];
  const report = (entry: object) => {
    events.push(entry);
    process.stdout.write(`${JSON.stringify(entry)}\n`);
  };

  await withScratch("m71-t3-live", async (scratchRoot, scratchEnv) => {
    const { cliBin, serverBin, electronBin, distDir, outDir, batchIds } =
      parsed;
    const cfg = validateM69Config({
      cliBin,
      serverBin,
      electronBin,
      distDir,
      scratchHome: scratchRoot,
      port: 0,
    });
    for (const p of [cliBin, cfg.serverBin, cfg.electronBin, cfg.distDir])
      assert.ok(isAbsolute(p) && existsSync(p), `Missing path ${p}`);
    mkdirSync(outDir, { recursive: true, mode: 0o700 });
    const appDir = join(scratchRoot, "app");
    cpSync(cfg.distDir, join(appDir, "dist"), { recursive: true });
    w0600(
      join(appDir, "non-showing.cjs"),
      `const { BrowserWindow } = require("electron");\nBrowserWindow.prototype.show = function () { if (this.isVisible()) throw new Error("Visible window"); };\nrequire("./dist/desktop/main.cjs");\n`,
    );
    w0600(
      join(appDir, "package.json"),
      JSON.stringify({ name: "m71-t3-live-electron", main: "non-showing.cjs" }),
    );
    const groupEvidence = (_p: number, rem: number, unr: number) =>
      assert.equal(rem + unr, 0);
    const privateEnv = {
      ...scratchEnv,
      TODO_DB: join(scratchEnv.HOME ?? scratchRoot, "t.db"),
      TODO_PORT: "0",
    };
    const lease = await openControlLease(
      scratchRoot,
      privateEnv,
      groupEvidence,
    );
    const serverGroup = startGroup(
      [sandboxExec, "-f", lease.profile, cfg.serverBin],
      { cwd: scratchRoot, env: privateEnv, streamStdout: true },
    );
    const { stdoutStream: serverStdout, pgid: serverPgid } = serverGroup;
    assert.ok(serverPgid && serverStdout);
    try {
      const port = await waitServerPort(serverStdout);
      launchedPort = port;
      assert.ok(!FORBIDDEN_M69_PORTS.has(port), `Forbidden port ${port}`);
      const baseUrl = `http://127.0.0.1:${port}`;
      const rows: Track3LiveBatchReportRow[] = [];
      const targets = TRACK3_LIVE_BATCHES.filter((b) =>
        batchIds.includes(b.id),
      );
      const { passphrase } = TRACK3_LIVE_FIXTURE;

      await withKeychainWatch({
        root: scratchRoot,
        env: scratchEnv,
        serverPid: serverPgid,
        groupEvidence,
        signal,
        report,
        evidence: outDir,
        run: ({ owned, voided }) => ({
          async use() {
            owned.add(serverPgid);
            await initScratchProfiles(
              lease.profile,
              cliBin,
              scratchRoot,
              privateEnv,
              signal,
            );
            const seed = await seedTrack3LiveFixtures(
              baseUrl,
              passphrase,
              signal,
            );
            const child = spawn(
              sandboxExec,
              [
                "-f",
                lease.profile,
                cfg.electronBin,
                ...ELECTRON_FLAGS,
                appDir,
                "--scratch",
              ],
              {
                cwd: scratchRoot,
                env: {
                  ...privateEnv,
                  CFFIXED_USER_HOME: scratchEnv.HOME,
                  TODO_ELECTRON_CONTROLS: lease.config,
                  TODO_ELECTRON_SCRATCH_PORT: String(port),
                },
                stdio: ["pipe", "pipe", "pipe", "pipe", "pipe"],
              },
            );
            const exited = new Promise<void>((res) =>
              child.once("close", () => res()),
            );
            const [pipeIn, pipeOut] = [child.stdio[3], child.stdio[4]];
            assert.ok(
              pipeOut instanceof Readable && pipeIn instanceof Writable,
            );
            const pipe = chromiumPipe({ read: pipeOut, write: pipeIn });
            await waitElectronReady(child, () => void lease.close());
            const page = await chromiumWindow(
              pipe.send,
              pathToFileURL(join(appDir, "dist/renderer/index.html")),
              signal,
            );
            await withCleanup(
              async () => {
                assert.equal(voided(), false, "Keychain notification detected");
                await runElectronBatches(
                  page,
                  baseUrl,
                  seed,
                  outDir,
                  targets,
                  rows,
                  signal,
                );
                assert.equal(
                  voided(),
                  false,
                  "Keychain notification during run",
                );
              },
              () => pipe.close(),
              () => {
                if (child.exitCode === null) child.kill("SIGTERM");
              },
              () => untilAborted(AbortSignal.timeout(5_000), () => exited),
            );
          },
          async drain() {},
        }),
      });
      const summary = buildTrack3LiveReport(rows, events.length);
      w0600(
        join(outDir, "track3-live-report.json"),
        `${JSON.stringify(summary, null, 2)}\n`,
      );
      report({ kind: "track3-live-summary", ...summary });
    } finally {
      await protectScratch(scratchRoot, async () => {
        await lease.close();
        await stopGroup(serverPgid, groupEvidence);
      });
    }
  });
  if (launchedPort > 0) assert.deepEqual(lsofPortPids(launchedPort), []);
  assert.deepEqual(lsofPortPids(14310), []);
}

if (import.meta.main) {
  void runTrack3LiveWalkthrough(process.argv.slice(2));
}
