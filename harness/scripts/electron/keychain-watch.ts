import { setImmediate } from "node:timers/promises";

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
  await setImmediate();
  const final = snapshot();
  const voided = final.notification || !final.running;
  onFinal({ ...final, verdict: voided ? "void" : "clean" });
  if (voided)
    throw new Error(
      final.notification
        ? "Voided by Keychain notification"
        : "Voided because the Keychain log watch stopped",
      {
        cause:
          cleanup.status === "rejected"
            ? cleanup.reason
            : run.status === "rejected"
              ? run.reason
              : undefined,
      },
    );
  if (cleanup.status === "rejected") throw cleanup.reason;
  if (run.status === "rejected") throw run.reason;
  return run.value;
}
