import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { Schema } from "effect";
import {
  readCandidate15Health,
  readCandidate15Version,
} from "../src/candidate15-identity.ts";
import { requestCandidate15 } from "../src/candidate15-request.ts";
import { withCleanup } from "../src/cleanup-error.mjs";
import { proveIsolation, sandboxExec } from "../src/isolation.ts";
import { loopbackPort } from "../src/listener.ts";
import {
  type BatchSideRun,
  compareBatchPair,
  type SseFrameObservation,
  type SseStreamObservation,
} from "../src/m71-offer8-model.ts";
import { PendingOperations } from "../src/pending-operations.ts";
import {
  type GroupEvidence,
  runGroupBytes,
  startGroup,
  stopGroup,
} from "../src/process-group.ts";
import { protectScratch, withScratch } from "../src/scratch.ts";
import { startSseConnection } from "../src/sse/connection.ts";

export interface PairCliArgs {
  readonly candidateDir: string;
  readonly rewriteDir: string;
  readonly outDir: string;
}

export interface BinaryDigests {
  readonly candidate: { readonly cli: string; readonly server: string };
  readonly rewrite: {
    readonly cli: string;
    readonly server: string;
    readonly engine: string;
  };
}

export interface HttpReply {
  readonly status: number;
  readonly contentType: string | null;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly rawText: string;
}

export interface OpenSseHandle {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly readNext: () => Promise<SseFrameObservation | null>;
  readonly readUntil: (
    predicate: (frame: SseFrameObservation) => boolean,
    maxFrames?: number,
  ) => Promise<{
    readonly frames: SseFrameObservation[];
    readonly ended: boolean;
  }>;
  readonly close: () => Promise<void>;
}

export interface SideHarnessContext {
  readonly side: "candidate" | "rewrite";
  readonly root: string;
  readonly env: { HOME: string; TMPDIR: string; PATH: string; LANG: string };
  readonly profile: string;
  readonly database: string;
  readonly port: number;
  readonly baseUrl: string;
  readonly passphrase: string;
  readonly binaryPaths: { readonly cli: string; readonly server: string };
  readonly request: (
    path: string,
    method?: string,
    bearer?: string,
    json?: unknown,
    extraHeaders?: Record<string, string>,
  ) => Promise<HttpReply>;
  readonly openSse: (
    path: string,
    bearer?: string,
    extraHeaders?: Record<string, string>,
    timeoutMs?: number,
  ) => Promise<
    | { readonly kind: "stream"; readonly stream: OpenSseHandle }
    | {
        readonly kind: "response";
        readonly status: number;
        readonly headers: Record<string, string>;
        readonly body: unknown;
      }
  >;
  readonly runCli: (
    argv: readonly string[],
    stdin?: string,
  ) => Promise<{
    readonly exitCode: number | null;
    readonly stdout: string;
    readonly stderr: string;
  }>;
  readonly runServerBin: (
    argv: readonly string[],
    envOverrides?: Record<string, string>,
  ) => Promise<{
    readonly exitCode: number | null;
    readonly stdout: string;
    readonly stderr: string;
  }>;
  readonly initProfile: (
    name: string,
    withPassphrase?: boolean,
  ) => Promise<void>;
  readonly signIn: (pass: string) => Promise<string>;
}

const sha256File = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

export function digestsFor(side: "candidate" | "rewrite", dir: string) {
  const cli = join(dir, "todo");
  const server = join(dir, "todo-server");
  const base = { cli: sha256File(cli), server: sha256File(server) };
  if (side === "candidate") return base;
  return { ...base, engine: sha256File(join(dir, "libtodo-sqlite3.dylib")) };
}

