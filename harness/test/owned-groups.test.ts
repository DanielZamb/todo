import { type ChildProcess, spawn } from "node:child_process";
import { expect, it, vi } from "vitest";
import {
  type Enumerate,
  type Holders,
  holdersOf,
  type LsofRun,
  launchIdentity,
  parseHolders,
  stopDetachedGroups,
} from "../src/cli/owned-groups.ts";
import { type ScratchCleanup, withScratch } from "../src/scratch.ts";
import { hasPosixTools } from "./support/platform.ts";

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
function leftBehind(stdin: number | "ignore" = "ignore") {
  const child: ChildProcess = spawn("/bin/sleep", ["60"], {
    detached: true,
    stdio: [stdin, "ignore", "ignore"],
  });
  const pid = child.pid;
  if (pid === undefined) throw new Error("No pid");
  return { child, pid };
}

function kill(child: ChildProcess) {
  if (child.pid !== undefined && alive(child.pid))
    process.kill(-child.pid, "SIGKILL");
}

const file = (index: number) => `/scratch/root/cli-launch-${index}`;
// What `lsof -F0pgfn` prints: a process set, then a file set for each file that process holds.
const proc = (pid: number, pgid: number) => `p${pid}\0g${pgid}\0\n`;
const held = (fd: number, path: string) => `f${fd}\0n${path}\0\n`;
const groupsOf = (...rows: [number, number[]][]): Holders =>
  new Map(rows.map(([pgid, pids]) => [pgid, new Set(pids)]));

// The pure reading of one `lsof` answer.

it("attributes each group to the launch file it holds, one entry for every file", () => {
  const stdout =
    proc(100, 100) +
    held(3, file(0)) +
    proc(101, 100) +
    held(3, file(0)) +
    proc(200, 200) +
    held(5, file(1));
  expect(parseHolders(stdout, [file(0), file(1), file(2)])).toEqual(
    new Map([
      [file(0), groupsOf([100, [100, 101]])],
      [file(1), groupsOf([200, [200]])],
      [file(2), groupsOf()],
    ]),
  );
});

it("attributes a group that holds two launch files to both", () => {
  const stdout =
    proc(100, 100) +
    held(3, file(0)) +
    held(4, file(1)) +
    proc(101, 100) +
    held(3, file(0));
  expect(parseHolders(stdout, [file(0), file(1)])).toEqual(
    new Map([
      [file(0), groupsOf([100, [100, 101]])],
      [file(1), groupsOf([100, [100]])],
    ]),
  );
});

it("counts a process once when it holds one file at two descriptors", () => {
  const stdout = proc(100, 100) + held(3, file(0)) + held(4, file(0));
  expect(parseHolders(stdout, [file(0)])).toEqual(
    new Map([[file(0), groupsOf([100, [100]])]]),
  );
});

it("attributes by the whole name, so that launch 10 is not launch 1", () => {
  const stdout = proc(300, 300) + held(3, file(10));
  expect(parseHolders(stdout, [file(1), file(10)])).toEqual(
    new Map([
      [file(1), groupsOf()],
      [file(10), groupsOf([300, [300]])],
    ]),
  );
});

it("gives every file an empty entry for an empty answer", () => {
  const empty = new Map([
    [file(0), groupsOf()],
    [file(1), groupsOf()],
  ]);
  expect(parseHolders("", [file(0), file(1)])).toEqual(empty);
  expect(parseHolders("\n", [file(0), file(1)])).toEqual(empty);
});

it("refuses an answer it cannot attribute, and never reads part of it", () => {
  const known = proc(100, 100) + held(3, file(0));
  const invalid = "Invalid CLI launch process-group record";
  for (const stdout of [
    `${known}garbage\n`,
    `${known}p101\0\n`,
    `${known}p101\0g\0\n`,
    `${known}p0\0g0\0\n`,
    `${known}p101\0g-1\0\n`,
    `${known}p101\0gabc\0\n`,
    // a file before any process
    held(3, file(0)),
    // a file set with no name
    `${proc(100, 100)}f3\0\n`,
    `${proc(100, 100)}f\0n${file(0)}\0\n`,
    // a name that is not terminated
    `${proc(100, 100)}f3\0n${file(0)}\n`,
  ])
    expect(() => parseHolders(stdout, [file(0)])).toThrow(new Error(invalid));
});

