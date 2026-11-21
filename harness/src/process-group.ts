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

export function countGroupMembers(stdout: string, pgid: number) {
  const rows = stdout.trim().split("\n");
  const states: string[] = [];
  let remaining = 0;
  let unreaped = 0;
  for (const row of rows) {
    const fields = row.match(/^\s*(\d+)\s+([A-Z?][A-Za-z0-9?+<-]*)\s*$/u);
    const group = fields?.[1];
    const state = fields?.[2];
    if (!group || !state)
      throw new Error(`Invalid process census for group ${pgid}`);
    if (Number(group) !== pgid) continue;
    states.push(state);
    if (state.startsWith("Z")) unreaped++;
    else remaining++;
  }
  return { remaining, unreaped, states };
}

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

function signalGroup(pgid: number, signal: NodeJS.Signals | 0) {
  try {
    process.kill(-pgid, signal);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      if (error.code === "ESRCH") return false;
      if (error.code === "EPERM") {
        let members: ReturnType<typeof census>;
        try {
          members = census(pgid);
        } catch (cause) {
          throw new AggregateError(
            [error, cause],
            `EPERM signaling group ${pgid} with ${signal} and fresh process census failed: ${cause}`,
            { cause: error },
          );
        }
        if (members.remaining === 0) return false;
        throw Object.assign(
          new Error(
            `EPERM signaling group ${pgid} with ${signal}; census states: ${members.states.join(", ")}`,
            { cause: error },
          ),
          { code: "EPERM", pgid, signal, members },
        );
      }
    }
    throw error;
  }
}

export async function stopGroup(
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
    signalGroup(pgid, "SIGTERM")
  ) {
    const deadline = performance.now() + 500;
    while (signalGroup(pgid, 0)) {
      if (performance.now() >= deadline) {
        const stillOwned = owns?.(pgid) ?? true;
        if (typeof stillOwned === "boolean" ? stillOwned : await stillOwned)
          signalGroup(pgid, "SIGKILL");
        break;
      }
      await delay(25);
    }
  }
  const deadline = performance.now() + 1500;
  let members = census(pgid);
  while (
    members.remaining + members.unreaped > 0 &&
    performance.now() < deadline
  ) {
    await delay(25);
    members = census(pgid);
  }
  evidence?.(pgid, members.remaining, members.unreaped);
  if (members.remaining !== 0)
    throw new Error(
      `Process group ${pgid} still has ${members.remaining} live members`,
    );
  return { remaining: members.remaining, unreaped: members.unreaped };
}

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
          await stopGroup(child.pgid, options.evidence, options.owns);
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
