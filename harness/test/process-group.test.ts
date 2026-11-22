import native, { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { vi } from "vitest";
import { withCleanup } from "../src/cleanup-error.mjs";
import { proveIsolation, sandboxExec } from "../src/isolation.ts";
import {
  countGroupMembers,
  drainBoundMs,
  groupControl,
  runGroupBytes,
  startGroup,
  stopGroup,
  untilAborted,
} from "../src/process-group.ts";
import { ScratchCleanupRefused, withScratch } from "../src/scratch.ts";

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
    exiting: 0,
    states: ["Z+", "Ss"],
  });
  expect(countGroupMembers(" 88 S<s\n", 81)).toEqual({
    remaining: 0,
    unreaped: 0,
    exiting: 0,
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
              exiting: 0,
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
            exiting: 0,
            states: [],
          }),
      );
    }),
  15_000,
);

// P1 b681d7f9. On macOS a group whose members are all being torn down (`ps` state `E`, printed `?E` or
// `?Es`) or are zombies answers a signal with EPERM, and it is gone a moment later. The tests below stand
// in for the operating system with literal censuses, so each rule is one test and nothing flakes.
const group = 70_000;
const others = " 88 Ss\n";
const only = (...states: string[]) =>
  `${states.map((state) => ` ${group} ${state}\n`).join("")}${others}`;
const denied = () =>
  Object.assign(new Error("operation not permitted"), { code: "EPERM" });