it("refuses a file that is no launch file, whatever it holds", () => {
  const stdout = proc(100, 100) + held(3, file(0)) + held(4, "/scratch/other");
  expect(() => parseHolders(stdout, [file(0)])).toThrow(
    new Error("lsof named a file that is no CLI launch file: /scratch/other"),
  );
  // a prefix of a launch file is not that file
  expect(() =>
    parseHolders(proc(100, 100) + held(3, file(1)), [file(10)]),
  ).toThrow(
    new Error(`lsof named a file that is no CLI launch file: ${file(1)}`),
  );
});

// The one call.

type Result = ReturnType<LsofRun>;

function fakeRun(result: Result) {
  const calls: { args: readonly string[]; timeoutMs: number }[] = [];
  const run: LsofRun = (args, timeoutMs) => {
    calls.push({ args, timeoutMs });
    return result;
  };
  return { calls, run };
}

it("makes no call for no launch files", () => {
  const fake = fakeRun({ status: 0, stdout: "", stderr: "" });
  expect(holdersOf([], fake.run)).toEqual(new Map());
  expect(fake.calls).toEqual([]);
});

it("asks about every launch file in one call, naming them after --", () => {
  const answer = fakeRun({ status: 0, stdout: "", stderr: "" });
  holdersOf([file(0), file(1), file(2)], answer.run);
  expect(answer.calls).toEqual([
    {
      args: ["-nP", "-F0pgfn", "--", file(0), file(1), file(2)],
      timeoutMs: 1530,
    },
  ]);
  const many = fakeRun({ status: 0, stdout: "", stderr: "" });
  const files = Array.from({ length: 93 }, (_, index) => file(index));
  holdersOf(files, many.run);
  expect(many.calls).toHaveLength(1);
  expect(many.calls[0]).toEqual({
    args: ["-nP", "-F0pgfn", "--", ...files],
    timeoutMs: 2430,
  });
});

it("accepts exit 1 with an answer and no stderr: some file is held by nobody", () => {
  const fake = fakeRun({
    status: 1,
    stdout: proc(100, 100) + held(3, file(0)),
    stderr: "",
  });
  expect(holdersOf([file(0), file(1)], fake.run)).toEqual(
    new Map([
      [file(0), groupsOf([100, [100]])],
      [file(1), groupsOf()],
    ]),
  );
});

it("accepts exit 0 with an answer, and exit 1 with none: nothing holds any file", () => {
  expect(
    holdersOf(
      [file(0)],
      fakeRun({
        status: 0,
        stdout: proc(100, 100) + held(3, file(0)),
        stderr: "",
      }).run,
    ),
  ).toEqual(new Map([[file(0), groupsOf([100, [100]])]]));
  expect(
    holdersOf(
      [file(0), file(1)],
      fakeRun({ status: 1, stdout: "", stderr: "" }).run,
    ),
  ).toEqual(
    new Map([
      [file(0), groupsOf()],
      [file(1), groupsOf()],
    ]),
  );
});

it("fails, naming the cause, the status and the first line of stderr, instead of answering no groups", () => {
  const partial = proc(100, 100) + held(3, file(0));
  const refusal = (result: Result, message: string) =>
    expect(() => holdersOf([file(0), file(1)], fakeRun(result).run)).toThrow(
      new Error(`Cannot inspect CLI launch files: ${message}`),
    );
  refusal(
    {
      status: null,
      stdout: "",
      stderr: "",
      error: new Error("spawnSync /usr/sbin/lsof ENOENT"),
    },
    "lsof could not run (spawnSync /usr/sbin/lsof ENOENT); status null; no stderr",
  );
  refusal(
    { status: null, signal: "SIGTERM", stdout: partial, stderr: "" },
    "lsof was stopped (SIGTERM); status null; no stderr",
  );
  refusal(
    { status: 2, stdout: partial, stderr: "" },
    "lsof exited with status 2; status 2; no stderr",
  );
  // A file that vanished: exit 1 with part of the answer, and stderr naming the file.
  refusal(
    {
      status: 1,
      stdout: partial,
      stderr: `lsof: status error on ${file(1)}: No such file or directory\nlsof: more\n`,
    },
    `lsof wrote to stderr; status 1; lsof: status error on ${file(1)}: No such file or directory`,
  );
  refusal(
    { status: 0, stdout: partial, stderr: "lsof: WARNING: can't stat()\n" },
    "lsof wrote to stderr; status 0; lsof: WARNING: can't stat()",
  );
});

