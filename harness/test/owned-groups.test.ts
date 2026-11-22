import { type ChildProcess, spawn } from "node:child_process";
import { expect, it, vi } from "vitest";
import { stopDetachedGroups } from "../src/cli/owned-groups.ts";
import type { ScratchCleanup } from "../src/scratch.ts";

const cleanup: ScratchCleanup = {
  root: "/scratch/root",
  childDirectory: () => undefined,
  removeDirectory: () => undefined,
};

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** One real process in a group of its own, standing for a server a CLI command left behind. */
function leftBehind() {
  const child: ChildProcess = spawn("/bin/sleep", ["60"], {
    detached: true,
    stdio: "ignore",
  });
  const pid = child.pid;
  if (pid === undefined) throw new Error("No pid");
  return { child, pid };
}

/**
 * A CLI launch whose `groups()` takes `cost` milliseconds on a clock the test owns, as ninety `lsof` calls do, and lists the group
 * while `listed` says so. `calls` bounds a runaway loop, so a broken loop fails the test instead of hanging it.
 */
function launch(
  clock: { now: number },
  pid: number,
  cost: number,
  listed: () => boolean,
) {
  let calls = 0;
  return {
    calls: () => calls,
    value: {
      fd: -1,
      close: () => undefined,
      unverified: new Set<number>(),
      groups() {
        calls += 1;
        if (calls > 40) throw new Error("Runaway loop");
        clock.now += cost;
        return listed()
          ? new Map([[pid, new Set([pid])]])
          : new Map<number, Set<number>>();
      },
    },
  };
}

function withClock<A>(run: (clock: { now: number }) => Promise<A>) {
  const clock = { now: 1_000 };
  const spy = vi.spyOn(performance, "now").mockImplementation(() => clock.now);
  return run(clock).finally(() => spy.mockRestore());
}

it("stops a group found by a first enumeration that outlasted the five seconds", () =>
  withClock(async (clock) => {
    const { child, pid } = leftBehind();
    try {
      const fake = launch(clock, pid, 6_000, () => alive(pid));
      const evidence: [number, number, number][] = [];
      await stopDetachedGroups(cleanup, [fake.value as never], (...row) =>
        evidence.push(row),
      );
      // It was signalled and counted, though finding it took 6 s of the clock; the second enumeration found nothing.
      // The three `groups()` calls are the first enumeration, the stop's ownership check and the second enumeration.
      expect(evidence).toEqual([[pid, 0, 0]]);
      expect(alive(pid)).toBe(false);
      expect(fake.calls()).toBe(3);
    } finally {
      if (child.pid !== undefined && alive(child.pid))
        process.kill(-child.pid, "SIGKILL");
    }
  }));

it("stops a group that a quick enumeration finds, and returns once none is left", () =>
  withClock(async (clock) => {
    const { child, pid } = leftBehind();
    try {
      const fake = launch(clock, pid, 10, () => alive(pid));
      const evidence: [number, number, number][] = [];
      await stopDetachedGroups(cleanup, [fake.value as never], (...row) =>
        evidence.push(row),
      );
      expect(evidence).toEqual([[pid, 0, 0]]);
      expect(alive(pid)).toBe(false);
      expect(fake.calls()).toBe(3);
    } finally {
      if (child.pid !== undefined && alive(child.pid))
        process.kill(-child.pid, "SIGKILL");
    }
  }));

it("still fails, naming the launch, when a group stays listed after it was stopped and the five seconds are up", () =>
  withClock(async (clock) => {
    const { child, pid } = leftBehind();
    try {
      // The listing keeps naming the group after its process is gone, as a launch file that stays held would.
      const fake = launch(clock, pid, 2_000, () => true);
      const evidence: number[] = [];
      await expect(
        stopDetachedGroups(cleanup, [fake.value as never], (group) =>
          evidence.push(group),
        ),
      ).rejects.toThrow(
        "Preserved scratch root /scratch/root: CLI launch still has detached process groups",
      );
      // One stop pass ran before it gave up: the first enumeration, the ownership check and the second enumeration took 2 s each.
      expect(evidence.length).toBeGreaterThanOrEqual(1);
      expect(alive(pid)).toBe(false);
      expect(fake.calls()).toBe(3);
    } finally {
      if (child.pid !== undefined && alive(child.pid))
        process.kill(-child.pid, "SIGKILL");
    }
  }));

it("stops a group again when it is still listed after a stop and the five seconds are not up", () =>
  withClock(async (clock) => {
    const { child, pid } = leftBehind();
    try {
      // Listed by the first two enumerations and the ownership checks between them, then gone: the second pass stops it again.
      let listed = 3;
      const fake = launch(clock, pid, 1_000, () => {
        listed -= 1;
        return listed >= 0;
      });
      const evidence: number[] = [];
      await stopDetachedGroups(cleanup, [fake.value as never], (group) =>
        evidence.push(group),
      );
      expect(evidence).toEqual([pid, pid]);
      expect(alive(pid)).toBe(false);
    } finally {
      if (child.pid !== undefined && alive(child.pid))
        process.kill(-child.pid, "SIGKILL");
    }
  }));

it("returns at once when no launch holds a group, whatever the clock says", () =>
  withClock(async (clock) => {
    const fake = launch(clock, 4242, 60_000, () => false);
    await stopDetachedGroups(cleanup, [fake.value as never]);
    expect(fake.calls()).toBe(1);
  }));

it("reports an enumeration that fails and stops no group for that launch", () =>
  withClock(async () => {
    const broken = {
      fd: -1,
      close: () => undefined,
      unverified: new Set<number>(),
      groups(): never {
        throw new Error("lsof lost the file");
      },
    };
    await expect(
      stopDetachedGroups(cleanup, [broken as never]),
    ).rejects.toThrow(
      "Preserved scratch root /scratch/root: lsof lost the file",
    );
  }));
