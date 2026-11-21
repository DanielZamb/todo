import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { combineFailures, rejectionReasons } from "../src/cleanup-error.mjs";
import { verifyGroup } from "../src/cli/owned-groups.ts";
import {
  cliDriver,
  type OnDemandCliSession,
  runScenario,
  type ScenarioDriver,
  withOnDemandCliRunner,
} from "../src/index.ts";
import { loopbackPort } from "../src/listener.ts";

const fixture = fileURLToPath(
  new URL("../scripts/cli-fixture.mjs", import.meta.url),
);
const readReceipt = Schema.decodeUnknownSync(
  Schema.Struct({ pid: Schema.Number, port: Schema.Number }),
);
const emptyBytes = { encoding: "utf8", data: "" };

it("refuses mixed, foreign, ambiguous and supervisor groups without sending signals", () => {
  expect(verifyGroup(21, 19, [21, 22], new Set([21, 22]))).toBe(true);
  expect(verifyGroup(21, 19, [], new Set())).toBe(false);
  for (const proven of [
    new Set([21]),
    new Set([21, 23]),
    new Set([21, 22, 23]),
    new Set<number>(),
  ])
    expect(() => verifyGroup(21, 19, [21, 22], proven)).toThrow(
      "Refused to signal group 21 without complete CLI launch ownership",
    );
  expect(() => verifyGroup(19, 19, [20], new Set([20]))).toThrow(
    "Refused to signal supervisor or system group 19",
  );
});

function assertGroupExited(pgid: number) {
  const ps = spawnSync("/bin/ps", ["-ax", "-o", "pgid="], {
    encoding: "utf8",
    timeout: 1000,
  });
  expect(ps.status).toBe(0);
  expect(
    ps.stdout.split("\n").filter((row) => row.trim() === String(pgid)),
  ).toEqual([]);
}

async function listeners(root: string, signal: AbortSignal) {
  const paths = ["server-one.json", "server-two.json"].map((name) =>
    join(root, name),
  );
  while (!paths.every(existsSync)) {
    signal.throwIfAborted();
    await delay(10, undefined, { signal });
  }
  return paths.map((path) => {
    const { pid, port } = readReceipt(JSON.parse(readFileSync(path, "utf8")));
    expect(loopbackPort(pid)).toBe(port);
    expect(port).not.toBe(4310);
    expect(port).not.toBe(14310);
    const lsof = spawnSync(
      "/usr/sbin/lsof",
      ["-nP", "-a", "-p", String(pid), "-d", "cwd", "-Fn"],
      { encoding: "utf8", timeout: 1000 },
    );
    expect(lsof.status).toBe(0);
    const cwd = lsof.stdout
      .split("\n")
      .find((row) => row.startsWith("n"))
      ?.slice(1);
    return { pid, port, cwd };
  });
}

function scenario(
  mode:
    | "normal"
    | "assertion"
    | "driver"
    | "abort"
    | "timeout"
    | "crash"
    | "split-crash",
) {
  const pending = mode === "abort" || mode === "timeout";
  const crash = mode === "crash" || mode === "split-crash";
  return {
    id: `${mode}-exit`,
    normalize: [],
    steps: [
      {
        id: "start",
        surface: "cli",
        input: {
          argv: [
            "start",
            pending ? "hold" : crash ? "crash" : mode,
            ...(mode === "split-crash" ? ["split-receipt"] : []),
          ],
          output: crash ? "bytes" : "json",
        },
        expect: [
          { path: "/exitCode", value: crash ? null : 0 },
          { path: "/signal", value: crash ? "SIGKILL" : null },
          {
            path: "/output",
            value: crash
              ? { kind: "bytes", stdout: emptyBytes, stderr: emptyBytes }
              : {
                  kind: "json",
                  value: {
                    status: mode === "assertion" ? "unexpected" : "ready",
                  },
                  stderr: emptyBytes,
                },
          },
        ],
      },
      ...(mode === "driver"
        ? [
            {
              id: "invalid",
              surface: "cli",
              input: "start",
              expect: [],
            },
          ]
        : []),
    ],
  };
}