it("refuses a malformed answer from a successful call", () => {
  expect(() =>
    holdersOf(
      [file(0)],
      fakeRun({ status: 0, stdout: "garbage\n", stderr: "" }).run,
    ),
  ).toThrow(new Error("Invalid CLI launch process-group record"));
});

it.runIf(hasPosixTools)(
  "reads what the real lsof prints for several files, one of them held by nobody",
  async () => {
    await withScratch(
      "owned-groups-real-lsof",
      async (_root, _env, scratch) => {
        const first = launchIdentity(scratch, 0);
        const idle = launchIdentity(scratch, 1);
        const second = launchIdentity(scratch, 2);
        const one = leftBehind(first.fd);
        const two = leftBehind(second.fd);
        try {
          first.close();
          idle.close();
          second.close();
          // Exit 1 with an answer: the real status of a batch in which one file is held by nobody.
          expect(holdersOf([first.path, idle.path, second.path])).toEqual(
            new Map([
              [first.path, groupsOf([one.pid, [one.pid]])],
              [idle.path, groupsOf()],
              [second.path, groupsOf([two.pid, [two.pid]])],
            ]),
          );
        } finally {
          kill(one.child);
          kill(two.child);
        }
      },
    );
  },
);

// One pass of the stop over a clock the test owns.

/**
 * A CLI launch whose `groups()` is the fresh ownership proof before a signal (one `lsof` for one file): it takes `cost` milliseconds
 * and lists the group while `listed` says so. `verify()` is the identity check the pass makes first. A broken loop fails the test
 * instead of hanging it.
 */
function launch(
  index: number,
  clock: { now: number },
  pid: number,
  cost: number,
  listed: () => boolean,
) {
  let proofs = 0;
  return {
    proofs: () => proofs,
    value: {
      fd: -1,
      path: file(index),
      close: () => undefined,
      unverified: new Set<number>(),
      verify: () => file(index),
      groups() {
        proofs += 1;
        if (proofs > 40) throw new Error("Runaway loop");
        clock.now += cost;
        return listed() ? groupsOf([pid, [pid]]) : groupsOf();
      },
    },
  };
}

/** The one enumeration of a pass: `lsof` over every launch file, `cost` milliseconds, naming the group of launch 0 while `listed` says so. */
function enumeration(
  clock: { now: number },
  pid: number,
  cost: number,
  listed: () => boolean,
) {
  const calls: string[][] = [];
  const enumerate: Enumerate = (paths) => {
    calls.push([...paths]);
    if (calls.length > 40) throw new Error("Runaway loop");
    clock.now += cost;
    return new Map(
      paths.map((path) => [
        path,
        path === file(0) && listed() ? groupsOf([pid, [pid]]) : groupsOf(),
      ]),
    );
  };
  return { calls, enumerate };
}

function withClock<A>(run: (clock: { now: number }) => Promise<A>) {
  const clock = { now: 1_000 };
  const spy = vi.spyOn(performance, "now").mockImplementation(() => clock.now);
  return run(clock).finally(() => spy.mockRestore());
}

it.runIf(hasPosixTools)(
  "stops a group found by a first enumeration that outlasted the five seconds",
  () =>
    withClock(async (clock) => {
      const { child, pid } = leftBehind();
      try {
        const fake = launch(0, clock, pid, 10, () => alive(pid));
        const scan = enumeration(clock, pid, 6_000, () => alive(pid));
        const evidence: [number, number, number][] = [];
        await stopDetachedGroups(
          cleanup,
          [fake.value as never],
          (...row) => evidence.push(row),
          scan.enumerate,
        );
        // It was signalled and counted, though finding it took 6 s of the clock; the second enumeration found nothing.
        expect(evidence).toEqual([[pid, 0, 0]]);
        expect(alive(pid)).toBe(false);
        expect(scan.calls).toEqual([[file(0)], [file(0)]]);
        expect(fake.proofs()).toBe(1);
      } finally {
        kill(child);
      }
    }),
);

