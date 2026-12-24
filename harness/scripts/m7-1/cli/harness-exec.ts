import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  readCandidate15Health,
  readCandidate15Version,
} from "../../../src/candidate15-identity.ts";
import { withCleanup } from "../../../src/cleanup-error.mjs";
import { proveIsolation, sandboxExec } from "../../../src/isolation.ts";
import { loopbackPort } from "../../../src/listener.ts";
import {
  type GroupEvidence,
  runGroupBytes,
  startGroup,
  stopGroup,
} from "../../../src/process-group.ts";
import {
  requireEmptyGroup,
  requireReleasedListener,
} from "../../../src/rewrite/process-evidence.ts";
import { protectScratch, withScratch } from "../../../src/scratch.ts";
import type {
  CliInvocationResult,
  CliPairContext,
  CliRunOptions,
  CliSideRunner,
} from "./types.ts";

const SERVER_FLAG_COMMANDS = new Set(["diagnostics", "top"]);

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function shouldAttachServer(
  args: readonly string[],
  options: CliRunOptions | undefined,
): boolean {
  if (options?.includeServerFlag === false) return false;
  if (options?.includeServerFlag === true) return true;
  if (
    args.includes("--server") ||
    args.includes("--help") ||
    args.includes("-h")
  ) {
    return false;
  }
  const head = args[0] ?? "";
  return SERVER_FLAG_COMMANDS.has(head);
}

async function waitForListener(
  side: "candidate" | "rewrite",
  server: ReturnType<typeof startGroup>,
  signal: AbortSignal,
): Promise<{ readonly pgid: number; readonly port: number }> {
  if (server.pgid === undefined) {
    await server.exited;
    throw new Error(`${side} todo-server did not start`);
  }
  const startup = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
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
    await delay(40, undefined, { signal: startup });
  }
  throw new Error(
    `${side} todo-server exited prematurely (${server.status}): ${server.stderr}`,
  );
}

