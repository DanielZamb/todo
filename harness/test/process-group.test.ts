import native, { spawn, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { vi } from "vitest";
import { withCleanup } from "../src/cleanup-error.mjs";
import { proveIsolation, sandboxExec } from "../src/isolation.ts";
import {
  countGroupMembers,
  startGroup,
  stopGroup,
  untilAborted,
} from "../src/process-group.ts";
import { withScratch } from "../src/scratch.ts";

const zombieFixture = fileURLToPath(
  new URL("../scripts/sse-zombie-fixture.pl", import.meta.url),
);
const log = (record: object) => {
  const path = process.env.TODO_SSE_TEST_EVIDENCE;
  if (path) appendFileSync(path, `${JSON.stringify(record)}\n`);
};

function members(pgid: number) {
  const ps = spawnSync("/bin/ps", ["-ax", "-o", "pgid=,state="], {
    encoding: "utf8",
    timeout: 1_000,
  });
  expect(ps.status).toBe(0);
  return countGroupMembers(ps.stdout, pgid);
}

it("counts live and zombie members of only the recorded group, and rejects malformed censuses", () => {
  expect(countGroupMembers(" 81 Z+\n 88 S<s\n 81 Ss\n", 81)).toEqual({
    remaining: 1,
    unreaped: 1,
    states: ["Z+", "Ss"],
  });
  expect(countGroupMembers(" 88 S<s\n", 81)).toEqual({
    remaining: 0,
    unreaped: 0,
    states: [],
  });
  expect(() => countGroupMembers(" 81\n", 81)).toThrow(
    "Invalid process census for group 81",
  );
  expect(() => countGroupMembers(" 81 Z+\ninvalid\n", 81)).toThrow(
    "Invalid process census for group 81",
  );
});

it(
  "checks real EPERM on a deliberately unreaped owned zombie and reports it separately",
  async () =>
    withScratch("sse-zombie", async (root, env) => {
      const profile = await proveIsolation(root, env, (controls) =>
        log({ controls }),
      );
      const fixture = spawn(
        sandboxExec,
        ["-f", profile, "/usr/bin/perl", zombieFixture],
        {
          cwd: root,
          env,
          detached: true,
          stdio: ["pipe", "pipe", "inherit"],
        },
      );
      const exited = new Promise<number | null>((resolve, reject) => {
        fixture.once("error", reject);
        fixture.once("close", resolve);
      });
      void exited.catch(() => undefined);
      const lines = createInterface({ input: fixture.stdout })[
        Symbol.asyncIterator
      ]();
      const signal = AbortSignal.timeout(8_000);
      let pgid: number | undefined;
      const observe = async () => {
        const ready = await untilAborted(signal, () => lines.next());
        const number = /^detached (\d+)$/.exec(String(ready.value))?.[1];
        if (!number)
          throw new Error("Zombie fixture did not report its detached PGID");
        const detached = Number(number);
        pgid = detached;
        log({ fixture: "zombie", parent: fixture.pid, pgid });
        while (members(detached).unreaped !== 1)
          await delay(10, undefined, { signal });
        const zombie = members(detached);
        expect(zombie).toMatchObject({ remaining: 0, unreaped: 1 });
        expect(() => process.kill(-detached, 0)).toThrow(
          expect.objectContaining({ code: "EPERM" }),
        );
        expect(() => process.kill(-detached, "SIGTERM")).toThrow(
          expect.objectContaining({ code: "EPERM" }),
        );
        const record = vi.fn();
        expect(await stopGroup(detached, record)).toEqual({
          remaining: 0,
          unreaped: 1,
        });
        expect(record.mock.calls).toEqual([[detached, 0, 1]]);
        log({
          fixture: "zombie",
          pgid,
          remaining: 0,
          unreaped: 1,
          signalZero: "EPERM",
          sigterm: "EPERM",
          states: zombie.states,
        });
      };
      await withCleanup(
        observe,
        () => fixture.stdin.end("release\n"),
        async () => {
          expect(
            await untilAborted(AbortSignal.timeout(5_000), () => exited),
          ).toBe(0);
          if (pgid !== undefined) {
            expect(members(pgid)).toEqual({
              remaining: 0,
              unreaped: 0,
              states: [],
            });
            log({ fixture: "reaped", pgid, remaining: 0, unreaped: 0 });
          }
        },
        () =>
          stopGroup(fixture.pid, (group, remaining, unreaped) =>
            log({ pgid: group, remaining, unreaped }),
          ),
      );
    }),
  15_000,
);

it(
  "keeps the original denied signal error for a live owned child and respects ownership refusal",
  async () =>
    withScratch("sse-live-group", async (root, env) => {
      const profile = await proveIsolation(root, env, (controls) =>
        log({ controls }),
      );
      const child = startGroup(
        [sandboxExec, "-f", profile, "/bin/sleep", "8"],
        { cwd: root, env },
      );
      const pgid = child.pgid;
      if (pgid === undefined) throw new Error("Live fixture did not start");
      const target = -pgid;
      const denied = Object.assign(new Error("test signal denial"), {
        code: "EPERM",
      });
      const other = Object.assign(new Error("test non-EPERM signal error"), {
        code: "EACCES",
      });
      const realKill = process.kill.bind(process);
      const evidence = vi.fn();
      const spy = vi.spyOn(process, "kill");
      function deny(error: Error) {
        spy.mockImplementation((pid, signal) => {
          if (pid === target && signal === "SIGTERM") throw error;
          return realKill(pid, signal);
        });
      }
      const observe = async () => {
        expect(realKill(-pgid, 0)).toBe(true);
        expect(members(pgid)).toMatchObject({ remaining: 1, unreaped: 0 });
        deny(denied);
        const surfaced = await stopGroup(pgid, evidence).catch(
          (error: unknown) => error,
        );
        expect(surfaced).toMatchObject({
          code: "EPERM",
          pgid,
          signal: "SIGTERM",
          members: {
            remaining: 1,
            unreaped: 0,
            states: [expect.stringMatching(/^[^Z]/)],
          },
        });
        expect(surfaced).toBeInstanceOf(Error);
        if (surfaced instanceof Error) expect(surfaced.cause).toBe(denied);
        log({
          fixture: "live-denial",
          details: surfaced,
          cause: surfaced instanceof Error ? String(surfaced.cause) : null,
        });
        expect(evidence).not.toHaveBeenCalled();
        const ownsNothing = new Error("controlled incomplete process census");
        const census = vi
          .spyOn(native, "spawnSync")
          .mockImplementation((file, args, options) => {
            const actual = spawnSync(file, args, options);
            return {
              ...actual,
              status: null,
              error: ownsNothing,
            };
          });
        try {
          spy.mockClear();
          await expect(stopGroup(pgid, evidence)).rejects.toMatchObject({
            cause: denied,
            errors: [denied, expect.objectContaining({ cause: ownsNothing })],
          });
          expect(spy.mock.calls).toEqual([[target, "SIGTERM"]]);
          expect(realKill(target, 0)).toBe(true);
          expect(members(pgid)).toMatchObject({ remaining: 1, unreaped: 0 });
          expect(evidence).not.toHaveBeenCalled();
          log({
            fixture: "ambiguous-live-census",
            pgid,
            command: ["/bin/ps", "-ax", "-o", "pgid=,state="],
            simulatedStatus: null,
            simulatedError: ownsNothing.message,
            signals: spy.mock.calls,
            actual: members(pgid),
          });
        } finally {
          census.mockRestore();
        }
        deny(other);
        await expect(stopGroup(pgid, evidence)).rejects.toBe(other);
        spy.mockClear();
        await expect(stopGroup(pgid, evidence, () => false)).rejects.toThrow(
          `Process group ${pgid} still has 1 live members`,
        );
        expect(spy).not.toHaveBeenCalled();
        expect(evidence.mock.calls).toEqual([[pgid, 1, 0]]);
        log({
          fixture: "live",
          pgid,
          remaining: 1,
          unreaped: 0,
          originalError: denied.code,
          other: other.code,
        });
      };
      await withCleanup(
        observe,
        () => spy.mockRestore(),
        () =>
          stopGroup(pgid, (group, remaining, unreaped) =>
            log({ pgid: group, remaining, unreaped }),
          ),
        () => child.exited,
        () =>
          expect(members(pgid)).toEqual({
            remaining: 0,
            unreaped: 0,
            states: [],
          }),
      );
    }),
  15_000,
);
