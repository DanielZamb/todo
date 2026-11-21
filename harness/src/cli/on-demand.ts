import { isAbsolute, join } from "node:path";
import { validateCliArgs } from "../candidate15-cli.ts";
import { proveIsolation, sandboxExec } from "../isolation.ts";
import {
  type GroupEvidence,
  runGroupBytes,
  untilAborted,
} from "../process-group.ts";
import { withScratch } from "../scratch.ts";
import type { CliSession } from "./driver.ts";
import {
  launchIdentity,
  ownsGroup,
  stopDetachedGroups,
} from "./owned-groups.ts";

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
    const sessions = new Set<Promise<unknown>>();
    try {
      return await use((useSession, signal) => {
        const active = AbortSignal.any([signal, lifetime.signal]);
        active.throwIfAborted();
        const session = withScratch(
          "on-demand-session",
          async (cwd, sessionEnv, cleanup) => {
            const database = join(cwd, "todo.db");
            const end = new AbortController();
            const live = AbortSignal.any([active, end.signal]);
            const pending = new Set<Promise<unknown>>();
            const launches: ReturnType<typeof launchIdentity>[] = [];
            try {
              return await untilAborted(live, () =>
                useSession({
                  home: sessionEnv.HOME,
                  database,
                  cliBytes(argv, { stdin, signal: stepSignal }) {
                    validateCliArgs(argv);
                    const signal = AbortSignal.any([live, stepSignal]);
                    signal.throwIfAborted();
                    const launch = launchIdentity(cleanup, launches.length);
                    launches.push(launch);
                    try {
                      const operation = runGroupBytes(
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
                      );
                      pending.add(operation);
                      const remove = () => pending.delete(operation);
                      void operation.then(remove, remove);
                      return operation;
                    } finally {
                      launch.close();
                    }
                  },
                }),
              );
            } finally {
              end.abort();
              await Promise.allSettled(pending);
              await stopDetachedGroups(cleanup, launches, onGroupExit);
            }
          },
        );
        sessions.add(session);
        const remove = () => sessions.delete(session);
        void session.then(remove, remove);
        return session;
      });
    } finally {
      lifetime.abort();
      await Promise.allSettled(sessions);
    }
  });
}