/** Run an isolated paired CLI session over compiled c15 vs rewrite binaries. */
export async function withCliPairSession<T>(
  options: {
    readonly candidateDir: string;
    readonly rewriteDir: string;
    readonly outDir: string;
    readonly signal: AbortSignal;
    readonly onEvent?: (event: object) => void;
  },
  use: (ctx: CliPairContext) => Promise<T>,
): Promise<T> {
  const cDir = resolve(options.candidateDir);
  const rDir = resolve(options.rewriteDir);
  const cCli = join(cDir, "todo");
  const cServer = join(cDir, "todo-server");
  const rCli = join(rDir, "todo");
  const rServer = join(rDir, "todo-server");
  const rEngine = join(rDir, "libtodo-sqlite3.dylib");
  for (const bin of [cCli, cServer, rCli, rServer, rEngine]) {
    assert.ok(existsSync(bin), `Missing compiled binary: ${bin}`);
  }
  const digestsBefore = {
    cCli: sha256File(cCli),
    cServer: sha256File(cServer),
    rCli: sha256File(rCli),
    rServer: sha256File(rServer),
    rEngine: sha256File(rEngine),
  };

  let capturedRoot = "";
  const result = await withScratch("m71-cli-pair", async (root, baseEnv) => {
    capturedRoot = root;
    const ownedGroups = new Set<number>();
    const ownedPorts = new Set<number>();
    const onGroupExit: GroupEvidence = (pgid, remaining, unreaped) => {
      assert.equal(remaining + unreaped, 0, `Leaked group ${pgid}`);
    };
    const isoEnv = { ...baseEnv, TODO_PORT: "0" };
    const profile = await proveIsolation(
      root,
      isoEnv,
      (line) => options.onEvent?.({ kind: "isolation", detail: line }),
      onGroupExit,
    );

    const sideSetup = async (
      side: "candidate" | "rewrite",
    ): Promise<{
      readonly runner: CliSideRunner;
      readonly server: ReturnType<typeof startGroup>;
    }> => {
      const sideRoot = join(root, side);
      const sideHome = join(sideRoot, "home");
      const sideTmp = join(sideRoot, "tmp");
      const sideFiles = join(sideRoot, "files");
      const sideDbDir = join(root, side === "candidate" ? "c" : "r");
      const database = join(sideDbDir, side === "candidate" ? "c.db" : "r.db");
      assert.ok(
        Buffer.byteLength(`${database}.sock`) < 104,
        `Socket path exceeds AF_UNIX 104-byte limit: ${database}.sock`,
      );
      mkdirSync(sideDbDir, { recursive: true, mode: 0o700 });
      mkdirSync(sideHome, { recursive: true, mode: 0o700 });
      mkdirSync(sideTmp, { recursive: true, mode: 0o700 });
      mkdirSync(sideFiles, { recursive: true, mode: 0o700 });

      const env: Record<string, string> = {
        ...baseEnv,
        HOME: sideHome,
        USERPROFILE: sideHome,
        TMPDIR: sideTmp,
        TODO_DB: database,
        TODO_PORT: "0",
      };
      const cliBin = side === "candidate" ? cCli : rCli;
      const serverBin = side === "candidate" ? cServer : rServer;

      const verBytes = await runGroupBytes(
        [sandboxExec, "-f", profile, cliBin, "--version"],
        {
          cwd: sideRoot,
          env,
          timeoutMs: 8_000,
          signal: options.signal,
          evidence: onGroupExit,
        },
      );
      const ver = {
        exitCode: verBytes.exitCode,
        stdout: verBytes.stdoutBytes.toString("utf8"),
      };
      const c15Version =
        side === "candidate" ? readCandidate15Version(ver) : undefined;
      if (side === "rewrite") {
        assert.equal(ver.exitCode, 0, verBytes.stderrBytes.toString("utf8"));
      }

      const server = startGroup([sandboxExec, "-f", profile, serverBin], {
        cwd: sideRoot,
        env,
      });
      if (server.pgid) ownedGroups.add(server.pgid);
      const { port } = await waitForListener(side, server, options.signal);
      ownedPorts.add(port);
      const serverUrl = `http://127.0.0.1:${port}`;
      const healthResponse = await fetch(`${serverUrl}/health`, {
        signal: options.signal,
      });
      if (c15Version) {
        await readCandidate15Health(healthResponse, c15Version.build);
      } else {
        assert.equal(healthResponse.status, 200);
      }

      const passphrase = randomUUID();
      const profileName = "default";
      const runCli = async (
        args: readonly string[],
        runOptions?: CliRunOptions,
      ): Promise<CliInvocationResult> => {
        const finalArgs = shouldAttachServer(args, runOptions)
          ? [...args, "--server", serverUrl]
          : [...args];
        const envMerged: Record<string, string> = { ...env };
        for (const [k, v] of Object.entries(runOptions?.envOverrides ?? {})) {
          if (v === undefined) delete envMerged[k];
          else envMerged[k] = v;
        }
        const bytes = await runGroupBytes(
          [sandboxExec, "-f", profile, cliBin, ...finalArgs],
          {
            cwd: sideRoot,
            env: envMerged,
            ...(runOptions?.stdin !== undefined
              ? { stdin: runOptions.stdin }
              : {}),
            timeoutMs: 15_000,
            signal: options.signal,
            evidence: onGroupExit,
          },
        );
        return {
          exitCode: bytes.exitCode,
          signal: bytes.signal,
          stdout: bytes.stdoutBytes.toString("utf8"),
          stderr: bytes.stderrBytes.toString("utf8"),
        };
      };

      const initRes = await runCli(
        [
          "init",
          "--profile",
          profileName,
          "--password-stdin",
          "--format",
          "json",
        ],
        { stdin: `${passphrase}\n`, includeServerFlag: false },
      );
      assert.equal(
        initRes.exitCode,
        0,
        `${side} init failed: ${initRes.stderr} / ${initRes.stdout}`,
      );

      const loginRes = await runCli(
        [
          "login",
          "--profile",
          profileName,
          "--password-stdin",
          "--format",
          "json",
        ],
        { stdin: `${passphrase}\n`, includeServerFlag: false },
      );
      assert.equal(
        loginRes.exitCode,
        0,
        `${side} login failed: ${loginRes.stderr} / ${loginRes.stdout}`,
      );

      return {
        server,
        runner: {
          side,
          home: sideHome,
          database,
          port,
          serverUrl,
          profileName,
          runCli,
          writeTempFile(relativeName: string, contents: string) {
            const target = join(sideFiles, relativeName);
            writeFileSync(target, contents, { mode: 0o600 });
            return target;
          },
        },
      };
    };

    let cSide: Awaited<ReturnType<typeof sideSetup>> | undefined;
    let rSide: Awaited<ReturnType<typeof sideSetup>> | undefined;
    return withCleanup(
      async () => {
        cSide = await sideSetup("candidate");
        rSide = await sideSetup("rewrite");
        options.onEvent?.({
          kind: "pair-ready",
          candidatePort: cSide.runner.port,
          rewritePort: rSide.runner.port,
        });
        return use({
          candidate: cSide.runner,
          rewrite: rSide.runner,
          outDir: options.outDir,
        });
      },
      async () => {
        for (const pgid of [...ownedGroups]) {
          await stopGroup(pgid, onGroupExit);
        }
        await protectScratch(root, () => {
          for (const pgid of ownedGroups) requireEmptyGroup(pgid);
          for (const port of ownedPorts) requireReleasedListener(port);
        });
      },
    );
  });

  assert.equal(existsSync(capturedRoot), false, "Scratch root was not cleaned");
  assert.deepEqual(
    {
      cCli: sha256File(cCli),
      cServer: sha256File(cServer),
      rCli: sha256File(rCli),
      rServer: sha256File(rServer),
      rEngine: sha256File(rEngine),
    },
    digestsBefore,
  );
  return result;
}
