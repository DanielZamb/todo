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
  return {
    fd,
    close: () => closeSync(fd),
    unverified: new Set<number>(),
    groups() {
      cleanup.childDirectory("home");
      const current = lstatSync(path, { bigint: true });
      if (
        !current.isFile() ||
        current.dev !== identity.dev ||
        current.ino !== identity.ino ||
        current.birthtimeNs !== identity.birthtimeNs
      )
        throw new Error("CLI launch identity file changed");
      return groupsHolding(path);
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
) {
  try {
    const deadline = performance.now() + 5000;
    // The five seconds bound how long groups may keep appearing after they were stopped, not how long finding them takes: each
    // `groups()` is one `lsof` per CLI launch, so a Scenario with ninety launches spends about four seconds in its first
    // enumeration alone. A group found on the first pass is always signalled, whatever the clock says.
    let stopped = false;
    while (true) {
      const failures: unknown[] = [];
      const groups = launches.flatMap((launch) => {
        try {
          return [
            ...new Set([...launch.groups().keys(), ...launch.unverified]),
          ].map((pgid) => ({ launch, pgid }));
        } catch (error) {
          failures.push(error);
          return [];
        }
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
