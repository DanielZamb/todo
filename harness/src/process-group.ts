import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

export type GroupEvidence = (pgid: number, remaining: number) => void;
type Environment = Record<string, string>;
type ProcessOptions = { cwd: string; env: Environment; stdin?: string };

export function startGroup(
  [file, ...args]: readonly [string, ...string[]],
  { cwd, env, stdin }: ProcessOptions,
) {
  const child = spawn(file, args, {
    cwd,
    env,
    detached: true,
    stdio: [stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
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
      return stdout;
    },
    get stderr() {
      return stderr;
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
) {
  if (pgid === undefined) return;
  if (signalGroup(pgid, "SIGTERM")) {
    const deadline = performance.now() + 500;
    while (signalGroup(pgid, 0) && performance.now() < deadline)
      await delay(25);
    signalGroup(pgid, "SIGKILL");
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

export async function runGroup(
  argv: readonly [string, ...string[]],
  options: ProcessOptions & {
    timeoutMs: number;
    signal?: AbortSignal;
    evidence?: GroupEvidence;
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
    return { ...status, stdout: child.stdout, stderr: child.stderr };
  } finally {
    await stopGroup(child.pgid, options.evidence);
  }
}