export function parsePairCliArgs(scriptName: string): {
  readonly args: PairCliArgs;
  readonly initialDigests: BinaryDigests;
} {
  const argv = process.argv.slice(2);
  if (argv.length !== 3 || !argv[0] || !argv[1] || !argv[2]) {
    console.error(
      `Usage: ${scriptName} <c15-bin-dir> <rewrite-bin-dir> <out-dir>`,
    );
    process.exit(2);
  }
  const candidateDir = resolve(argv[0]);
  const rewriteDir = resolve(argv[1]);
  const outDir = resolve(argv[2]);
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const initialDigests: BinaryDigests = {
    candidate: digestsFor("candidate", candidateDir),
    rewrite: {
      ...digestsFor("rewrite", rewriteDir),
      engine: sha256File(join(rewriteDir, "libtodo-sqlite3.dylib")),
    },
  };
  return { args: { candidateDir, rewriteDir, outDir }, initialDigests };
}

async function waitForListener(
  side: "candidate" | "rewrite",
  server: ReturnType<typeof startGroup>,
  signal: AbortSignal,
) {
  if (server.pgid === undefined) {
    await server.exited;
    throw new Error(`${side} todo-server did not start`);
  }
  const startup = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  while (server.running) {
    startup.throwIfAborted();
    const port = loopbackPort(server.pgid);
    if (
      port !== undefined &&
      (side === "candidate" || server.stdout.includes('"state":"ready"'))
    ) {
      assert.ok(port > 0 && port !== 4310 && port !== 14310);
      return { pgid: server.pgid, port };
    }
    await delay(30, undefined, { signal: startup });
  }
  throw new Error(
    `${side} todo-server exited before listening (${server.status}): ${server.stderr}`,
  );
}

const IssuedCred = Schema.decodeUnknownSync(
  Schema.Struct({ credential: Schema.NonEmptyString }),
);

