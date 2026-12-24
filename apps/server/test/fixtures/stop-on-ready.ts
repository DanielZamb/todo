import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export type Stopped = {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  /** Milliseconds from the SIGTERM to the exit; null when the server never became ready. */
  readonly stopMs: number | null;
  readonly stderr: string;
};

/**
 * Starts the server and sends SIGTERM on the first byte of its stdout, the moment a
 * client can know it is up and before this process has parsed the line. It reports how
 * the server ended. A server that ignores the SIGTERM is killed after 5 s so that a
 * failure is a result, not a hang.
 */
export function stopOnReady(binary: string, home: string) {
  const tmp = join(home, "tmp");
  mkdirSync(tmp, { mode: 0o700, recursive: true });
  const child = spawn(binary, [], {
    cwd: home,
    env: {
      HOME: home,
      USERPROFILE: home,
      PATH: process.env.PATH,
      TMPDIR: tmp,
      TODO_PORT: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    stderr += text;
  });
  let sentAt: number | undefined;
  child.stdout.once("data", () => {
    sentAt = performance.now();
    child.kill("SIGTERM");
  });
  return new Promise<Stopped>((resolve, reject) => {
    const hard = setTimeout(() => child.kill("SIGKILL"), 5000);
    child.once("error", (error) => {
      clearTimeout(hard);
      reject(error);
    });
    child.once("close", (code, signal) => {
      clearTimeout(hard);
      resolve({
        code,
        signal,
        stopMs:
          sentAt === undefined ? null : Math.round(performance.now() - sentAt),
        stderr,
      });
    });
  });
}