it.runIf(hasPosixTools)(
  "stops a group that a quick enumeration finds, and returns once none is left",
  () =>
    withClock(async (clock) => {
      const { child, pid } = leftBehind();
      try {
        const fake = launch(0, clock, pid, 10, () => alive(pid));
        const scan = enumeration(clock, pid, 10, () => alive(pid));
        const evidence: [number, number, number][] = [];
        await stopDetachedGroups(
          cleanup,
          [fake.value as never],
          (...row) => evidence.push(row),
          scan.enumerate,
        );
        expect(evidence).toEqual([[pid, 0, 0]]);
        expect(alive(pid)).toBe(false);
        expect(scan.calls).toHaveLength(2);
        expect(fake.proofs()).toBe(1);
      } finally {
        kill(child);
      }
    }),
);

it.runIf(hasPosixTools)(
  "still fails, naming the launch, when a group stays listed after it was stopped and the five seconds are up",
  () =>
    withClock(async (clock) => {
      const { child, pid } = leftBehind();
      try {
        // The listing keeps naming the group after its process is gone, as a launch file that stays held would.
        const fake = launch(0, clock, pid, 2_000, () => true);
        const scan = enumeration(clock, pid, 2_000, () => true);
        const evidence: number[] = [];
        await expect(
          stopDetachedGroups(
            cleanup,
            [fake.value as never],
            (group) => evidence.push(group),
            scan.enumerate,
          ),
        ).rejects.toThrow(
          "Preserved scratch root /scratch/root: CLI launch still has detached process groups",
        );
        // One stop pass ran before it gave up: the first enumeration, the ownership check and the second enumeration took 2 s each.
        expect(evidence.length).toBeGreaterThanOrEqual(1);
        expect(alive(pid)).toBe(false);
        expect(scan.calls).toHaveLength(2);
        expect(fake.proofs()).toBe(1);
      } finally {
        kill(child);
      }
    }),
);

it.runIf(hasPosixTools)(
  "stops a group again when it is still listed after a stop and the five seconds are not up",
  () =>
    withClock(async (clock) => {
      const { child, pid } = leftBehind();
      try {
        // Listed by the first two enumerations and the ownership check between them, then gone: the second pass stops it again.
        let listed = 3;
        const next = () => {
          listed -= 1;
          return listed >= 0;
        };
        const fake = launch(0, clock, pid, 1_000, next);
        const scan = enumeration(clock, pid, 1_000, next);
        const evidence: number[] = [];
        await stopDetachedGroups(
          cleanup,
          [fake.value as never],
          (group) => evidence.push(group),
          scan.enumerate,
        );
        expect(evidence).toEqual([pid, pid]);
        expect(alive(pid)).toBe(false);
        expect(scan.calls).toHaveLength(3);
      } finally {
        kill(child);
      }
    }),
);

it("returns at once when no launch holds a group, whatever the clock says", () =>
  withClock(async (clock) => {
    const fake = launch(0, clock, 4242, 60_000, () => false);
    const scan = enumeration(clock, 4242, 60_000, () => false);
    await stopDetachedGroups(
      cleanup,
      [fake.value as never],
      undefined,
      scan.enumerate,
    );
    expect(scan.calls).toEqual([[file(0)]]);
    expect(fake.proofs()).toBe(0);
  }));

// A pass over fake launches and fake pgids. No process has these pgids, so a stop signals nothing and its evidence row says which
// groups it was asked to stop. A pgid above the largest pid is never a real group.

type Answer = Record<number, Record<number, number[]>>;

/** The answers of successive enumerations, keyed by launch index then pgid; every later enumeration finds nothing. */
function scripted(...answers: Answer[]) {
  const calls: string[][] = [];
  const enumerate: Enumerate = (paths) => {
    const answer = answers[calls.length] ?? {};
    calls.push([...paths]);
    if (calls.length > 10) throw new Error("Runaway loop");
    return new Map(
      paths.map((path) => [
        path,
        groupsOf(
          ...Object.entries(answer[Number(path.split("-").at(-1))] ?? {}).map(
            ([pgid, pids]) => [Number(pgid), pids] as [number, number[]],
          ),
        ),
      ]),
    );
  };
  return { calls, enumerate };
}