export async function runIsolatedServerSide<T>(
  side: "candidate" | "rewrite",
  binDir: string,
  label: string,
  signal: AbortSignal,
  groups: { pgid: number; remaining: number; unreaped: number }[],
  ports: number[],
  run: (ctx: SideHarnessContext) => Promise<T>,
  postStopRead?: (database: string, result: T) => Promise<void> | void,
): Promise<T> {
  const passphrase = `m71-${label}-${randomUUID()}`;
  const binaryPaths = {
    cli: join(binDir, "todo"),
    server: join(binDir, "todo-server"),
  };
  const onGroupExit: GroupEvidence = (pgid, remaining, unreaped) => {
    groups.push({ pgid, remaining, unreaped });
    assert.equal(remaining + unreaped, 0);
  };

  return withScratch(`m71-${label}-${side}`, async (root, env) => {
    const profile = await proveIsolation(root, env, undefined, onGroupExit);
    const database = join(root, "todo.db");
    const serverEnv = { ...env, TODO_DB: database, TODO_PORT: "0" };
    const server = startGroup(
      [sandboxExec, "-f", profile, binaryPaths.server],
      {
        cwd: root,
        env: serverEnv,
      },
    );
    const pending = new PendingOperations();
    let result!: T;

    await withCleanup(
      async () => {
        const { port } = await waitForListener(side, server, signal);
        ports.push(port);
        const baseUrl = `http://127.0.0.1:${port}`;
        const cliEnv = {
          ...env,
          TODO_DB: database,
          TODO_SERVER_URL: baseUrl,
        };

        const runCli = async (argv: readonly string[], stdin?: string) => {
          const res = await runGroupBytes(
            [sandboxExec, "-f", profile, binaryPaths.cli, ...argv],
            {
              cwd: root,
              env: cliEnv,
              timeoutMs: 15_000,
              signal,
              evidence: onGroupExit,
              ...(stdin !== undefined ? { stdin } : {}),
            },
          );
          return {
            exitCode: res.exitCode,
            stdout: res.stdoutBytes.toString("utf8"),
            stderr: res.stderrBytes.toString("utf8"),
          };
        };

        const runServerBin = async (
          argv: readonly string[],
          envOverrides: Record<string, string> = {},
        ) => {
          const res = await runGroupBytes(
            [sandboxExec, "-f", profile, binaryPaths.server, ...argv],
            {
              cwd: root,
              env: { ...env, ...envOverrides },
              timeoutMs: 15_000,
              signal,
              evidence: onGroupExit,
            },
          );
          return {
            exitCode: res.exitCode,
            stdout: res.stdoutBytes.toString("utf8"),
            stderr: res.stderrBytes.toString("utf8"),
          };
        };

        const request = async (
          path: string,
          method = "GET",
          bearer?: string,
          json?: unknown,
          extraHeaders: Record<string, string> = {},
        ): Promise<HttpReply> => {
          const headers = new Headers(extraHeaders);
          if (bearer !== undefined)
            headers.set("authorization", `Bearer ${bearer}`);
          if (json !== undefined && !headers.has("content-type"))
            headers.set("content-type", "application/json");
          const response = await pending.track(
            requestCandidate15({
              root,
              env,
              profile,
              port,
              path,
              options: {
                method,
                headers,
                ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
                signal,
              },
              signal,
              evidence: onGroupExit,
            }),
            () => false,
          );
          const rawText = await response.text();
          let body: unknown = null;
          if (rawText.length > 0) {
            try {
              body = JSON.parse(rawText);
            } catch {
              body = rawText;
            }
          }
          const respHeaders: Record<string, string> = {};
          for (const [k, v] of response.headers.entries()) {
            respHeaders[k.toLowerCase()] = v;
          }
          return {
            status: response.status,
            contentType: response.headers.get("content-type"),
            headers: respHeaders,
            body,
            rawText,
          };
        };

        const openSse = async (
          path: string,
          bearer?: string,
          extraHeaders: Record<string, string> = {},
          timeoutMs = 20_000,
        ) => {
          const headers = new Headers(extraHeaders);
          if (bearer !== undefined)
            headers.set("authorization", `Bearer ${bearer}`);
          const tracks: Promise<void>[] = [];
          const opened = await startSseConnection({
            root,
            env,
            profile,
            port,
            path,
            options: { headers, signal, timeoutMs },
            signal,
            evidence: onGroupExit,
            trackCleanup: (closed) => {
              tracks.push(closed);
              void pending.track(closed, () => false).catch(() => undefined);
            },
          });
          const headerMap: Record<string, string> = {};
          for (const [k, v] of opened.headers.entries()) {
            headerMap[k.toLowerCase()] = v;
          }
          if (opened.kind === "response") {
            return {
              kind: "response" as const,
              status: opened.status,
              headers: headerMap,
              body: opened.body,
            };
          }
          const handle: OpenSseHandle = {
            status: opened.status,
            headers: headerMap,
            readNext: async () => {
              const item = await opened.stream.read();
              if (item.kind === "end") return null;
              return {
                event: item.frame.event,
                ...(item.frame.id !== undefined ? { id: item.frame.id } : {}),
                data: item.frame.data,
              };
            },
            readUntil: async (predicate, maxFrames = 64) => {
              const frames: SseFrameObservation[] = [];
              let ended = false;
              while (frames.length < maxFrames) {
                const next = await handle.readNext();
                if (next === null) {
                  ended = true;
                  break;
                }
                frames.push(next);
                if (predicate(next)) break;
              }
              return { frames, ended };
            },
            close: async () => {
              await opened.stream.close();
              await Promise.allSettled(tracks);
            },
          };
          return { kind: "stream" as const, stream: handle };
        };

        const health = await requestCandidate15({
          root,
          env,
          profile,
          port,
          path: "/health",
          options: { method: "GET", signal },
          signal,
          evidence: onGroupExit,
        });
        if (side === "candidate") {
          const ver = await runCli(["--version"]);
          const { build } = readCandidate15Version({
            exitCode: ver.exitCode,
            stdout: ver.stdout,
          });
          await readCandidate15Health(health, build);
        } else {
          assert.equal(health.status, 200);
        }

        const initProfile = async (name: string, withPassphrase = false) => {
          const args = withPassphrase
            ? [
                "init",
                "--profile",
                name,
                "--password-stdin",
                "--format",
                "json",
              ]
            : ["init", "--profile", name, "--format", "json"];
          const initRes = await runCli(
            args,
            withPassphrase ? `${passphrase}\n` : undefined,
          );
          assert.equal(initRes.exitCode, 0, initRes.stderr);
        };

        const signIn = async (pass: string) => {
          const res = await request("/auth/sessions", "POST", undefined, {
            passphrase: pass,
          });
          assert.equal(res.status, 200, res.rawText);
          return IssuedCred(res.body).credential;
        };

        result = await run({
          side,
          root,
          env,
          profile,
          database,
          port,
          baseUrl,
          passphrase,
          binaryPaths,
          request,
          openSse,
          runCli,
          runServerBin,
          initProfile,
          signIn,
        });
      },
      () => pending.finish(),
      () => protectScratch(root, () => stopGroup(server.pgid, onGroupExit)),
    );

    if (postStopRead) {
      await postStopRead(database, result);
    }
    return result;
  });
}

