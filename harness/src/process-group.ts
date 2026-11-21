import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

export type GroupEvidence = (pgid: number, remaining: number) => void;
type Environment = Record<string, string>;
type GroupOwnership = (pgid: number) => boolean | Promise<boolean>;
type ProcessOptions = {
  cwd: string;
  env: Environment;
  stdin?: string;
  launchFd?: number;
};

export function startGroup(
  [file, ...args]: readonly [string, ...string[]],
  { cwd, env, stdin, launchFd }: ProcessOptions,
) {
  const child = spawn(file, args, {
    cwd,
    env,
    detached: true,
    stdio: [
      stdin === undefined ? "ignore" : "pipe",
      "pipe",
      "pipe",
      ...(launchFd === undefined ? [] : [launchFd]),
    ],
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
  child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
  child.stdin?.on("error", () => undefined);
  child.stdin?.end(stdin);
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

function signalGroup(pgid: number, signal: NodeJS.Signals | 0) {
  try {
    process.kill(-pgid, signal);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH")
      return false;
    throw error;
  }
}

export async function stopGroup(
  pgid: number | undefined,
  evidence?: GroupEvidence,
  owns?: GroupOwnership,
) {
  if (pgid === undefined) return;
  if ((await (owns?.(pgid) ?? true)) && signalGroup(pgid, "SIGTERM")) {
    const deadline = performance.now() + 500;
    while (signalGroup(pgid, 0) && performance.now() < deadline)
      await delay(25);
    if (await (owns?.(pgid) ?? true)) signalGroup(pgid, "SIGKILL");
  }
  const deadline = performance.now() + 1500;
  let remaining: number;
  do {
    const ps = spawnSync("/bin/ps", ["-ax", "-o", "pgid="], {
      encoding: "utf8",
      timeout: 1000,
    });
    if (ps.status !== 0)
      throw new Error(
        `Cannot verify process group ${pgid}: ${ps.error ?? ps.stderr}`,
      );
    remaining = ps.stdout
      .split("\n")
      .filter((row) => row.trim() === String(pgid)).length;
    if (remaining === 0) break;
    await delay(25);
  } while (performance.now() < deadline);
  evidence?.(pgid, remaining);
  if (remaining !== 0)
    throw new Error(`Process group ${pgid} still has ${remaining} members`);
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
  try {
    const status = await untilAborted(signal, () => child.exited);
    return { ...status, ...child.readBytes() };
  } finally {
    await stopGroup(child.pgid, options.evidence, options.owns).catch(
      (error) => {
        if (child.pgid !== undefined) options.onStopFailure?.(child.pgid);
        throw error;
      },
    );
  }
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
