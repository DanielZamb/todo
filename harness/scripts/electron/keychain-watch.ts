import { setImmediate } from "node:timers/promises";
import {
  combineFailures,
  rejectionReasons,
  throwFailures,
} from "../../src/cleanup-error.mjs";

type Snapshot = { readonly notification: boolean; readonly running: boolean };
type WatchReceipt = Snapshot & { readonly verdict: "clean" | "void" };

export async function withFinalKeychainWatch<A>({
  use,
  drain,
  snapshot,
  onFinal,
}: {
  use(): Promise<A>;
  drain(): Promise<void>;
  snapshot(): Snapshot;
  onFinal(result: WatchReceipt): void;
}): Promise<A> {
  const [run] = await Promise.allSettled([Promise.resolve().then(use)]);
  const [cleanup] = await Promise.allSettled([Promise.resolve().then(drain)]);
  const failures = rejectionReasons([run, cleanup]);
  let final: Snapshot;
  try {
    await setImmediate();
    final = snapshot();
    onFinal({
      ...final,
      verdict: final.notification || !final.running ? "void" : "clean",
    });
  } catch (error) {
    throw combineFailures([...failures, error]);
  }
  if (final.notification || !final.running)
    throw new Error(
      final.notification
        ? "Voided by Keychain notification"
        : "Voided because the Keychain log watch stopped",
      { cause: combineFailures(failures) },
    );
  throwFailures(failures);
  if (run.status === "rejected") throw run.reason;
  return run.value;
}