function fakeLaunch(
  index: number,
  options: {
    unverified?: number[];
    identity?: Error;
    groups?: () => Holders;
  } = {},
) {
  let proofs = 0;
  return {
    proofs: () => proofs,
    value: {
      fd: -1,
      path: file(index),
      close: () => undefined,
      unverified: new Set<number>(options.unverified ?? []),
      verify() {
        if (options.identity) throw options.identity;
        return file(index);
      },
      groups() {
        proofs += 1;
        return options.groups?.() ?? groupsOf();
      },
    },
  };
}

const pgids = (rows: [number, number, number][]) =>
  rows.map(([pgid]) => pgid).sort((a, b) => a - b);

it.runIf(hasPosixTools)(
  "asks once per pass, about all ninety-three launches, and checks only the launch that holds a group",
  async () => {
    const launches = Array.from({ length: 93 }, (_, index) =>
      fakeLaunch(index),
    );
    const scan = scripted({ 5: { 900105: [900105] } });
    const evidence: [number, number, number][] = [];
    await stopDetachedGroups(
      cleanup,
      launches.map((one) => one.value as never),
      (...row) => evidence.push(row),
      scan.enumerate,
    );
    const everyFile = Array.from({ length: 93 }, (_, index) => file(index));
    // Two passes, one call each: the stop pass and the pass that found nothing.
    expect(scan.calls).toEqual([everyFile, everyFile]);
    expect(evidence).toEqual([[900105, 0, 0]]);
    expect(launches.map((one) => one.proofs())).toEqual(
      Array.from({ length: 93 }, (_, index) => (index === 5 ? 1 : 0)),
    );
  },
);

it.runIf(hasPosixTools)(
  "attributes a group to the launch whose file it holds",
  async () => {
    const launches = [0, 1, 2].map((index) => fakeLaunch(index));
    const scan = scripted({ 2: { 900210: [900210] } });
    await stopDetachedGroups(
      cleanup,
      launches.map((one) => one.value as never),
      undefined,
      scan.enumerate,
    );
    expect(launches.map((one) => one.proofs())).toEqual([0, 0, 1]);
  },
);

it.runIf(hasPosixTools)(
  "passes a group that two launches hold to the ownership check of both",
  async () => {
    const { child, pid } = leftBehind();
    try {
      const members = () => (alive(pid) ? groupsOf([pid, [pid]]) : groupsOf());
      const launches = [0, 1].map((index) =>
        fakeLaunch(index, { groups: members }),
      );
      const scan = scripted({ 0: { [pid]: [pid] }, 1: { [pid]: [pid] } });
      const evidence: [number, number, number][] = [];
      await stopDetachedGroups(
        cleanup,
        launches.map((one) => one.value as never),
        (...row) => evidence.push(row),
        scan.enumerate,
      );
      // Each launch asked for its own proof and stopped the group; the second found it gone or went down with it.
      expect(launches.map((one) => one.proofs())).toEqual([1, 1]);
      expect(pgids(evidence)).toEqual([pid, pid]);
      expect(alive(pid)).toBe(false);
    } finally {
      kill(child);
    }
  },
);

it.runIf(hasPosixTools)(
  "stops a group of `unverified` together with the groups the answer names, and forgets it",
  async () => {
    const one = fakeLaunch(0, { unverified: [900040] });
    const scan = scripted({ 0: { 900041: [900041] } });
    const evidence: [number, number, number][] = [];
    await stopDetachedGroups(
      cleanup,
      [one.value as never],
      (...row) => evidence.push(row),
      scan.enumerate,
    );
    expect(pgids(evidence)).toEqual([900040, 900041]);
    expect([...one.value.unverified]).toEqual([]);
  },
);

