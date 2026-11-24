import { spawn as nodeSpawn } from "node:child_process";
import { userInfo } from "node:os";

// Asks macOS whether `password` is the login password of the account running Todo, as candidate 15 does
// (apps/cli/src/macos-password.ts at d9a9ef9a). dscl runs in its own session, so it has no terminal and reads the
// password from the pipe: it never appears in arguments or the process list. This module is the only
// implementation: a build that must skip the check for a test swaps this whole file at bundle time
// (apps/cli/scripts/build-reset-probe.ts), and no release build can.
export type VerifierChild = {
  readonly stdin: {
    end(chunk: string): void;
    on(event: "error", listener: () => void): void;
  };
  on(event: "error", listener: () => void): void;
  on(event: "exit", listener: (code: number | null) => void): void;
  kill(signal: "SIGKILL"): void;
};

export type VerifierDependencies = {
  readonly platform: NodeJS.Platform;
  readonly spawn: (
    command: string,
    args: readonly string[],
    options: {
      readonly detached: true;
      readonly stdio: readonly ["pipe", "ignore", "ignore"];
    },
  ) => VerifierChild;
  readonly timeoutMs: number;
};

export const verifierTimeoutMs = 15_000;

export const makeVerifyMacPassword =
  ({ platform, spawn, timeoutMs }: VerifierDependencies) =>
  (password: string, account = userInfo().username): Promise<boolean> =>
    new Promise((resolve) => {
      if (platform !== "darwin" || !password || password.includes("\n"))
        return resolve(false);
      const child = spawn("/usr/bin/dscl", [".", "-authonly", account], {
        detached: true,
        stdio: ["pipe", "ignore", "ignore"],
      });
      const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
      child.on("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        resolve(code === 0);
      });
      child.stdin.on("error", () => undefined);
      child.stdin.end(`${password}\n`);
    });

export const verifyMacPassword = makeVerifyMacPassword({
  platform: process.platform,
  spawn: (command, args, options) =>
    nodeSpawn(command, [...args], {
      detached: options.detached,
      stdio: [...options.stdio],
    }) as unknown as VerifierChild,
  timeoutMs: verifierTimeoutMs,
});
