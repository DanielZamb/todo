import { spawn } from "node:child_process";
import { homedir } from "node:os";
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
    const child = spawn(join(dirname(executable), "todo-server"), [], {
      detached: true,
      env: {
        HOME: env.HOME,
        PATH: env.PATH,
        TMPDIR: env.TMPDIR,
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

export function localServer({
  db,
  configured,
  options,
  observe,
  startSpan,
}: {
  db: string | undefined;
  configured: string | undefined;
  options: RequestOptions;
  observe: SpanObserver | undefined;
  startSpan: () => (outcome: "completed" | "failed") => void;
}) {
  const database = resolveDatabase(db, configured, process.env, homedir());
  const local = createLocalClient({
    databasePath: database,
    platform: process.platform === "darwin" ? "macos" : "other",
    exchange: unixExchange,
    ...(observe && { observe }),
  });
  return {
    ...local,
    async connect() {
      let finish: ReturnType<typeof startSpan> | undefined;
      let release: (() => void) | undefined;
      let ready = false;
      const launch = siblingServer(
        database,
        process.execPath,
        process.env,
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
