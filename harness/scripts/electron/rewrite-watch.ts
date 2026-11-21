import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { withCleanup } from "../../src/cleanup-error.mjs";
import { startGroup, stopGroup } from "../../src/process-group.ts";
import type { RewriteSession } from "../../src/rewrite/session.ts";
import { waitFor } from "./control-lease.ts";
import { readProcessTable, watchMatches } from "./keychain-attribution.ts";
import { withFinalKeychainWatch } from "./keychain-watch.ts";

const predicate =
  'process == "SecurityAgent" OR (eventMessage CONTAINS[c] "keychain" AND eventMessage CONTAINS[c] "notification")';

export async function withRewriteWatch<A>({
  session,
  signal,
  report,
  run,
}: {
  session: RewriteSession;
  signal: AbortSignal;
  report(fields: object): void;
  run(options: { owned: Set<number>; voided(): boolean }): {
    use(): Promise<A>;
    drain(): Promise<void>;
  };
}) {
  const supervisor = readProcessTable().get(process.pid);
  assert.ok(supervisor);
  const watch = startGroup(
    [
      "/usr/bin/log",
      "stream",
      "--level",
      "info",
      "--style",
      "compact",
      "--predicate",
      predicate,
    ],
    { cwd: session.root, env: session.env },
  );
  const owned = new Set([process.pid, supervisor.pgid, session.serverPid]);
  assert.ok(watch.pgid);
  owned.add(watch.pgid);
  const tables = new Map<string, ReturnType<typeof readProcessTable>>();
  const classify = () => watchMatches({ stdout: watch.stdout, owned, tables });
  const voided = () => classify().notification || !watch.running;

  return withCleanup(
    async () => {
      await waitFor(
        () => watch.stdout.includes("Filtering the log data") || !watch.running,
        AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      );
      const { use, drain } = run({ owned, voided });
      return withFinalKeychainWatch({
        async use() {
          assert.equal(voided(), false, "Keychain watch failed before launch");
          report({ kind: "keychain-watch-armed", pgid: watch.pgid, predicate });
          return use();
        },
        async drain() {
          await drain();
          await delay(250);
        },
        snapshot: () => ({
          notification: classify().notification,
          running: watch.running,
        }),
        onFinal(final) {
          const { matches, excluded } = classify();
          report({
            kind: "keychain-watch",
            ...final,
            matchCount: matches.length,
            excludedCount: excluded.length,
            voidCount: matches.length - excluded.length,
            matches: matches.map((line) => {
              const pid = Number(/\[(\d+):[\da-f]+\]/u.exec(line)?.[1]);
              const process = tables.get(line)?.get(pid) ?? null;
              return {
                line,
                pid: Number.isSafeInteger(pid) ? pid : null,
                process,
              };
            }),
            excluded,
          });
        },
      });
    },
    () => stopGroup(watch.pgid, session.groupEvidence),
  );
}
