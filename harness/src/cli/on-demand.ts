import { isAbsolute, join } from "node:path";
import { validateCliArgs } from "../candidate15-cli.ts";
import { withCleanup } from "../cleanup-error.mjs";
import { proveIsolation, sandboxExec } from "../isolation.ts";
import { PendingOperations } from "../pending-operations.ts";
import {
  type GroupEvidence,
  runGroupBytes,
  untilAborted,
} from "../process-group.ts";
import { isCleanupFailure, withScratch } from "../scratch.ts";
import type { CliSession } from "./driver.ts";
import {
  launchIdentity,
  ownsGroup,
  stopDetachedGroups,
} from "./owned-groups.ts";
import { stopSessionServers } from "./session-servers.ts";

type Options = {
  command: readonly [string, ...string[]];
  commandTimeoutMs?: number;
  onIsolation?: (result: string) => void;
  onGroupExit?: GroupEvidence;
};

export type OnDemandCliSession = CliSession & {
  readonly home: string;
  readonly database: string;
};

export function withOnDemandCliRunner<A>(
  { command, commandTimeoutMs = 15_000, onIsolation, onGroupExit }: Options,
  use: (
    withSession: <B>(
      use: (session: OnDemandCliSession) => Promise<B>,
      signal: AbortSignal,
    ) => Promise<B>,
  ) => Promise<A>,
): Promise<A> {
  if (!isAbsolute(command[0]))
    throw new Error("On-demand CLI executable must be an absolute path");
  return withScratch("on-demand-runner", async (root, env) => {
    const profile = await proveIsolation(root, env, onIsolation, onGroupExit);
    const lifetime = new AbortController();
    const sessions = new PendingOperations();
    return withCleanup(
      () =>
        use((useSession, signal) => {
          const active = AbortSignal.any([signal, lifetime.signal]);
          active.throwIfAborted();
          const session = withScratch(
            "on-demand-session",
            async (cwd, sessionEnv, cleanup) => {
              const database = join(cwd, "todo.db");
              const end = new AbortController();
              const live = AbortSignal.any([active, end.signal]);
              const pending = new PendingOperations();
              const launches: ReturnType<typeof launchIdentity>[] = [];
              return withCleanup(
                () =>
                  untilAborted(live, () =>
                    useSession({
                      home: sessionEnv.HOME,
                      database,
                      cliBytes(argv, { stdin, signal: stepSignal }) {
                        validateCliArgs(argv);
                        const signal = AbortSignal.any([live, stepSignal]);
                        signal.throwIfAborted();
                        const launch = launchIdentity(cleanup, launches.length);
                        launches.push(launch);
                        const operation = pending.track(
                          runGroupBytes(
                            [sandboxExec, "-f", profile, ...command, ...argv],
                            {
                              cwd,
                              env: {
                                ...sessionEnv,
                                TODO_DB: database,
                                TODO_PORT: "0",
                              },
                              launchFd: launch.fd,
                              owns: (pgid) => ownsGroup(launch, pgid),
                              onStopFailure: (pgid) => {
                                launch.unverified.add(pgid);
                              },
                              timeoutMs: commandTimeoutMs,
                              signal,
                              ...(stdin !== undefined && { stdin }),
                              ...(onGroupExit && { evidence: onGroupExit }),
                            },
                          ),
                          isCleanupFailure,
                        );
                        launch.close();
                        return operation;
                      },
                    }),
                  ),
                () => end.abort(),
                () => pending.finish(),
                () => stopDetachedGroups(cleanup, launches, onGroupExit),
                () => stopSessionServers(cleanup, database, onGroupExit),
              );
            },
          );
          return sessions.track(session, isCleanupFailure);
        }),
      () => lifetime.abort(),
      () => sessions.finish(),
    );
  });
}
