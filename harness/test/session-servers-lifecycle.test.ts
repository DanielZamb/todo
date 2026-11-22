import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { serverSocket, socketHolders } from "../src/cli/session-servers.ts";
import {
  cliDriver,
  type OnDemandCliSession,
  runScenario,
  withOnDemandCliRunner,
} from "../src/index.ts";
import { withScratch } from "../src/scratch.ts";

// This file binds the shared 14310 control listener. Run it only under a lease.
const fixture = fileURLToPath(
  new URL("../scripts/cli-fixture.mjs", import.meta.url),
);
const readReceipt = Schema.decodeUnknownSync(
  Schema.Struct({ pid: Schema.Number, port: Schema.Number }),
);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const groupGone = (pgid: number) =>
  !spawnSync("/bin/ps", ["-ax", "-o", "pgid="], { encoding: "utf8" })
    .stdout.split("\n")
    .some((row) => row.trim() === String(pgid));
const empty = { encoding: "utf8", data: "" };
const scenario = {
  id: "quiet-servers",
  normalize: [],
  steps: [
    {
      id: "start",
      surface: "cli",
      input: { argv: ["start-quiet"], output: "json" },
      expect: [
        { path: "/exitCode", value: 0 },
        {
          path: "/output",
          value: { kind: "json", value: { status: "ready" }, stderr: empty },
        },
      ],
    },
  ],
};

it("stops the detached servers a CLI started with no inherited descriptor, and removes the root", async () => {
  const node = Bun.which("node");
  if (!node) throw new Error("Node is required");
  const exits = new Map<number, number>();
  let root = "";
  let servers: { pid: number; port: number }[] = [];
  // A server under another root, which the session must never touch.
  let foreign: number | undefined;
  await withScratch("sess", async (foreignRoot) => {
    const socket = serverSocket(join(foreignRoot, "todo.db"));
    const child = spawn(
      node,
      [
        "-e",
        "require('node:net').createServer().listen(process.argv[1]);setTimeout(()=>process.exit(0),30000)",
        socket,
      ],
      { cwd: foreignRoot, detached: true, stdio: "ignore" },
    );
    child.unref();
    foreign = child.pid;
    while (socketHolders(socket).size === 0) await delay(20);
    try {
      await withOnDemandCliRunner(
        {
          command: [node, fixture],
          commandTimeoutMs: 4000,
          onGroupExit: (pgid, remaining) => exits.set(pgid, remaining),
        },
        (withSession) =>
          runScenario(scenario, {
            drivers: { cli: cliDriver() },
            withSession: (use, signal) =>
              withSession(async (session: OnDemandCliSession) => {
                root = dirname(session.database);
                const observation = await use(session);
                servers = ["one", "two"].map((id) =>
                  readReceipt(
                    JSON.parse(
                      readFileSync(join(root, `server-${id}.json`), "utf8"),
                    ),
                  ),
                );
                // Both servers are alive and hold the session's socket while it runs.
                const holders = socketHolders(serverSocket(session.database));
                expect([...holders.keys()].sort()).toEqual(
                  servers.map(({ pid }) => pid).sort(),
                );
                return observation;
              }, signal),
          }).then((result) => expect(result.kind).toBe("passed")),
      );
      expect(servers).toHaveLength(2);
      for (const { pid } of servers) {
        expect(exits.get(pid)).toBe(0);
        expect(alive(pid)).toBe(false);
        expect(groupGone(pid)).toBe(true);
      }
      expect(existsSync(root)).toBe(false);
      expect(foreign !== undefined && alive(foreign)).toBe(true);
    } finally {
      if (foreign !== undefined)
        try {
          process.kill(-foreign, "SIGKILL");
        } catch {
          // Already gone.
        }
    }
  });
}, 30_000);
