import { appendFileSync, existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect } from "@effect/vitest";
import { requestCandidate15 } from "../src/candidate15-request.ts";
import type { SseEvidence, SseOptions } from "../src/index.ts";
import { proveIsolation, sandboxExec } from "../src/isolation.ts";
import { loopbackPort } from "../src/listener.ts";
import { runGroup, startGroup, stopGroup } from "../src/process-group.ts";
import { ScratchCleanupRefused, withScratch } from "../src/scratch.ts";
import { startSseConnection } from "../src/sse/connection.ts";

const fixture = fileURLToPath(
  new URL("../scripts/sse-fixture.mjs", import.meta.url),
);
const client = fileURLToPath(
  new URL("../scripts/sse-client.ts", import.meta.url),
);

export type Fixture = {
  root: string;
  server: { pgid: number; port: number };
  open(
    path: string,
    options?: SseOptions,
  ): ReturnType<typeof startSseConnection>;
  request(path: string): Promise<Response>;
  finishStreams(): Promise<void>;
  checkReserved(port: number, side: "client" | "supervisor"): Promise<void>;
  transcript: SseEvidence[];
  groups: Map<number, number>;
  signal: AbortSignal;
};

export async function withFixture<A>(
  use: (fixture: Fixture) => Promise<A>,
  variant: "candidate" | "rewrite" = "rewrite",
) {
  let runRoot: string | undefined;
  const log = (record: object) => {
    const target = process.env.TODO_SSE_TEST_EVIDENCE;
    if (target) appendFileSync(target, `${JSON.stringify(record)}\n`);
  };
  const result = await withScratch("sse-test", async (root, env) => {
    runRoot = root;
    const groups = new Map<number, number>();
    function evidence(pgid: number, remaining: number, unreaped: number) {
      groups.set(pgid, remaining);
      log({ pgid, remaining, unreaped });
    }
    const profile = await proveIsolation(
      root,
      env,
      (controls) => log({ controls }),
      evidence,
    );
    const node = Bun.which("node");
    if (!node) throw new Error("Fixture requires Node");
    const server = startGroup(
      [sandboxExec, "-f", profile, node, fixture, variant],
      {
        cwd: root,
        env,
      },
    );
    const controller = new AbortController();
    const { signal } = controller;
    const streamLifetime = new AbortController();
    const streamSignal = AbortSignal.any([signal, streamLifetime.signal]);
    const timeout = setTimeout(
      () => controller.abort(new Error("fixture safety deadline")),
      5_000,
    );
    const pending: Promise<void>[] = [];
    async function finishStreams() {
      streamLifetime.abort(new Error("fixture streams ended"));
      const results = await Promise.allSettled(pending.splice(0));
      const failures = results.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      );
      if (failures.length === 1) throw failures[0];
      if (failures.length > 1)
        throw new ScratchCleanupRefused(
          `Preserved scratch root ${root}: fixture client cleanup failed`,
          { cause: new AggregateError(failures) },
        );
    }
    const transcript: SseEvidence[] = [];
    let failure: unknown;
    function logError(stage: string, error: unknown) {
      const causes: string[] = [];
      for (
        let cause = error;
        cause !== undefined;
        cause = cause instanceof Error ? cause.cause : undefined
      )
        causes.push(String(cause));
      log({ stage, causes });
    }
    try {
      const pgid = server.pgid;
      if (pgid === undefined) throw new Error("Fixture did not start");
      let port: number | undefined;
      while (server.running && port === undefined) {
        signal.throwIfAborted();
        port = loopbackPort(pgid);
        if (port === undefined) await delay(20, undefined, { signal });
      }
      if (port === undefined) throw new Error(server.stderr);
      const ownedPort = port;
      log({
        fixture: "sse-listening",
        command: [sandboxExec, "-f", profile, node, fixture, variant],
        pgid,
        port: ownedPort,
        root,
      });
      function connection(path: string, port: number, options?: SseOptions) {
        return startSseConnection({
          root,
          env,
          profile,
          port,
          path,
          signal: streamSignal,
          evidence,
          options: {
            ...options,
            onEvidence(item) {
              transcript.push(item);
              log(item);
              options?.onEvidence?.(item);
            },
          },
          trackCleanup(closed) {
            pending.push(closed);
            void closed.catch((error: unknown) =>
              logError("client cleanup", error),
            );
          },
        });
      }
      return await use({
        root,
        server: { pgid, port: ownedPort },
        groups,
        signal,
        transcript,
        finishStreams,
        open(path, options) {
          if (!server.running || loopbackPort(pgid) !== ownedPort)
            throw new Error("Fixture lost its owned listener");
          return connection(path, ownedPort, options);
        },
        request(path) {
          if (!server.running || loopbackPort(pgid) !== ownedPort)
            throw new Error("Fixture lost its owned listener");
          return requestCandidate15({
            root,
            env,
            profile,
            port: ownedPort,
            path,
            options: undefined,
            signal,
            evidence,
          });
        },
        async checkReserved(port, side) {
          // A different origin keeps the request disabled even in the guard mutant.
          const path = `http://127.0.0.1:${ownedPort}/clean`;
          if (side === "supervisor") {
            await expect(async () => connection(path, port)).rejects.toThrow(
              `Supervisor refused reserved port ${port}`,
            );
          } else {
            const run = await runGroup(
              [
                sandboxExec,
                "-f",
                profile,
                process.execPath,
                client,
                String(port),
              ],
              {
                cwd: root,
                env,
                stdin: JSON.stringify({
                  path,
                  headers: [],
                  maxBufferedBytes: 1024,
                }),
                timeoutMs: 2_000,
                evidence,
              },
            );
            expect(run.exitCode).toBe(1);
            expect(run.stderr).toContain(
              `Sandboxed HTTP client refused reserved port ${port}`,
            );
          }
        },
      });
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      clearTimeout(timeout);
      controller.abort(new Error("fixture ended"));
      async function rescue() {
        const errors: unknown[] = [];
        await finishStreams().catch((error: unknown) => errors.push(error));
        // Only groups started by this fixture may need rescue after refusal.
        for (const item of transcript) {
          if (item.kind === "started" && !groups.has(item.pgid)) {
            log({ fixture: "sse-rescue", pgid: item.pgid, root });
            await stopGroup(item.pgid, evidence).catch((error: unknown) =>
              errors.push(error),
            );
          }
        }
        try {
          await stopGroup(server.pgid, evidence);
          const status = await server.exited;
          const census = ["/bin/ps", "-ax", "-o", "pgid=,state="] as const;
          const ps = spawnSync(census[0], census.slice(1), {
            encoding: "utf8",
            timeout: 1000,
          });
          if (ps.status !== 0 || ps.error || ps.stderr)
            throw new Error(
              `${census.join(" ")}: ${ps.status ?? ps.signal} ${ps.stderr}`,
              { cause: ps.error },
            );
          const survivors = ps.stdout
            .trim()
            .split("\n")
            .filter((row) => groups.has(Number(row.trim().split(/\s+/u)[0])));
          const listener =
            server.pgid === undefined ? undefined : loopbackPort(server.pgid);
          log({
            fixture: "sse-stopped",
            command: census,
            censusStatus: ps.status,
            survivors,
            listener: listener ?? null,
            groups: [...groups.keys()],
            server: { pgid: server.pgid, ...status, stderr: server.stderr },
            root,
          });
          expect(survivors).toEqual([]);
          expect(listener).toBeUndefined();
        } catch (error) {
          errors.push(error);
        }
        if (errors.length > 0) {
          for (const error of errors) logError("fixture rescue", error);
          throw new ScratchCleanupRefused(
            `Preserved scratch root ${root}: fixture teardown failed${failure === undefined ? "" : ` after ${failure}`}`,
            {
              cause: new AggregateError(
                failure === undefined ? errors : [failure, ...errors],
              ),
            },
          );
        }
      }
      await rescue();
    }
  });
  if (runRoot) {
    const rootPresent = existsSync(runRoot);
    log({ fixture: "sse-released", root: runRoot, rootPresent });
    expect(rootPresent).toBe(false);
  }
  return result;
}

import { spawnSync } from "node:child_process";
