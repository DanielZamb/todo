import { spawn, spawnSync } from "node:child_process";
import { existsSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it } from "@effect/vitest";
import {
  databaseHolders,
  ownsSessionServer,
  stopSessionServers,
  verifySessionServer,
} from "../src/cli/session-servers.ts";
import { ScratchCleanupRefused, withScratch } from "../src/scratch.ts";
import { hasPosixTools } from "./support/platform.ts";

const node = Bun.which("node") ?? "";
// Holds the database file open, as the product's server does, for twenty seconds at most.
const listens =
  "require('node:fs').openSync(process.argv[1],'r');setTimeout(()=>process.exit(0),20000)";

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

/** A detached process that holds a database file open, as the product's server does. */
async function startHolder(database: string, cwd: string, shell = false) {
  writeFileSync(database, "fixture database");
  const child = shell
    ? spawn(
        "/bin/sh",
        ["-c", '"$0" -e "$1" "$2" & wait', node, listens, database],
        {
          cwd,
          detached: true,
          stdio: "ignore",
        },
      )
    : spawn(node, ["-e", listens, database], {
        cwd,
        detached: true,
        stdio: "ignore",
      });
  child.unref();
  const { pid } = child;
  if (pid === undefined) throw new Error("holder did not start");
  const deadline = performance.now() + 4000;
  while (databaseHolders(database).size === 0) {
    if (performance.now() > deadline) throw new Error("holder never listened");
    await delay(20);
  }
  return pid;
}
const stop = (pgid: number) => {
  try {
    process.kill(-pgid, "SIGKILL");
  } catch {
    // Already gone.
  }
};

it("accepts a group whose members all hold the session database and work inside the root, and refuses every other", () => {
  const dirs = (cwds: Record<number, string | undefined>) =>
    new Map(Object.entries(cwds).map(([pid, cwd]) => [Number(pid), cwd]));
  const inside = dirs({ 21: "/r", 22: "/r/home" });
  expect(
    verifySessionServer(21, 19, [21, 22], new Set([21, 22]), inside, "/r"),
  ).toBe(true);
  expect(verifySessionServer(21, 19, [], new Set(), dirs({}), "/r")).toBe(
    false,
  );
  for (const cwd of ["/other", "/rx", "/r-evil/home", "/", undefined])
    expect(() =>
      verifySessionServer(
        21,
        19,
        [21, 22],
        new Set([21, 22]),
        dirs({ 21: "/r", 22: cwd }),
        "/r",
      ),
    ).toThrow(
      "Refused to signal group 21: process 22 is not inside the session root",
    );
  expect(() =>
    verifySessionServer(21, 19, [21, 22], new Set([21]), inside, "/r"),
  ).toThrow("Refused to signal group 21 without complete CLI launch ownership");
  expect(() =>
    verifySessionServer(19, 19, [20], new Set([20]), dirs({ 20: "/r" }), "/r"),
  ).toThrow("Refused to signal supervisor or system group 19");
});

it.runIf(hasPosixTools)(
  "stops a detached server that holds the session's database open, before the root is removed",
  async () => {
    let removed = "";
    await withScratch("sess", async (root, _env, cleanup) => {
      removed = root;
      const database = join(root, "todo.db");
      const pid = await startHolder(database, root);
      // The scratch root and the working directory lsof reports are both canonical, so they compare equal.
      expect(realpathSync(root)).toBe(root);
      const reported = spawnSync(
        "/usr/sbin/lsof",
        ["-nP", "-a", "-d", "cwd", "-p", String(pid), "-Fn"],
        { encoding: "utf8" },
      ).stdout.split("\n");
      expect(reported).toContain(`n${root}`);
      expect(await ownsSessionServer(root, database, pid)).toBe(true);
      const evidence: number[][] = [];
      await stopSessionServers(cleanup, database, (...record) =>
        evidence.push(record),
      );
      expect(evidence).toEqual([[pid, 0, 0]]);
      expect(alive(pid)).toBe(false);
      expect(groupGone(pid)).toBe(true);
      expect(databaseHolders(database).size).toBe(0);
      // Nothing to stop is not an error.
      await stopSessionServers(cleanup, database);
    });
    expect(existsSync(removed)).toBe(false);
  },
);

it.runIf(hasPosixTools)(
  "never signals a process that belongs to another session's root",
  async () => {
    await withScratch("sess", async (rootA, _a, cleanupA) => {
      await withScratch("sess", async (rootB) => {
        const databaseA = join(rootA, "todo.db");
        const databaseB = join(rootB, "todo.db");
        const ours = await startHolder(databaseA, rootA);
        const foreign = await startHolder(databaseB, rootB);
        try {
          await stopSessionServers(cleanupA, databaseA);
          expect(alive(ours)).toBe(false);
          expect(alive(foreign)).toBe(true);
          expect(databaseHolders(databaseB).has(foreign)).toBe(true);
        } finally {
          stop(ours);
          stop(foreign);
        }
      });
    });
  },
);

it.runIf(hasPosixTools)(
  "refuses a holder of the session's database that works outside its root, without signalling it",
  async () => {
    await withScratch("sess", async (root, _env, cleanup) => {
      const database = join(root, "todo.db");
      const pid = await startHolder(database, tmpdir());
      try {
        const refused = stopSessionServers(cleanup, database);
        await expect(refused).rejects.toBeInstanceOf(ScratchCleanupRefused);
        await expect(refused).rejects.toThrow("is not inside the session root");
        expect(alive(pid)).toBe(true);
      } finally {
        stop(pid);
      }
    });
  },
);

it.runIf(hasPosixTools)(
  "refuses a group with a member that does not hold the database, without signalling it",
  async () => {
    await withScratch("sess", async (root, _env, cleanup) => {
      const database = join(root, "todo.db");
      const pid = await startHolder(database, root, true);
      try {
        await expect(stopSessionServers(cleanup, database)).rejects.toThrow(
          "without complete CLI launch ownership",
        );
        expect(alive(pid)).toBe(true);
      } finally {
        stop(pid);
      }
    });
  },
);

it("refuses a database outside the session's scratch root", async () => {
  await withScratch("sess", async (_root, _env, cleanup) => {
    await expect(
      stopSessionServers(cleanup, join(tmpdir(), "todo.db")),
    ).rejects.toThrow("The session database is not inside its scratch root");
  });
});
