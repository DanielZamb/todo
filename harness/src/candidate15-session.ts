import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { validateCliArgs } from "./candidate15-cli.ts";
import { readCandidate15Health } from "./candidate15-identity.ts";
import {
  type RequestOptions,
  requestCandidate15,
} from "./candidate15-request.ts";
import { withCleanup } from "./cleanup-error.mjs";
import { sandboxExec } from "./isolation.ts";
import { loopbackPort } from "./listener.ts";
import { PendingOperations } from "./pending-operations.ts";
import {
  type GroupEvidence,
  groupText,
  type runGroup,
  runGroupBytes,
  startGroup,
  stopGroup,
  untilAborted,
} from "./process-group.ts";
import { isCleanupFailure, protectScratch, withScratch } from "./scratch.ts";
import { restartableServer, type ServerRestart } from "./server-restart.ts";
import {
  type SseOpen,
  type SseOptions,
  startSseConnection,
} from "./sse/connection.ts";

export type Candidate15Binaries = { cli: string; server: string };
export type Candidate15StorePrep = (context: {
  readonly root: string;
  readonly home: string;
  readonly database: string;
  readonly env: Record<string, string>;
  readonly signal: AbortSignal;
}) => Promise<void> | void;
type StartOptions = {
  binaries: Candidate15Binaries;
  profile: string;
  build: string;
  evidence?: GroupEvidence;
  listening?: (pgid: number, port: number) => void;
  prepareStore?: Candidate15StorePrep;
  signal: AbortSignal;
};
type CliOptions = { stdin?: string; signal?: AbortSignal };

export type Candidate15Session = ServerRestart & {
  readonly home: string;
  readonly database: string;
  readonly port: number;
  readonly health: Awaited<ReturnType<typeof readCandidate15Health>>;
  cli(
    args: readonly string[],
    options?: CliOptions,
  ): ReturnType<typeof runGroup>;
  cliBytes(
    args: readonly string[],
    options?: CliOptions,
  ): ReturnType<typeof runGroupBytes>;
  request(path: string, options?: RequestOptions): Promise<Response>;
  openSse(path: string, options?: SseOptions): Promise<SseOpen>;
};

async function waitForListener(
  server: ReturnType<typeof startGroup>,
  signal: AbortSignal,
) {
  if (server.pgid === undefined) {
    await server.exited;
    throw new Error("Candidate 15 server did not start");
  }
  const startup = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
  while (server.running) {
    startup.throwIfAborted();
    const port = loopbackPort(server.pgid);
    if (port !== undefined) return { pgid: server.pgid, port };
    await delay(40, undefined, { signal: startup });
  }
  throw new Error(
    `Candidate 15 server exited before listening (${server.status}): ${server.stderr}`,
  );
}

export function withCandidate15Session<A>(
  {
    binaries,
    profile,
    build,
    evidence,
    listening,
    prepareStore,
    signal,
  }: StartOptions,
  use: (session: Candidate15Session) => Promise<A>,
): Promise<A> {
  return withScratch("c15-session", async (root, env) => {
    signal.throwIfAborted();
    const database = join(root, "todo.db");
    const lifetime = new AbortController();
    const active = AbortSignal.any([signal, lifetime.signal]);
    if (prepareStore) {
      await prepareStore({
        root,
        home: env.HOME,
        database,
        env,
        signal: active,
      });
      active.throwIfAborted();
    }
    const pending = new PendingOperations();
    const sseCleanup = new PendingOperations();
    function track<B>(operation: Promise<B>) {
      return pending.track(operation, isCleanupFailure);
    }
    const launch = () =>
      startGroup([sandboxExec, "-f", profile, binaries.server], {
        cwd: root,
        env: { ...env, TODO_DB: database, TODO_PORT: "0" },
      });
    let child = launch();
    const connect = async (server: ReturnType<typeof startGroup>) => {
      const { pgid, port } = await waitForListener(server, active);

      listening?.(pgid, port);
      function assertOwned() {
        active.throwIfAborted();
        if (!server.running || loopbackPort(pgid) !== port)
          throw new Error("Candidate 15 server lost its owned listener");
      }
      const request = (path: string, options?: RequestOptions) => {
        assertOwned();
        return track(
          requestCandidate15({
            root,
            env,
            profile,
            port,
            path,
            options,
            signal: active,
            evidence,
          }),
        );
      };
      const health = await readCandidate15Health(
        await request("/health"),
        build,
      );
      active.throwIfAborted();
      const streams = new AbortController();
      const openSse: Candidate15Session["openSse"] = (path, options) => {
        assertOwned();
        return startSseConnection({
          root,
          env,
          profile,
          port,
          path,
          options,
          signal: AbortSignal.any([active, streams.signal]),
          evidence,
          trackCleanup(closed) {
            sseCleanup.track(closed, () => true);
          },
        });
      };
      return {
        serverPid: pgid,
        port,
        health,
        request,
        openSse,
        assertOwned,
        closeStreams: () => streams.abort(),
      };
    };
    const stop = async () => {
      const owned = child;
      await protectScratch(root, () =>
        stopGroup(owned.pgid, evidence, () => owned.running),
      );
    };
    let finishRestart: (() => Promise<void>) | undefined;
    return withCleanup(
      async () => {
        const server = restartableServer(await connect(child), {
          signal: active,
          pending,
          streams: sseCleanup,
          stop,
          start() {
            child = launch();
            return connect(child);
          },
        });
        finishRestart = server.finish;
        function cliBytes(args: readonly string[], options?: CliOptions) {
          validateCliArgs(args);
          const endpoint = server.current();
          endpoint.assertOwned();
          return track(
            runGroupBytes([sandboxExec, "-f", profile, binaries.cli, ...args], {
              cwd: root,
              env: {
                ...env,
                TODO_DB: database,
                TODO_SERVER_URL: `http://127.0.0.1:${endpoint.port}`,
              },
              timeoutMs: 15_000,
              signal: options?.signal
                ? AbortSignal.any([active, options.signal])
                : active,
              ...(options?.stdin !== undefined && { stdin: options.stdin }),
              ...(evidence && { evidence }),
            }),
          );
        }
        const session: Candidate15Session = {
          home: env.HOME,
          database,
          get port() {
            return server.current().port;
          },
          get health() {
            return server.current().health;
          },
          restartServer: server.restartServer,
          cli(args, options) {
            return cliBytes(args, options).then(groupText);
          },
          cliBytes,
          request: (path, options) => server.current().request(path, options),
          openSse: (path, options) => server.current().openSse(path, options),
        };
        return await untilAborted(active, () => use(session));
      },
      () => lifetime.abort(),
      () => finishRestart?.(),
      () => pending.finish(),
      () => sseCleanup.finish(),
      stop,
    );
  });
}
