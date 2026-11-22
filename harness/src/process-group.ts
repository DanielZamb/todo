import childProcess from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { failAfterCleanup, withCleanup } from "./cleanup-error.mjs";
import { protectScratch } from "./scratch.ts";

export type GroupEvidence = (
  pgid: number,
  remaining: number,
  unreaped: number,
) => void;
type Environment = Record<string, string>;
type GroupOwnership = (pgid: number) => boolean | Promise<boolean>;
type ProcessOptions = {
  cwd: string;
  env: Environment;
  stdin?: string;
  launchFd?: number;
  streamStdout?: boolean;
  streamStdin?: boolean;
};

export function startGroup(
  [file, ...args]: readonly [string, ...string[]],
  { cwd, env, stdin, launchFd, streamStdout, streamStdin }: ProcessOptions,
) {
  const child = childProcess.spawn(file, args, {
    cwd,
    env,
    detached: true,
    stdio: [
      stdin === undefined && !streamStdin ? "ignore" : "pipe",
      "pipe",
      "pipe",
      ...(launchFd === undefined ? [] : [launchFd]),
    ],
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  if (!streamStdout)
    child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
  child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
  child.stdin?.on("error", () => undefined);
  if (!streamStdin) child.stdin?.end(stdin);
  const exited = new Promise<{
    exitCode: number | null;
    signal: string | null;
  }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (exitCode, signal) => resolve({ exitCode, signal }));
  });
  // A startup failure can arrive before the next listener check.
  void exited.catch(() => undefined);
  return {
    pgid: child.pid,
    stdinStream: child.stdin,
    stdoutStream: child.stdout,
    get running() {
      return child.exitCode === null && child.signalCode === null;
    },
    get status() {
      return child.exitCode ?? child.signalCode;
    },
    get stdout() {
      return Buffer.concat(stdout).toString("utf8");
    },
    get stderr() {
      return Buffer.concat(stderr).toString("utf8");
    },
    readBytes() {
      return {
        stdoutBytes: Buffer.concat(stdout),
        stderrBytes: Buffer.concat(stderr),
      };
    },
    exited,
  };
}

/**
 * What `ps` says of a group's members. `remaining` is every member that is not a zombie, so it
 * keeps the meaning every caller relies on. `exiting` counts, among them, the members Darwin is
 * tearing down: its state carries the flag `E`, and `ps` prints the part it cannot read as `?`
 * (`?E`, `?Es`). Such a member cannot be signalled (EPERM) and is gone a moment later.
 */
export function countGroupMembers(stdout: string, pgid: number) {
  const rows = stdout.trim().split("\n");
  const states: string[] = [];
  let remaining = 0;
  let unreaped = 0;
  let exiting = 0;
  for (const row of rows) {
    const fields = row.match(/^\s*(\d+)\s+([A-Z?][A-Za-z0-9?+<-]*)\s*$/u);
    const group = fields?.[1];
    const state = fields?.[2];
    if (!group || !state)
      throw new Error(`Invalid process census for group ${pgid}`);
    if (Number(group) !== pgid) continue;
    states.push(state);
    if (state.startsWith("Z")) unreaped++;
    else {
      remaining++;
      if (state.includes("E")) exiting++;
    }
  }
  return { remaining, unreaped, exiting, states };
}

export type GroupMembers = ReturnType<typeof countGroupMembers>;

const censusCommand = ["/bin/ps", "-ax", "-o", "pgid=,state="] as const;

function census(pgid: number) {
  const [file, ...args] = censusCommand;
  const ps = childProcess.spawnSync(file, args, {
    encoding: "utf8",
    timeout: 1000,
  });
  const stderr = ps.stderr?.toString().trim();
  if (ps.error || ps.status !== 0 || stderr) {
    const outcome = ps.error
      ? "failed to complete"
      : ps.signal
        ? `received ${ps.signal}`
        : `exited ${ps.status}`;
    throw new Error(
      `Cannot verify process group ${pgid}: ${censusCommand.join(" ")} ${outcome}${stderr ? `: ${stderr}` : ""}`,
      { cause: ps.error },
    );
  }
  return countGroupMembers(ps.stdout, pgid);
}

/**
 * How long an EPERM on a group of exiting members waits for the group to leave the process table,
 * and how often it looks. The members of a group Darwin is tearing down are gone within a few
 * milliseconds; a group still present after the bound is not draining, and that is a failure.
 */
export const drainBoundMs = 1_000;
export const drainStepMs = 25;

/** The four things a group stop touches, so a test can stand in for the operating system. */
export type GroupControl = {
  kill(pid: number, signal: NodeJS.Signals | 0): unknown;
  census(pgid: number): GroupMembers;
  sleep(ms: number): Promise<unknown>;
  now(): number;
};

const systemControl: GroupControl = {
  // Read at each call, so a spy on process.kill sees it.
  kill: (pid, signal) => process.kill(pid, signal),
  census: (pgid) => census(pgid),
  sleep: (ms) => delay(ms),
  now: () => performance.now(),
};

function refusal(
  pgid: number,
  signal: NodeJS.Signals | 0,
  members: GroupMembers,
  cause: Error,
  reason: string,
) {
  return Object.assign(
    new Error(
      `EPERM signaling group ${pgid} with ${signal}; census states: ${members.states.join(", ")}; ${members.remaining} remaining (${members.exiting} exiting), ${members.unreaped} unreaped${reason}`,
      { cause },
    ),
    { code: "EPERM", pgid, signal, members },
  );
}

