import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import {
  candidate15Source,
  readCandidate15Version,
} from "./candidate15-identity.ts";
import {
  type Candidate15Binaries,
  type Candidate15Session,
  type Candidate15StorePrep,
  withCandidate15Session,
} from "./candidate15-session.ts";
import { withCleanup } from "./cleanup-error.mjs";
import { proveIsolation, sandboxExec } from "./isolation.ts";
import { PendingOperations } from "./pending-operations.ts";
import { type GroupEvidence, runGroup, untilAborted } from "./process-group.ts";
import { isCleanupFailure, withScratch } from "./scratch.ts";

type Options = {
  binDirectory: string;
  signal?: AbortSignal;
  onIsolation?: (result: string) => void;
  onGroupExit?: GroupEvidence;
  onListen?: (pgid: number, port: number) => void;
};

async function sha256(file: string) {
  const hash = createHash("sha256");
  for await (const bytes of Bun.file(file).stream()) hash.update(bytes);
  return hash.digest("hex");
}

export type Candidate15Runner = {
  readonly identity: {
    source: string;
    sha256: Candidate15Binaries;
    version: string;
  };
  withSession<A>(
    use: (session: Candidate15Session) => Promise<A>,
    options?: { readonly prepareStore?: Candidate15StorePrep },
  ): Promise<A>;
};

export function withCandidate15Runner<A>(
  { binDirectory, signal, onIsolation, onGroupExit, onListen }: Options,
  use: (runner: Candidate15Runner) => Promise<A>,
): Promise<A> {
  return withScratch("c15-runner", async (root, env) => {
    signal?.throwIfAborted();
    if (!isAbsolute(binDirectory))
      throw new Error("Candidate 15 binDirectory must be absolute");
    const bin = await realpath(binDirectory);
    const binaries = {
      cli: join(bin, "todo"),
      server: join(bin, "todo-server"),
    };
    const [cli, server] = await Promise.all([
      sha256(binaries.cli),
      sha256(binaries.server),
    ]);
    const profile = await proveIsolation(root, env, onIsolation, onGroupExit);
    const version = await runGroup(
      [sandboxExec, "-f", profile, binaries.cli, "--version"],
      {
        cwd: root,
        env,
        timeoutMs: 5000,
        ...(signal && { signal }),
        ...(onGroupExit && { evidence: onGroupExit }),
      },
    );
    const { build } = readCandidate15Version(version);
    const lifetime = new AbortController();
    const active = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    const pending = new PendingOperations();
    return withCleanup(
      async () => {
        const runner: Candidate15Runner = {
          identity: {
            source: candidate15Source,
            sha256: { cli, server },
            version: version.stdout.trimEnd(),
          },
          withSession<A>(
            use: (session: Candidate15Session) => Promise<A>,
            options?: { readonly prepareStore?: Candidate15StorePrep },
          ) {
            active.throwIfAborted();
            const operation = withCandidate15Session(
              {
                binaries,
                profile,
                build,
                signal: active,
                ...(options?.prepareStore && {
                  prepareStore: options.prepareStore,
                }),
                ...(onGroupExit && { evidence: onGroupExit }),
                ...(onListen && { listening: onListen }),
              },
              use,
            );
            return pending.track(operation, isCleanupFailure);
          },
        };
        return await untilAborted(active, () => use(runner));
      },
      () => lifetime.abort(),
      () => pending.finish(),
    );
  });
}
