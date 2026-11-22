import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { rejectionReasons, throwFailures } from "../cleanup-error.mjs";
import { type GroupEvidence, stopGroup } from "../process-group.ts";
import { type ScratchCleanup, ScratchCleanupRefused } from "../scratch.ts";
import {
  groupMembers,
  groupsHolding,
  IncompleteGroupOwnership,
  verifyGroup,
} from "./owned-groups.ts";

/**
 * The server a CLI starts on demand is detached and inherits no launch file, so
 * the launch census never sees it. It does publish its endpoint as a Unix
 * socket beside the session's database. That socket, inside the session's own
 * scratch root, is the evidence that a process is this session's server.
 */
export const serverSocket = (database: string) => `${database}.sock`;

/**
 * The process groups holding the socket. A socket that was never published, or
 * was removed with its server, has no holder; `lsof` would call that an error.
 */
export function socketHolders(socket: string) {
  return existsSync(socket)
    ? groupsHolding(socket)
    : new Map<number, Set<number>>();
}

function workingDirectory(pid: number) {
  const result = spawnSync(
    "/usr/sbin/lsof",
    ["-nP", "-a", "-d", "cwd", "-p", String(pid), "-Fn"],
    { encoding: "utf8", timeout: 1500 },
  );
  if (result.status === 1 && !result.stderr && !result.stdout) return undefined;
  if (result.status !== 0 || result.stderr)
    throw new Error(
      `Cannot inspect process ${pid}: ${result.error ?? result.stderr}`,
    );
  return result.stdout
    .split("\n")
    .find((row) => row.startsWith("n"))
    ?.slice(1);
}

const insideRoot = (root: string, directory: string | undefined) =>
  directory !== undefined &&
  (directory === root || directory.startsWith(`${root}/`));

/**
 * True when every member of the group holds the session's socket and works
 * inside the session's root. Anything else, a supervisor or system group, a
 * member that is not a holder, or one working elsewhere, is refused.
 */
export function verifySessionServer(
  pgid: number,
  supervisorGroup: number,
  members: readonly number[],
  holders: ReadonlySet<number>,
  directories: ReadonlyMap<number, string | undefined>,
  root: string,
) {
  if (!verifyGroup(pgid, supervisorGroup, members, holders)) return false;
  for (const pid of members)
    if (!insideRoot(root, directories.get(pid)))
      throw new Error(
        `Refused to signal group ${pgid}: process ${pid} is not inside the session root`,
      );
  return true;
}

function checkServer(root: string, socket: string, pgid: number) {
  const holders = socketHolders(socket).get(pgid) ?? new Set<number>();
  const { supervisorGroup, members } = groupMembers(pgid);
  const directories = new Map(
    members.map((pid) => [pid, workingDirectory(pid)]),
  );
  return verifySessionServer(
    pgid,
    supervisorGroup,
    members,
    holders,
    directories,
    root,
  );
}

export async function ownsSessionServer(
  root: string,
  socket: string,
  pgid: number,
) {
  const deadline = performance.now() + 200;
  while (true) {
    try {
      return checkServer(root, socket, pgid);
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

/** Stops the session's own server by process group, before its root is removed. */
export async function stopSessionServers(
  cleanup: ScratchCleanup,
  database: string,
  evidence?: GroupEvidence,
) {
  try {
    // The existing check that the root is still the directory this run allocated.
    cleanup.childDirectory("home");
    const { root } = cleanup;
    if (dirname(database) !== root)
      throw new Error("The session database is not inside its scratch root");
    const socket = serverSocket(database);
    const deadline = performance.now() + 5000;
    while (true) {
      const groups = [...socketHolders(socket).keys()];
      if (groups.length === 0) return;
      if (performance.now() >= deadline)
        throw new Error("The session server is still running");
      throwFailures(
        rejectionReasons(
          await Promise.allSettled(
            groups.map((pgid) =>
              stopGroup(pgid, evidence, (group) =>
                ownsSessionServer(root, socket, group),
              ),
            ),
          ),
        ),
      );
    }
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new ScratchCleanupRefused(
      `Preserved scratch root ${cleanup.root}: ${reason}`,
      { cause },
    );
  }
}
