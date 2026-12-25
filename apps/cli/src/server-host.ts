import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
  ClientFailure,
  createLocalClient,
  type RequestOptions,
  type SpanObserver,
  type StartServer,
  serverRequired,
} from "@todo/client-core";
import { unixExchange } from "./unix-exchange.ts";

/**
 * Resolves the canonical directory holding `execPath` so symlinked CLI executables
 * locate their sibling `todo-server`, falling back safely when unresolvable.
 */
export function resolveExecutableDir(execPath: string): string {
  try {
    return dirname(realpathSync(execPath));
  } catch {
    return dirname(execPath);
  }
}

/** Resolves the sibling `todo-server` binary path beside the canonical executable. */
export function resolveSiblingServer(execPath: string): string {
  const binary =
    process.platform === "win32" ? "todo-server.exe" : "todo-server";
  return join(resolveExecutableDir(execPath), binary);
}

export function resolveDatabase(
  db: string | undefined,
  configured: string | undefined,
  env: NodeJS.ProcessEnv,
  home: string,
) {
  if (db) return resolve(db);
  if (env.TODO_DB !== undefined) {
    if (!isAbsolute(env.TODO_DB))
      throw new ClientFailure(
        { code: "invalid_args", exitCode: 2 },
        "TODO_DB must be absolute",
      );
    return resolve(env.TODO_DB);
  }
  return configured ? resolve(configured) : join(home, ".todo", "todo.db");
}

export function siblingServer(
  database: string,
  executable: string,
  env: NodeJS.ProcessEnv,
  started: (release: () => void) => void,
): StartServer {
  return async (signal) => {
    signal.throwIfAborted();
    const server = resolveSiblingServer(executable);
    const child = spawn(server, [], {
      // Its own folder: the caller's may hold files that others wrote, or be deleted while the server runs.
      cwd: dirname(server),
      detached: true,
      windowsHide: true,
      env: {
        HOME: env.HOME,
        PATH: env.PATH,
        TMPDIR: env.TMPDIR,
        ...(process.platform === "win32"
          ? {
              APPDATA: env.APPDATA,
              COMSPEC: env.COMSPEC,
              LOCALAPPDATA: env.LOCALAPPDATA,
              SystemRoot: env.SystemRoot,
              TEMP: env.TEMP,
              TMP: env.TMP,
              USERPROFILE: env.USERPROFILE,
            }
          : {}),
        TODO_ALLOWED_HOSTS: env.TODO_ALLOWED_HOSTS,
        TODO_DB: database,
        TODO_PORT: env.TODO_PORT,
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    started(() => child.stderr.destroy());
    child.unref();
    let diagnostic = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (text: string) => {
      diagnostic = (diagnostic + text).slice(0, 4096);
    });
    const exited = new Promise<ClientFailure>((done) => {
      child.once("error", () =>
        done(serverRequired("Could not start the Todo server.")),
      );
      child.once("close", () =>
        done(
          serverRequired(
            diagnostic.trim().replace(/^todo-server: /u, "") ||
              "The Todo server exited during startup.",
          ),
        ),
      );
    });
    signal.addEventListener("abort", () => child.kill(), { once: true });
    return { exited };
  };
}

export function serverSpawnEnv(
  env: NodeJS.ProcessEnv,
  home?: string,
): NodeJS.ProcessEnv {
  // Windows reads the home folder from USERPROFILE, never HOME.
  return home === undefined ? env : { ...env, HOME: home, USERPROFILE: home };
}

export function localServer({
  database,
  home,
  options,
  observe,
  startSpan,
}: {
  database: string;
  home?: string;
  options: RequestOptions;
  observe: SpanObserver | undefined;
  startSpan: () => (outcome: "completed" | "failed") => void;
}) {
  const local = createLocalClient({
    databasePath: database,
    platform: process.platform === "darwin" ? "macos" : "other",
    exchange: unixExchange,
    ...(observe && { observe }),
  });
  return {
    ...local,
    database,
    async connect() {
      let finish: ReturnType<typeof startSpan> | undefined;
      let release: (() => void) | undefined;
      let ready = false;
      const launch = siblingServer(
        database,
        process.execPath,
        serverSpawnEnv(process.env, home),
        (close) => {
          release = close;
        },
      );
      try {
        const connected = await local.connect({
          ...options,
          start(signal) {
            finish = startSpan();
            return launch(signal);
          },
        });
        ready = true;
        return connected;
      } finally {
        release?.();
        finish?.(ready ? "completed" : "failed");
      }
    },
  };
}
