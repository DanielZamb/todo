import { spawn, spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";

export type Ended = {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly timedOut: boolean;
};

/** Every process group this driver started. The final census checks each. */
const started = new Set<number>();

const killGroup = (pgid: number) => {
  try {
    process.kill(-pgid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
};

/**
 * Environment for a child: the gate's own, minus every TODO_* variable so no
 * credential or database path leaks in, plus `extra`.
 */
export function childEnvironment(extra: Record<string, string>) {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !name.startsWith("TODO_")) env[name] = value;
  }
  return { ...env, ...extra };
}

export type Options = {
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly log: string;
  readonly timeoutMs: number;
};

/**
 * Runs a command in its own process group with a time limit. Output goes to the
 * log file. When the leader exits, any group member left behind is killed.
 */
export function runGroup(
  command: string,
  args: ReadonlyArray<string>,
  options: Options,
) {
  mkdirSync(dirname(options.log), { recursive: true });
  const fd = openSync(options.log, "a");
  const child = spawn(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    detached: true,
    stdio: ["ignore", fd, fd],
  });
  closeSync(fd);
  const pgid = child.pid;
  if (pgid !== undefined) started.add(pgid);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    if (pgid !== undefined) killGroup(pgid);
  }, options.timeoutMs);
  return new Promise<Ended>((resolve, reject) => {
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      if (pgid !== undefined) killGroup(pgid);
      resolve({ code, signal, timedOut });
    });
  });
}

/** A long-running child (a companion fixture) whose stdout the caller reads. */
export function startGroup(
  command: string,
  args: ReadonlyArray<string>,
  options: Omit<Options, "log" | "timeoutMs">,
) {
  const child = spawn(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const pgid = child.pid;
  if (pgid !== undefined) started.add(pgid);
  return {
    child,
    stop: async () => {
      if (pgid === undefined) return;
      if (child.exitCode === null && child.signalCode === null) {
        try {
          process.kill(-pgid, "SIGTERM");
        } catch {}
        await new Promise<void>((resolve) => {
          const killer = setTimeout(() => {
            killGroup(pgid);
            resolve();
          }, 5000);
          child.once("close", () => {
            clearTimeout(killer);
            resolve();
          });
        });
      }
      killGroup(pgid);
    },
  };
}

export type Census = {
  readonly groups: ReadonlyArray<string>;
  readonly listeners: ReadonlyArray<string>;
};

/**
 * After the run: any process group this driver started that still has a member,
 * and any TCP listener owned by such a member.
 */
export function census(): Census {
  const ps = spawnSync("/bin/ps", ["-axo", "pid=,pgid=,command="], {
    encoding: "utf8",
  });
  const groups: string[] = [];
  const pids: string[] = [];
  if (ps.status !== 0) groups.push(`ps failed with ${ps.status}`);
  for (const line of ps.stdout.split("\n")) {
    const [pid, pgid] = line.trim().split(/\s+/);
    if (pid && pgid && started.has(Number(pgid))) {
      groups.push(line.trim());
      pids.push(pid);
    }
  }
  const lsof = spawnSync(
    "/usr/sbin/lsof",
    ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"],
    { encoding: "utf8" },
  );
  const listeners: string[] = [];
  let owner = "";
  for (const line of lsof.stdout.split("\n")) {
    if (line.startsWith("p")) owner = line.slice(1);
    else if (line.startsWith("n") && pids.includes(owner))
      listeners.push(`pid ${owner} ${line.slice(1)}`);
  }
  return { groups, listeners };
}

/** True once this driver has started any process group. */
export const startedAny = () => started.size > 0;
