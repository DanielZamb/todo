import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { provisioningSocketPath } from "@todo/contract/provisioning";
import { provision } from "./discover-http.ts";

type Ended = {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
};

/**
 * A server started the way `apps/cli/src/server-host.ts` starts it on demand:
 * detached, no stdin and no stdout, stderr a pipe that the parent destroys once
 * the server is up. Keep the spawn options in step with that file; the CLI's own
 * variables are the ones it passes (HOME, PATH, TMPDIR, TODO_DB, TODO_PORT).
 *
 * Because stdout is ignored, readiness is the provisioning socket answering
 * with the endpoint, as it is for client-core.
 */
export function launchDetachedServer(
  binary: string,
  home: string,
  database: string,
) {
  const cwd = join(home, "elsewhere");
  const tmp = join(home, "tmp");
  mkdirSync(cwd, { mode: 0o700, recursive: true });
  mkdirSync(tmp, { mode: 0o700, recursive: true });
  const child = spawn(binary, [], {
    cwd,
    detached: true,
    env: {
      HOME: home,
      USERPROFILE: home,
      PATH: process.env.PATH,
      TMPDIR: tmp,
      TODO_DB: database,
      TODO_PORT: "0",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  child.unref();
  let diagnostic = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (text: string) => {
    diagnostic = (diagnostic + text).slice(0, 4096);
  });
  let exited = false;
  const ended = new Promise<Ended>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => {
      exited = true;
      resolve({ code, signal });
    });
  });
  void ended.catch(() => undefined);

  const endpoint = (async () => {
    const socket = provisioningSocketPath(database);
    const deadline = Date.now() + 7000;
    for (;;) {
      if (exited)
        throw new Error(
          `Packaged server exited before it was ready: ${diagnostic.trim()}`,
        );
      try {
        const reply = await provision(socket, { kind: "endpoint" });
        if (reply.kind === "endpoint") return reply;
      } catch {
        // The socket is not there yet.
      }
      if (Date.now() > deadline)
        throw new Error("Packaged server did not publish its endpoint");
      await delay(50);
    }
  })();
  void endpoint.catch(() => undefined);

  return {
    child,
    endpoint,
    /** What the CLI does once the server is up: its read end of stderr goes. */
    closeStderr() {
      child.stderr.destroy();
    },
    async stop() {
      if (!exited) child.kill("SIGTERM");
      const hard = setTimeout(() => child.kill("SIGKILL"), 5000);
      try {
        return await ended;
      } finally {
        clearTimeout(hard);
      }
    },
  };
}
