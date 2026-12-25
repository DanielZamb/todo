import { execFileSync, spawn } from "node:child_process";
import {
  chmod,
  constants,
  copyFile,
  lstat,
  mkdir,
  realpath,
  rename,
  unlink,
} from "node:fs/promises";
import { connect } from "node:net";
import { userInfo } from "node:os";
import { dirname } from "node:path";
import {
  ensureBinInPath,
  type ManagedServerFiles,
  type ManagedServerPorts,
  type PortProbe,
  type RunCall,
  type RunResult,
} from "@todo/client-core";

// The CLI's real ports for the managed-server module (P2 36eba94c). Electron's main process has its own copy,
// `apps/electron/desktop/managed-server-ports.ts`, as `unix-exchange.ts` has; both run client-core's `conformanceCases` against a
// scratch folder, so they cannot drift. Nothing here runs `launchctl`: the server's own verbs do, and only the bundled program is run.
const abort = () => new Error("The server action was cancelled.");

export const nodeFiles: ManagedServerFiles = {
  async lstat(path) {
    try {
      const stat = await lstat(path);
      return { file: stat.isFile(), symlink: stat.isSymbolicLink() };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  },
  realpath: (path) => realpath(path),
  async mkdir(path, mode) {
    await mkdir(path, { recursive: true, mode });
  },
  async copy(from, to, mode) {
    // Exclusive: a file already at `to` is an error, never overwritten. The mode is set after, so the umask does not change it.
    await copyFile(from, to, constants.COPYFILE_EXCL);
    await chmod(to, mode);
  },
  rename: (from, to) => rename(from, to),
  remove: (path) => unlink(path),
};

/** The program is run with exactly `call.env`, never with this process's environment added. */
export function nodeRun(call: RunCall): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (call.signal.aborted) {
      reject(abort());
      return;
    }
    const child = spawn(call.executable, [...call.args], {
      // Its own folder, never the caller's, which may hold files that others wrote.
      cwd: dirname(call.executable),
      env: { ...call.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let finished = false;
    const finish = (settle: () => void) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      call.signal.removeEventListener("abort", onAbort);
      settle();
    };
    const stop = (error: Error) =>
      finish(() => {
        child.kill("SIGKILL");
        reject(error);
      });
    const onAbort = () => stop(abort());
    const timer = setTimeout(
      () =>
        stop(
          new Error(
            `The server did not finish: timed out after ${call.timeoutMs} ms.`,
          ),
        ),
      call.timeoutMs,
    );
    call.signal.addEventListener("abort", onAbort, { once: true });
    child.stdout.setEncoding("utf8").on("data", (text: string) => {
      stdout += text;
    });
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      stderr += text;
    });
    child.once("error", (error) => finish(() => reject(error)));
    child.once("close", (code) =>
      finish(() => resolve({ code: code ?? -1, stdout, stderr })),
    );
  });
}

/** Candidate 15's probe: a refused connection to 127.0.0.1 is free, a connection is occupied, anything else (250 ms) is unknown. */
export function nodeProbe(
  port: number,
  signal: AbortSignal,
): Promise<PortProbe> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abort());
      return;
    }
    const socket = connect({ port, host: "127.0.0.1" });
    const done = (value: PortProbe) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      socket.destroy();
      resolve(value);
    };
    const onAbort = () => {
      clearTimeout(timer);
      socket.destroy();
      reject(abort());
    };
    const timer = setTimeout(() => done("unknown"), 250);
    signal.addEventListener("abort", onAbort, { once: true });
    socket.once("connect", () => done("occupied"));
    socket.once("error", (error: NodeJS.ErrnoException) =>
      done(error.code === "ECONNREFUSED" ? "free" : "unknown"),
    );
  });
}

// The service is a LaunchAgent. ADR-0031 records that Windows has none yet.
const windowsRefusal =
  "The managed server needs macOS. On Windows the todo command starts the server when it needs one.";

const defined = (environment: NodeJS.ProcessEnv) =>
  Object.fromEntries(
    Object.entries(environment).flatMap(([key, value]) =>
      value === undefined ? [] : [[key, value]],
    ),
  );

/**
 * Resolves the account's real home directory independently of `$HOME` (under Bun,
 * `os.userInfo().homedir` follows `process.env.HOME`, unlike Node).
 */
export function resolveAccountHome(): string {
  if (process.platform === "darwin" && typeof process.getuid === "function") {
    try {
      const stdout = execFileSync(
        "/usr/bin/dscacheutil",
        ["-q", "user", "-a", "uid", String(process.getuid())],
        {
          encoding: "utf8",
          timeout: 2_000,
          stdio: ["ignore", "pipe", "ignore"],
        },
      );
      const match = /^dir:\s+(\/.+)$/mu.exec(stdout);
      if (match?.[1]) return match[1].trim();
    } catch {
      // Fall back to userInfo().homedir (fails closed on Bun when HOME is overridden).
    }
  }
  return userInfo().homedir;
}

/** The ports for a service whose HOME is `home`, running the bundled `bundled` program. Ensures `/bin` is on PATH so `launchctl` resolves. */
export function nodeManagedServerPorts({
  home,
  bundled,
  environment = process.env,
  servicePath,
}: {
  readonly home: string;
  readonly bundled: string;
  readonly environment?: NodeJS.ProcessEnv;
  readonly servicePath?: string;
}): ManagedServerPorts {
  return {
    ...(process.platform === "win32" && { unsupported: windowsRefusal }),
    home,
    realHome: resolveAccountHome,
    bundled,
    environment: () => defined(environment),
    servicePath: servicePath ?? ensureBinInPath(environment.PATH),
    files: nodeFiles,
    run: nodeRun,
    probe: nodeProbe,
    unique: () => crypto.randomUUID(),
  };
}
