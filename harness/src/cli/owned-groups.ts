import { spawnSync } from "node:child_process";
import { closeSync, fstatSync, lstatSync, openSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { rejectionReasons, throwFailures } from "../cleanup-error.mjs";
import { type GroupEvidence, stopGroup } from "../process-group.ts";
import { type ScratchCleanup, ScratchCleanupRefused } from "../scratch.ts";

type Launch = ReturnType<typeof launchIdentity>;
export class IncompleteGroupOwnership extends Error {}

export function launchIdentity(cleanup: ScratchCleanup, index: number) {
  const path = join(cleanup.root, `cli-launch-${index}`);
  const fd = openSync(path, "wx+", 0o600);
  const identity = fstatSync(fd, { bigint: true });
  // The launch file is still the file this launch created: the path for `lsof`, or a throw.
  const verify = () => {
    cleanup.childDirectory("home");
    const current = lstatSync(path, { bigint: true });
    if (
      !current.isFile() ||
      current.dev !== identity.dev ||
      current.ino !== identity.ino ||
      current.birthtimeNs !== identity.birthtimeNs
    )
      throw new Error("CLI launch identity file changed");
    return path;
  };
  return {
    fd,
    path,
    close: () => closeSync(fd),
    unverified: new Set<number>(),
    verify,
    groups() {
      return groupsHolding(verify());
    },
  };
}

export function groupsHolding(path: string): Map<number, Set<number>> {
  const result = spawnSync("/usr/sbin/lsof", ["-nP", "-F0pg", path], {
    encoding: "utf8",
    timeout: 1500,
  });
  if (result.status === 1 && !result.stderr && !result.stdout) return new Map();
  if (result.status !== 0 || result.stderr)
    throw new Error(
      `Cannot inspect CLI launch identity: ${result.error ?? result.stderr}`,
    );
  const groups = new Map<number, Set<number>>();
  for (const record of result.stdout.split("\n")) {
    if (!record.startsWith("p")) continue;
    const match = /^p([1-9]\d*)\0g([1-9]\d*)\0$/u.exec(record);
    if (!match) throw new Error("Invalid CLI launch process-group record");
    const pid = Number(match[1]);
    const pgid = Number(match[2]);
    const members = groups.get(pgid) ?? new Set();
    members.add(pid);
    groups.set(pgid, members);
  }
  return groups;
}

/** The process groups that hold one file, as the pids of each group that hold it. */
export type Holders = Map<number, Set<number>>;
type LsofResult = {
  status: number | null;
  signal?: NodeJS.Signals | null | undefined;
  stdout: string;
  stderr: string;
  error?: Error | undefined;
};
/** One `lsof` call, as `spawnSync` runs it; a test stands in for it. */
export type LsofRun = (
  args: readonly string[],
  timeoutMs: number,
) => LsofResult;
/** The holders of every file in `paths`, from one `lsof` call: an entry for each path, empty when nothing holds it. */
export type Enumerate = (paths: readonly string[]) => Map<string, Holders>;

const realLsof: LsofRun = (args, timeoutMs) =>
  spawnSync("/usr/sbin/lsof", [...args], {
    encoding: "utf8",
    timeout: timeoutMs,
  });

/**
 * What `lsof -nP -F0pgfn -- <files>` printed, attributed to the file that each holder holds. A process set is `p<pid>\0g<pgid>\0` and
 * each file it holds follows as `f<fd>\0n<path>\0`; `n` is the canonical path, which a launch file's path is. A group that holds two
 * files is attributed to both. Every queried path gets an entry. A line that is neither set, a file before any process, and a name that
 * is none of the queried paths throw: a holder that cannot be attributed is never ignored (the group would run on, unseen) and never
 * attributed by guess (a group we cannot prove we own would be stopped).
 */
export function parseHolders(
  stdout: string,
  paths: readonly string[],
): Map<string, Holders> {
  const result = new Map<string, Holders>(
    paths.map((path) => [path, new Map<number, Set<number>>()]),
  );
  let holder: { pid: number; pgid: number } | undefined;
  for (const line of stdout.split("\n")) {
    if (line === "") continue;
    const process = /^p([1-9]\d*)\0g([1-9]\d*)\0$/u.exec(line);
    if (process) {
      holder = { pid: Number(process[1]), pgid: Number(process[2]) };
      continue;
    }
    const file = /^f([^\0]+)\0n([^\0]+)\0$/u.exec(line);
    if (!file || !holder)
      throw new Error("Invalid CLI launch process-group record");
    const holders = result.get(file[2] as string);
    if (!holders)
      throw new Error(
        `lsof named a file that is no CLI launch file: ${file[2]}`,
      );
    const members = holders.get(holder.pgid) ?? new Set<number>();
    members.add(holder.pid);
    holders.set(holder.pgid, members);
  }
  return result;
}

/**
 * The holders of every launch file, from one `lsof` call instead of one per launch (93 launches cost about 4.5 s one by one and about
 * 55 ms together). With several files `lsof` exits 1, with its answer and an empty stderr, when some file is held by nobody; any other
 * status, a failure to run, a timeout and any stderr (a file that vanished, say) are errors that name the status and the first line of
 * stderr, and the caller stops no group on them.
 */
export function holdersOf(
  paths: readonly string[],
  run: LsofRun = realLsof,
): Map<string, Holders> {
  if (paths.length === 0) return new Map();
  const result = run(
    ["-nP", "-F0pgfn", "--", ...paths],
    1500 + 10 * paths.length,
  );
  const first = result.stderr.split("\n")[0]?.trim() ?? "";
  const why = result.error
    ? `could not run (${result.error.message})`
    : result.status === null
      ? `was stopped (${result.signal ?? "no status"})`
      : result.status !== 0 && result.status !== 1
        ? `exited with status ${result.status}`
        : result.stderr
          ? "wrote to stderr"
          : undefined;
  if (why !== undefined)
    throw new Error(
      `Cannot inspect CLI launch files: lsof ${why}; status ${result.status}; ${first === "" ? "no stderr" : first}`,
    );
  return parseHolders(result.stdout, paths);
}

export function verifyGroup(
  pgid: number,
  supervisorGroup: number,
  members: readonly number[],
  proven: ReadonlySet<number>,
) {
  if (pgid <= 1 || pgid === supervisorGroup)
    throw new Error(`Refused to signal supervisor or system group ${pgid}`);
  if (members.length === 0) return false;
  if (members.length !== proven.size || members.some((pid) => !proven.has(pid)))
    throw new IncompleteGroupOwnership(
      `Refused to signal group ${pgid} without complete CLI launch ownership`,
    );
  return true;
}

/** The members of one process group, and the supervisor's own group, as `ps` reports them. */
export function groupMembers(pgid: number) {
  const ps = spawnSync("/bin/ps", ["-ax", "-o", "pid=,pgid="], {
    encoding: "utf8",
    timeout: 1000,
  });
  if (ps.status !== 0)
    throw new Error(`Cannot inspect group ${pgid}: ${ps.error ?? ps.stderr}`);
  let supervisorGroup: number | undefined;
  const members: number[] = [];
  for (const row of ps.stdout.trim().split("\n")) {
    const [pid, group] = row.trim().split(/\s+/u).map(Number);
    if (pid === process.pid) supervisorGroup = group;
    if (group === pgid && pid !== undefined) members.push(pid);
  }
  if (supervisorGroup === undefined)
    throw new Error("Cannot identify the supervisor process group");
  return { supervisorGroup, members };
}

function checkGroup(launch: Launch, pgid: number) {
  const proven = launch.groups().get(pgid) ?? new Set<number>();
  const { supervisorGroup, members } = groupMembers(pgid);
  return verifyGroup(pgid, supervisorGroup, members, proven);
}

export async function ownsGroup(launch: Launch, pgid: number) {
  const deadline = performance.now() + 200;
  while (true) {
    try {
      return checkGroup(launch, pgid);
    } catch (error) {
      if (
        !(error instanceof IncompleteGroupOwnership) ||
        performance.now() >= deadline
      )
        throw error;
      // lsof can lose a dying process's descriptor while ps still sees that member.
      await delay(25);
    }
  }
}

export async function stopDetachedGroups(
  cleanup: ScratchCleanup,
  launches: readonly Launch[],
  evidence?: GroupEvidence,
  enumerate: Enumerate = holdersOf,
) {
  try {
    const deadline = performance.now() + 5000;
    // The five seconds bound how long groups may keep appearing after they were stopped. Finding them is one `lsof` over every
    // launch file per pass (about 55 ms for ninety-three launches; one call per launch took about 4.5 s, which spent the budget before
    // the first stop). A group found on the first pass is always signalled, whatever the clock says.
    let stopped = false;
    while (true) {
      const failures: unknown[] = [];
      // Each launch's file must still be its own: one that is not is left out of the call, reported, and none of its groups is stopped.
      const paths = new Map<Launch, string>();
      for (const launch of launches) {
        try {
          paths.set(launch, launch.verify());
        } catch (error) {
          failures.push(error);
        }
      }
      // One call. If it fails, or leaves a verified file out of its answer, nothing it could have told us is stopped, `unverified`
      // groups included: a group we cannot prove we own is not signalled.
      let held = new Map<string, Holders>();
      try {
        held = enumerate([...paths.values()]);
      } catch (error) {
        failures.push(error);
        paths.clear();
      }
      const groups = [...paths].flatMap(([launch, path]) => {
        const holders = held.get(path);
        if (!holders) {
          failures.push(
            new Error(`CLI launch file missing from the lsof answer: ${path}`),
          );
          return [];
        }
        return [...new Set([...holders.keys(), ...launch.unverified])].map(
          (pgid) => ({ launch, pgid }),
        );
      });
      if (stopped && performance.now() >= deadline && groups.length > 0)
        failures.push(
          new Error("CLI launch still has detached process groups"),
        );
      else {
        if (groups.length > 0) stopped = true;
        failures.push(
          ...rejectionReasons(
            await Promise.allSettled(
              groups.map(async ({ launch, pgid }) => {
                await stopGroup(pgid, evidence, (group) =>
                  ownsGroup(launch, group),
                );
                launch.unverified.delete(pgid);
              }),
            ),
          ),
        );
      }
      throwFailures(failures);
      if (groups.length === 0) return;
    }
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new ScratchCleanupRefused(
      `Preserved scratch root ${cleanup.root}: ${reason}`,
      { cause },
    );
  }
}