/**
 * A group that cannot be signalled. Members that are all zombies or exiting are on their way out:
 * the census is read again until the group has none left, within `drainBoundMs`. Any other EPERM
 * (a member that is alive, a census that fails, a group that does not drain) refuses, with the
 * native error as its cause.
 */
async function denied(
  control: GroupControl,
  pgid: number,
  signal: NodeJS.Signals | 0,
  error: Error,
) {
  const look = () => {
    try {
      return control.census(pgid);
    } catch (cause) {
      throw new AggregateError(
        [error, cause],
        `EPERM signaling group ${pgid} with ${signal} and fresh process census failed: ${cause}`,
        { cause: error },
      );
    }
  };
  const deadline = control.now() + drainBoundMs;
  let members = look();
  for (;;) {
    if (members.remaining === 0) return false;
    if (members.exiting < members.remaining)
      throw refusal(pgid, signal, members, error, "");
    if (control.now() >= deadline)
      throw refusal(
        pgid,
        signal,
        members,
        error,
        `; the exiting members did not leave within ${drainBoundMs} ms`,
      );
    await control.sleep(drainStepMs);
    members = look();
  }
}

async function signalGroup(
  control: GroupControl,
  pgid: number,
  signal: NodeJS.Signals | 0,
) {
  try {
    control.kill(-pgid, signal);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      if (error.code === "ESRCH") return false;
      if (error.code === "EPERM") return denied(control, pgid, signal, error);
    }
    throw error;
  }
}

/** A group stop over the given control; `stopGroup` is this over the operating system. */
export function groupControl(overrides: Partial<GroupControl> = {}) {
  const control: GroupControl = { ...systemControl, ...overrides };
  async function stop(
    pgid: number | undefined,
    evidence?: GroupEvidence,
    owns?: GroupOwnership,
  ) {
    if (pgid === undefined) return;
    if (!Number.isSafeInteger(pgid) || pgid < 2)
      throw new Error(`Invalid owned process group ${pgid}`);
    const owned = owns?.(pgid) ?? true;
    if (
      (typeof owned === "boolean" ? owned : await owned) &&
      (await signalGroup(control, pgid, "SIGTERM"))
    ) {
      const deadline = control.now() + 500;
      while (await signalGroup(control, pgid, 0)) {
        if (control.now() >= deadline) {
          const stillOwned = owns?.(pgid) ?? true;
          if (typeof stillOwned === "boolean" ? stillOwned : await stillOwned)
            await signalGroup(control, pgid, "SIGKILL");
          break;
        }
        await control.sleep(25);
      }
    }
    const deadline = control.now() + 1500;
    let members = control.census(pgid);
    while (
      members.remaining + members.unreaped > 0 &&
      control.now() < deadline
    ) {
      await control.sleep(25);
      members = control.census(pgid);
    }
    evidence?.(pgid, members.remaining, members.unreaped);
    if (members.remaining !== 0)
      throw Object.assign(
        new Error(
          `Process group ${pgid} still has ${members.remaining} live members and ${members.unreaped} unreaped`,
        ),
        { pgid, members },
      );
    return { remaining: members.remaining, unreaped: members.unreaped };
  }
  return { stopGroup: stop };
}

export const { stopGroup } = groupControl();

export async function untilAborted<A>(
  signal: AbortSignal,
  use: () => Promise<A>,
): Promise<A> {
  signal.throwIfAborted();
  const abort = Promise.withResolvers<never>();
  const onAbort = () => abort.reject(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([use(), abort.promise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export async function runGroupBytes(
  argv: readonly [string, ...string[]],
  options: ProcessOptions & {
    timeoutMs: number;
    signal?: AbortSignal;
    evidence?: GroupEvidence;
    owns?: GroupOwnership;
    onStopFailure?: (pgid: number) => void;
    /** The group stop; the operating system's unless a test stands in for it. */
    stop?: typeof stopGroup;
  },
) {
  const signal = AbortSignal.any([
    AbortSignal.timeout(options.timeoutMs),
    ...(options.signal ? [options.signal] : []),
  ]);
  signal.throwIfAborted();
  const child = startGroup(argv, options);
  return withCleanup(
    async () => {
      const status = await untilAborted(signal, () => child.exited);
      return { ...status, ...child.readBytes() };
    },
    () =>
      protectScratch(options.cwd, async () => {
        try {
          await (options.stop ?? stopGroup)(
            child.pgid,
            options.evidence,
            options.owns,
          );
        } catch (error) {
          const pgid = child.pgid;
          if (pgid === undefined) throw error;
          return failAfterCleanup(error, () => options.onStopFailure?.(pgid));
        }
      }),
  );
}

export function groupText({
  stdoutBytes,
  stderrBytes,
  ...status
}: Awaited<ReturnType<typeof runGroupBytes>>) {
  return {
    ...status,
    stdout: stdoutBytes.toString("utf8"),
    stderr: stderrBytes.toString("utf8"),
  };
}

export function runGroup(...args: Parameters<typeof runGroupBytes>) {
  return runGroupBytes(...args).then(groupText);
}
