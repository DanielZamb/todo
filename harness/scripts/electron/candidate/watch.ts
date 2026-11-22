import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { withCleanup } from "../../../src/cleanup-error.mjs";
import { startGroup, stopGroup } from "../../../src/process-group.ts";
import { waitFor } from "../control-lease.ts";
import { readProcessTable, watchMatches } from "../keychain-attribution.ts";
import { withFinalKeychainWatch } from "../keychain-watch.ts";

// The A.6 Keychain watch around a journey arm: `log stream` armed before setup and drained after, every match
// attributed to a process group, a match from one of this run's groups voids the arm. Writes the raw stream to
// <evidence>/keychain.raw.log and reports the final verdict.
const predicate =
  'process == "SecurityAgent" OR (eventMessage CONTAINS[c] "keychain" AND eventMessage CONTAINS[c] "notification")';

export async function withKeychainWatch<A>({
  root,
  env,
  serverPid,
  groupEvidence,
  signal,
  report,
  evidence,
  run,
}: {
  root: string;
  env: Record<string, string>;
  serverPid: number;
  groupEvidence: Parameters<typeof stopGroup>[1];
  signal: AbortSignal;
  report(fields: object): void;
  evidence: string;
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
    { cwd: root, env },
  );
  const owned = new Set([process.pid, supervisor.pgid, serverPid]);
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
              return {
                line,
                pid: Number.isSafeInteger(pid) ? pid : null,
                process: tables.get(line)?.get(pid) ?? null,
              };
            }),
            excluded,
          });
        },
      });
    },
    () => stopGroup(watch.pgid, groupEvidence),
    () => {
      writeFileSync(join(evidence, "keychain.raw.log"), watch.stdout, {
        mode: 0o600,
      });
      writeFileSync(join(evidence, "keychain.stderr.log"), watch.stderr, {
        mode: 0o600,
      });
      assert.equal(
        classify().notification,
        false,
        "Keychain notification in the final raw stream",
      );
    },
  );
}