it.runIf(hasPosixTools)(
  "leaves a launch whose identity file changed out of the call, reports it, and stops the others",
  async () => {
    const launches = [
      fakeLaunch(0),
      fakeLaunch(1, {
        identity: new Error("CLI launch identity file changed"),
      }),
      fakeLaunch(2),
    ];
    const scan = scripted({
      0: { 900010: [900010] },
      1: { 900011: [900011] },
      2: { 900012: [900012] },
    });
    const evidence: [number, number, number][] = [];
    await expect(
      stopDetachedGroups(
        cleanup,
        launches.map((one) => one.value as never),
        (...row) => evidence.push(row),
        scan.enumerate,
      ),
    ).rejects.toThrow(
      "Preserved scratch root /scratch/root: CLI launch identity file changed",
    );
    expect(scan.calls).toEqual([[file(0), file(2)]]);
    expect(pgids(evidence)).toEqual([900010, 900012]);
    expect(launches.map((one) => one.proofs())).toEqual([1, 0, 1]);
  },
);

it("stops no group, `unverified` ones included, when the one call fails", async () => {
  const one = fakeLaunch(0, { unverified: [900200] });
  const evidence: [number, number, number][] = [];
  await expect(
    stopDetachedGroups(
      cleanup,
      [one.value as never],
      (...row) => evidence.push(row),
      () => {
        throw new Error("lsof lost the file");
      },
    ),
  ).rejects.toThrow("Preserved scratch root /scratch/root: lsof lost the file");
  expect(evidence).toEqual([]);
  expect(one.proofs()).toBe(0);
  expect([...one.value.unverified]).toEqual([900200]);
});

it("says what failed, and stops nothing, when lsof reports a missing file on stderr", async () => {
  const launches = [fakeLaunch(0), fakeLaunch(1, { unverified: [900300] })];
  const evidence: [number, number, number][] = [];
  const stderr = `lsof: status error on ${file(1)}: No such file or directory\n`;
  await expect(
    stopDetachedGroups(
      cleanup,
      launches.map((one) => one.value as never),
      (...row) => evidence.push(row),
      (paths) =>
        holdersOf(paths, () => ({
          status: 1,
          stdout: proc(900301, 900301) + held(3, file(0)),
          stderr,
        })),
    ),
  ).rejects.toThrow(
    `Preserved scratch root /scratch/root: Cannot inspect CLI launch files: lsof wrote to stderr; status 1; lsof: status error on ${file(1)}: No such file or directory`,
  );
  expect(evidence).toEqual([]);
  expect(launches.map((one) => one.proofs())).toEqual([0, 0]);
});

it.runIf(hasPosixTools)(
  "skips a launch missing from the answer, names its file, and stops the others",
  async () => {
    const launches = [fakeLaunch(0), fakeLaunch(1, { unverified: [900021] })];
    const evidence: [number, number, number][] = [];
    await expect(
      stopDetachedGroups(
        cleanup,
        launches.map((one) => one.value as never),
        (...row) => evidence.push(row),
        () => new Map([[file(0), groupsOf([900020, [900020]])]]),
      ),
    ).rejects.toThrow(
      `Preserved scratch root /scratch/root: CLI launch file missing from the lsof answer: ${file(1)}`,
    );
    expect(evidence).toEqual([[900020, 0, 0]]);
    expect([...(launches[1]?.value.unverified ?? [])]).toEqual([900021]);
  },
);

it("does not stop a group that the answer attributes to no launch of the pass", async () => {
  const one = fakeLaunch(0);
  const evidence: [number, number, number][] = [];
  await stopDetachedGroups(
    cleanup,
    [one.value as never],
    (...row) => evidence.push(row),
    () =>
      new Map([
        [file(0), groupsOf()],
        [file(7), groupsOf([900030, [900030]])],
      ]),
  );
  expect(evidence).toEqual([]);
  expect(one.proofs()).toBe(0);
});

it.runIf(hasPosixTools)(
  "stops a real group that one real lsof call finds among launch files held by nobody",
  async () => {
    await withScratch(
      "owned-groups-real-stop",
      async (_root, _env, scratch) => {
        const first = launchIdentity(scratch, 0);
        const idle = launchIdentity(scratch, 1);
        const second = launchIdentity(scratch, 2);
        const one = leftBehind(second.fd);
        try {
          first.close();
          idle.close();
          second.close();
          const evidence: [number, number, number][] = [];
          await stopDetachedGroups(scratch, [first, idle, second], (...row) =>
            evidence.push(row),
          );
          expect(evidence).toEqual([[one.pid, 0, 0]]);
          expect(alive(one.pid)).toBe(false);
        } finally {
          kill(one.child);
        }
      },
    );
  },
);