it("reaps both detached listeners on every Scenario path and keeps the other session alive", async () => {
  const node = Bun.which("node");
  if (!node) throw new Error("Node is required");
  const exits = new Map<number, number>();
  const roots = new Set<string>();
  await withOnDemandCliRunner(
    {
      command: [node, fixture],
      commandTimeoutMs: 2000,
      onIsolation: (result) => process.stdout.write(`${result}\n`),
      onGroupExit: (pgid, remaining, unreaped) => {
        exits.set(pgid, remaining);
        process.stdout.write(
          `${JSON.stringify({ pgid, remaining, unreaped })}\n`,
        );
      },
    },
    async (withSession) => {
      async function run(
        mode: Parameters<typeof scenario>[0],
        whileAlive?: () => Promise<void>,
      ) {
        const lifetime = new AbortController();
        const signal = AbortSignal.any([
          lifetime.signal,
          AbortSignal.timeout(6000),
        ]);
        const abort = new Error("fixture abort after both listeners started");
        let root = "";
        let serverGroups: Awaited<ReturnType<typeof listeners>> = [];
        const driver: ScenarioDriver<OnDemandCliSession> = async (context) => {
          const running = cliDriver()(context);
          if (mode === "driver" && typeof context.input === "string")
            return running;
          void running.catch(() => undefined);
          if (mode === "split-crash") {
            const final = join(root, "server-one.json");
            while (
              !existsSync(join(root, "receipt-open")) ||
              !existsSync(join(root, "server-two.json"))
            )
              await delay(10, undefined, { signal });
            const partial = readFileSync(
              existsSync(final) ? final : `${final}.tmp`,
              "utf8",
            );
            const { pid, port } = readReceipt(
              JSON.parse(
                readFileSync(join(root, "receipt-listener.json"), "utf8"),
              ),
            );
            expect(loopbackPort(pid)).toBe(port);
            process.stdout.write(
              `${JSON.stringify({
                operation: "read detached listener receipt during split write",
                root,
                pid,
                pgid: pid,
                port,
                finalVisible: existsSync(final),
                partial,
              })}\n`,
            );
            const census = listeners(root, signal);
            mkdirSync(join(root, "finish-receipt"));
            const observed = await Promise.allSettled([census, running]);
            if (observed[0].status === "rejected") {
              process.stdout.write(
                `${JSON.stringify({
                  error: String(observed[0].reason),
                  cli: observed[1],
                })}\n`,
              );
              throw combineFailures(rejectionReasons(observed));
            }
            serverGroups = observed[0].value;
          } else {
            serverGroups = await listeners(root, signal);
          }
          process.stdout.write(
            `${JSON.stringify({ mode, root, serverGroups })}\n`,
          );
          if (mode === "abort") lifetime.abort(abort);
          return running;
        };
        const result = await runScenario(scenario(mode), {
          signal,
          drivers: { cli: driver },
          withSession: (use, signal) =>
            withSession(async (session) => {
              root = dirname(session.home);
              expect(roots.has(root)).toBe(false);
              roots.add(root);
              expect(existsSync(session.database)).toBe(false);
              expect(existsSync(join(session.home, "fixture-session"))).toBe(
                false,
              );
              const observation = await use(session);
              expect(existsSync(session.database)).toBe(true);
              // The direct CLI group already exited on normal return, crash, and timeout.
              assertGroupExited(
                Number(readFileSync(join(root, "cli-pid"), "utf8")),
              );
              expect(await listeners(root, signal)).toEqual(serverGroups);
              await whileAlive?.();
              expect(await listeners(root, signal)).toEqual(serverGroups);
              return observation;
            }, signal),
        });
        switch (mode) {
          case "normal":
          case "crash":
          case "split-crash":
            expect(
              result.kind,
              result.kind === "failed"
                ? JSON.stringify(result.failure)
                : undefined,
            ).toBe("passed");
            break;
          case "assertion":
            expect(result).toMatchObject({
              kind: "failed",
              failure: {
                kind: "assertion",
                step: "start",
                differences: [
                  {
                    path: "/output",
                    expected: {
                      kind: "json",
                      value: { status: "unexpected" },
                      stderr: emptyBytes,
                    },
                    actual: {
                      kind: "value",
                      value: {
                        kind: "json",
                        value: { status: "ready" },
                        stderr: emptyBytes,
                      },
                    },
                  },
                ],
              },
            });
            break;
          case "driver":
            expect(result).toMatchObject({
              kind: "failed",
              failure: {
                kind: "driver",
                step: "invalid",
                message: "Invalid CLI Driver input",
              },
            });
            break;
          case "abort":
            expect(result).toMatchObject({
              kind: "failed",
              failure: {
                kind: "aborted",
                step: "start",
                message: abort.message,
              },
            });
            break;
          case "timeout":
            expect(result).toMatchObject({
              kind: "failed",
              failure: {
                kind: "driver",
                step: "start",
                message: expect.stringMatching(/timed out|Timeout/i),
              },
            });
            break;
        }
        expect(serverGroups).toHaveLength(2);
        expect(serverGroups.map(({ cwd }) => cwd)).toEqual([
          root,
          join(root, "home"),
        ]);
        for (const { pid } of serverGroups) {
          expect(exits.get(pid)).toBe(0);
          assertGroupExited(pid);
          expect(loopbackPort(pid)).toBeUndefined();
        }
        expect(existsSync(root)).toBe(false);
        process.stdout.write(
          `${JSON.stringify({ mode, root, rootPresent: existsSync(root), result })}\n`,
        );
      }
      await run("normal", () => run("assertion"));
      await run("driver");
      await run("crash");
      await run("split-crash");
      await run("timeout");
      await run("abort");
      expect(roots.size).toBe(7);
      expect([...exits.values()].every((remaining) => remaining === 0)).toBe(
        true,
      );
    },
  );
}, 35_000);