export function readStoppedDb<T>(database: string, fn: (db: Database) => T): T {
  const readTarget =
    !existsSync(`${database}-wal`) && !existsSync(`${database}-shm`)
      ? `${pathToFileURL(database).href}?immutable=1`
      : database;
  const db = new Database(readTarget, { readonly: true, strict: true });
  try {
    return fn(db);
  } finally {
    db.close(true);
  }
}

export function pickSseHeaders(
  headers: Record<string, string>,
): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const key of ["cache-control", "content-type"]) {
    if (headers[key] !== undefined) picked[key] = headers[key];
  }
  return picked;
}

export function buildSseObs(
  id: string,
  status: number,
  headers: Record<string, string>,
  frames: readonly SseFrameObservation[],
  ended: boolean,
): SseStreamObservation {
  return { id, status, headers: pickSseHeaders(headers), frames, ended };
}

export function finalizeBatchPair(
  args: PairCliArgs,
  initialDigests: BinaryDigests,
  candidate: BatchSideRun,
  rewrite: BatchSideRun,
  groups: readonly { pgid: number; remaining: number; unreaped: number }[],
  ports: readonly number[],
) {
  const comparison = compareBatchPair(candidate, rewrite);
  const finalDigests: BinaryDigests = {
    candidate: digestsFor("candidate", args.candidateDir),
    rewrite: {
      ...digestsFor("rewrite", args.rewriteDir),
      engine: sha256File(join(args.rewriteDir, "libtodo-sqlite3.dylib")),
    },
  };
  assert.deepEqual(finalDigests, initialDigests);

  const candidateJson = `${JSON.stringify(candidate, null, 2)}\n`;
  const rewriteJson = `${JSON.stringify(rewrite, null, 2)}\n`;
  const summary = {
    batchId: comparison.batchId,
    rows: comparison.rows,
    matched: comparison.matched,
    differences: comparison.differences,
    stepCount: comparison.normalizedCandidate.steps.length,
    sseCount: comparison.normalizedCandidate.sse.length,
    cliCount: comparison.normalizedCandidate.cli.length,
    digests: finalDigests,
    groupsChecked: groups.length,
    portsUsed: ports,
  };
  const summaryJson = `${JSON.stringify(summary, null, 2)}\n`;

  writeFileSync(join(args.outDir, "candidate.json"), candidateJson, {
    mode: 0o600,
  });
  writeFileSync(join(args.outDir, "rewrite.json"), rewriteJson, {
    mode: 0o600,
  });
  writeFileSync(join(args.outDir, "summary.json"), summaryJson, {
    mode: 0o600,
  });

  const shaText = (text: string) =>
    createHash("sha256").update(text, "utf8").digest("hex");

  console.log(
    JSON.stringify(
      {
        batchId: comparison.batchId,
        rowsCovered: comparison.rows.length,
        matched: comparison.matched,
        differences: comparison.differences.length,
        receipts: {
          candidateSha256: shaText(candidateJson),
          rewriteSha256: shaText(rewriteJson),
          summarySha256: shaText(summaryJson),
        },
      },
      null,
      2,
    ),
  );

  if (!comparison.matched) process.exit(1);
}
