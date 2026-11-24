import { spawn as nodeSpawn } from "node:child_process";
import { userInfo as osUserInfo } from "node:os";

export const verifierTimeoutMs = 15_000;
export const MAX_ACCOUNT_PASSWORD_BYTES = 4096;

export type VerifierChild = {
  readonly pid?: number | undefined;
  readonly stdin: {
    end(chunk: string): void;
    on(event: "error", listener: () => void): void;
  };
  once(event: "error", listener: () => void): void;
  once(
    event: "close",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): void;
  kill(signal: "SIGKILL"): void;
};

export type MacPasswordVerifier = (
  password: string,
  signal?: AbortSignal,
) => Promise<boolean>;

export interface MacPasswordVerifierDeps {
  readonly platform?: NodeJS.Platform;
  readonly userInfo?: () => { readonly username: string };
  readonly spawn?: (
    command: string,
    args: readonly string[],
    options: {
      readonly detached: true;
      readonly stdio: readonly ["pipe", "ignore", "ignore"];
    },
  ) => VerifierChild;
  readonly killProcess?: (pid: number, signal: NodeJS.Signals) => void;
  readonly timeoutMs?: number;
}

function defaultKillProcess(pid: number, signal: NodeJS.Signals) {
  process.kill(pid, signal);
}

function killProcessGroup(
  child: VerifierChild,
  killProcess: (pid: number, signal: NodeJS.Signals) => void,
) {
  if (typeof child.pid === "number" && child.pid > 0) {
    try {
      killProcess(-child.pid, "SIGKILL");
      return;
    } catch {}
  }
  try {
    child.kill("SIGKILL");
  } catch {}
}

export function makeVerifyMacPassword(
  deps: MacPasswordVerifierDeps = {},
): MacPasswordVerifier {
  const platform = deps.platform ?? process.platform;
  const getUserInfo = deps.userInfo ?? osUserInfo;
  const spawn =
    deps.spawn ??
    ((command, args, options) =>
      nodeSpawn(command, [...args], {
        detached: options.detached,
        stdio: [...options.stdio],
      }) as unknown as VerifierChild);
  const killProcess = deps.killProcess ?? defaultKillProcess;
  const timeoutMs = deps.timeoutMs ?? verifierTimeoutMs;

  return (password: string, signal?: AbortSignal): Promise<boolean> => {
    if (
      platform !== "darwin" ||
      password.length === 0 ||
      password.includes("\n") ||
      password.includes("\0") ||
      Buffer.byteLength(password, "utf8") > MAX_ACCOUNT_PASSWORD_BYTES ||
      signal?.aborted
    ) {
      return Promise.resolve(false);
    }

    let account: string;
    try {
      account = getUserInfo().username;
    } catch {
      return Promise.resolve(false);
    }
    if (!account || account.includes("\0") || account.includes("\n")) {
      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      let settled = false;
      let child: VerifierChild;
      try {
        // Detached session ensures dscl has no controlling tty and reads stdin only.
        child = spawn("/usr/bin/dscl", [".", "-authonly", account], {
          detached: true,
          stdio: ["pipe", "ignore", "ignore"],
        });
      } catch {
        resolve(false);
        return;
      }

      const timer = setTimeout(() => {
        killProcessGroup(child, killProcess);
        finish(false);
      }, timeoutMs);
      timer.unref?.();

      const onAbort = () => {
        killProcessGroup(child, killProcess);
        finish(false);
      };

      function finish(result: boolean) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(result);
      }

      signal?.addEventListener("abort", onAbort, { once: true });
      child.once("error", () => finish(false));
      child.once("close", (code, closeSignal) =>
        finish(code === 0 && closeSignal === null),
      );
      child.stdin.on("error", () => undefined);
      child.stdin.end(`${password}\n`);
    });
  };
}

export const verifyMacPassword: MacPasswordVerifier = makeVerifyMacPassword();