function standIn(
  kill: (pid: number, signal: NodeJS.Signals | 0) => void,
  ...censuses: readonly (string | Error)[]
) {
  const kills: [number, NodeJS.Signals | 0][] = [];
  const sleeps: number[] = [];
  const censused: number[] = [];
  let clock = 0;
  let next = 0;
  const control = groupControl({
    kill: (pid, signal) => {
      kills.push([pid, signal]);
      kill(pid, signal);
    },
    census: (pgid) => {
      censused.push(clock);
      const answer = censuses[Math.min(next++, censuses.length - 1)];
      if (answer instanceof Error) throw answer;
      return countGroupMembers(String(answer), pgid);
    },
    sleep: async (ms) => {
      if (sleeps.length >= 5_000) throw new Error("runaway sleep");
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
  });
  return {
    stop: control.stopGroup,
    kills,
    sleeps,
    censused,
    clock: () => clock,
  };
}
// Signal 0 is where the observed failures were thrown: "EPERM signaling group 72154 with 0".
const deniedAfterTerm =
  (error: Error) => (_pid: number, signal: NodeJS.Signals | 0) => {
    if (signal === 0) throw error;
  };

it("counts an exiting member (the flag E, whatever precedes it) apart from a live one, and apart from a zombie", () => {
  expect(
    countGroupMembers(
      " 81 ?Es\n 81 ?E\n 81 SE\n 81 Z+\n 81 S\n 81 ?\n 88 ?E\n",
      81,
    ),
  ).toEqual({
    remaining: 5,
    unreaped: 1,
    exiting: 3,
    states: ["?Es", "?E", "SE", "Z+", "S", "?"],
  });
});

it("treats a group of exiting members as gone once the census is empty, and the run passes", async () => {
  const error = denied();
  const world = standIn(
    deniedAfterTerm(error),
    only("?Es"),
    only("?Es"),
    only(),
    only(),
  );
  const evidence = vi.fn();
  await expect(world.stop(group, evidence)).resolves.toEqual({
    remaining: 0,
    unreaped: 0,
  });
  expect(world.kills).toEqual([
    [-group, "SIGTERM"],
    [-group, 0],
  ]);
  // Two looks at an exiting group, 25 ms apart, then it is empty; the final census sees nothing.
  expect(world.sleeps).toEqual([25, 25]);
  expect(world.censused).toEqual([0, 25, 50, 50]);
  expect(evidence.mock.calls).toEqual([[group, 0, 0]]);
});

it("treats a group of zombies as gone at once, and reports them as unreaped", async () => {
  const world = standIn((_pid, signal) => {
    if (signal === "SIGTERM") throw denied();
  }, only("Z+"));
  const evidence = vi.fn();
  await expect(world.stop(group, evidence)).resolves.toEqual({
    remaining: 0,
    unreaped: 1,
  });
  expect(world.kills).toEqual([[-group, "SIGTERM"]]);
  // Nothing waited for them at the signal; the final census waits its 1,500 ms for them to be reaped.
  expect(world.clock()).toBe(1_500);
  expect(evidence.mock.calls).toEqual([[group, 0, 1]]);
});

it("lets an exiting member become a zombie and then leave", async () => {
  const world = standIn(
    deniedAfterTerm(denied()),
    only("?E"),
    only("Z"),
    only(),
  );
  await expect(world.stop(group)).resolves.toEqual({
    remaining: 0,
    unreaped: 0,
  });
  expect(world.sleeps).toEqual([25]);
});

it("refuses at once when a member is alive, with the census and the native EPERM", async () => {
  const error = denied();
  const world = standIn((_pid, signal) => {
    if (signal === "SIGTERM") throw error;
  }, ` ${group} S\n ${group} ?Es\n${others}`);
  const evidence = vi.fn();
  const refused = await world
    .stop(group, evidence)
    .catch((cause: unknown) => cause);
  expect(refused).toBeInstanceOf(Error);
  expect((refused as Error).message).toBe(
    `EPERM signaling group ${group} with SIGTERM; census states: S, ?Es; 2 remaining (1 exiting), 0 unreaped`,
  );
  expect(refused).toMatchObject({
    code: "EPERM",
    pgid: group,
    signal: "SIGTERM",
    members: { remaining: 2, unreaped: 0, exiting: 1, states: ["S", "?Es"] },
  });
  expect((refused as Error).cause).toBe(error);
  expect(world.sleeps).toEqual([]);
  expect(evidence).not.toHaveBeenCalled();
});

it("refuses when the census itself fails, keeping both causes", async () => {
  const error = denied();
  const census = new Error("controlled census failure");
  const world = standIn(deniedAfterTerm(error), census);
  const refused = await world.stop(group).catch((cause: unknown) => cause);
  expect(refused).toBeInstanceOf(AggregateError);
  const failure = refused as AggregateError;
  expect(failure.message).toBe(
    `EPERM signaling group ${group} with 0 and fresh process census failed: Error: controlled census failure`,
  );
  expect(failure.errors).toEqual([error, census]);
  expect(failure.cause).toBe(error);
});

it(`refuses exiting members that are still there after the ${drainBoundMs} ms bound`, async () => {
  expect(drainBoundMs).toBe(1_000);
  const error = denied();
  const world = standIn(deniedAfterTerm(error), only("?Es"));
  const refused = await world.stop(group).catch((cause: unknown) => cause);
  expect((refused as Error).message).toBe(
    `EPERM signaling group ${group} with 0; census states: ?Es; 1 remaining (1 exiting), 0 unreaped; the exiting members did not leave within 1000 ms`,
  );
  expect((refused as Error).cause).toBe(error);
  // The first look and one look per 25 ms until the bound: 40 sleeps, and it stops at 1,000 ms.
  expect(world.sleeps).toHaveLength(40);
  expect(world.clock()).toBe(1_000);
});

it("refuses when a live member appears while the exiting ones drain", async () => {
  const world = standIn(deniedAfterTerm(denied()), only("?Es"), only("S"));
  const refused = await world.stop(group).catch((cause: unknown) => cause);
  expect(refused).toMatchObject({
    code: "EPERM",
    members: { remaining: 1, exiting: 0, states: ["S"] },
  });
  expect(world.sleeps).toEqual([25]);
});

it("drains the same way when the EPERM comes with SIGKILL after the 500 ms grace", async () => {
  const world = standIn(
    (_pid, signal) => {
      if (signal === "SIGKILL") throw denied();
    },
    only("?Es"),
    only(),
    only(),
  );
  await expect(world.stop(group)).resolves.toEqual({
    remaining: 0,
    unreaped: 0,
  });
  expect(world.kills.at(-1)).toEqual([-group, "SIGKILL"]);
  // 20 sleeps of 25 ms while signal 0 succeeds, then one while the exiting member leaves.
  expect(world.sleeps).toHaveLength(21);
});

it("rethrows an error that is not EPERM, and treats ESRCH as a group that is gone", async () => {
  const other = Object.assign(new Error("other"), { code: "EACCES" });
  await expect(
    standIn(() => {
      throw other;
    }, only()).stop(group),
  ).rejects.toBe(other);
  const world = standIn(() => {
    throw Object.assign(new Error("no such group"), { code: "ESRCH" });
  }, only());
  await expect(world.stop(group)).resolves.toEqual({
    remaining: 0,
    unreaped: 0,
  });
});

it("still refuses a group the final census finds alive, with its counts", async () => {
  const world = standIn((_pid, signal) => {
    if (signal === 0)
      throw Object.assign(new Error("no such group"), { code: "ESRCH" });
  }, only("S"));
  const evidence = vi.fn();
  const refused = await world
    .stop(group, evidence)
    .catch((cause: unknown) => cause);
  expect((refused as Error).message).toBe(
    `Process group ${group} still has 1 live members and 0 unreaped`,
  );
  expect(refused).toMatchObject({
    pgid: group,
    members: { remaining: 1, unreaped: 0, states: ["S"] },
  });
  expect(world.clock()).toBe(1_500);
  expect(evidence.mock.calls).toEqual([[group, 1, 0]]);
});

it("runs the real defaults on a real short-lived group: signalled, gone, nothing left", async () => {
  const child = startGroup(["/bin/sleep", "30"], {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
  });
  const pgid = child.pgid;
  if (pgid === undefined) throw new Error("The group did not start");
  const evidence = vi.fn();
  await expect(stopGroup(pgid, evidence)).resolves.toEqual({
    remaining: 0,
    unreaped: 0,
  });
  await child.exited;
  expect(evidence.mock.calls).toEqual([[pgid, 0, 0]]);
  expect(members(pgid)).toEqual({
    remaining: 0,
    unreaped: 0,
    exiting: 0,
    states: [],
  });
});

it("releases the scratch root when the group drained, and keeps it when the group refuses", async () => {
  // The group is a real child's, so its census rows are written for the pgid the run gives.
  const run = (...censuses: string[][]) =>
    withScratch("b681-root", async (root, env) => {
      const outcome = await runGroupBytes(["/usr/bin/true"], {
        cwd: root,
        env,
        timeoutMs: 5_000,
        stop: groupControl({
          kill: () => {
            throw denied();
          },
          census: (pgid) =>
            countGroupMembers(
              `${(censuses.shift() ?? []).map((state) => ` ${pgid} ${state}\n`).join("")}${others}`,
              pgid,
            ),
          sleep: async () => undefined,
        }).stopGroup,
      }).then(
        (result) => ({ kind: "released" as const, exitCode: result.exitCode }),
        (error: unknown) => ({ kind: "refused" as const, error }),
      );
      return { root, outcome };
    });
  // The group drains: the root is released, and the run passes.
  const drained = await run(["?Es"], []);
  expect(drained.outcome).toEqual({ kind: "released", exitCode: 0 });
  expect(existsSync(drained.root)).toBe(false);
  // A live member: the stop refuses and the cleanup names the root it kept.
  const refused = await run(["S"]);
  if (refused.outcome.kind !== "refused")
    throw new Error("The stop did not refuse");
  const { error } = refused.outcome;
  expect(error).toBeInstanceOf(ScratchCleanupRefused);
  expect((error as Error).message).toMatch(
    new RegExp(
      `^Preserved scratch root ${refused.root}: EPERM signaling group \\d+ with SIGTERM; census states: S; 1 remaining \\(0 exiting\\), 0 unreaped$`,
      "u",
    ),
  );
  // withScratch released this root, because the caller caught the refusal; nothing is left behind.
  expect(existsSync(refused.root)).toBe(false);
});
