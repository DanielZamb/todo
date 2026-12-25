import { serverRequired } from "./failures.ts";
import { noAnswer } from "./route-probe.ts";
import type { Rungs } from "./route-rungs.ts";
import type { RouteTimings, Rung } from "./route-types.ts";

export const disconnected = () =>
  serverRequired("The remote host was disconnected.");

/**
 * Asks every route at once and settles on the highest one that answers in time. With `complete`, it makes the same
 * choice and then waits for the others to report.
 */
export function searchRoutes(
  rungs: Rungs,
  {
    complete,
    timing,
    lifetime,
  }: {
    readonly complete: boolean;
    readonly timing: RouteTimings;
    readonly lifetime: AbortSignal;
  },
): Promise<Rung> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (lifetime.aborted) cancel();
  else lifetime.addEventListener("abort", cancel, { once: true });
  const order = rungs.ranked();
  const settled = new Set<Rung>();
  const remembered = rungs.memory().last_route;
  const started = performance.now();
  let grace: ReturnType<typeof setTimeout> | undefined;
  let hurry = false;
  let chosen: Rung | undefined;

  function choose() {
    for (const rung of order) {
      if (!settled.has(rung)) {
        if (hurry) continue;
        return undefined;
      }
      if (!rung.health) continue;
      if (rungs.isHost(rung)) return rung;
      if (rungs.provers.some((other) => !settled.has(other))) {
        if (hurry) continue;
        return undefined;
      }
      rungs.refuseStranger(rung);
    }
    return undefined;
  }

  return new Promise<Rung>((resolve, reject) => {
    function decide() {
      if (controller.signal.aborted) return;
      chosen ??= choose();
      if (settled.size < order.length && (complete || !chosen)) return;
      // A route with a certificate may have said since then that this is another host.
      if (chosen && !rungs.isHost(chosen)) chosen = choose();
      clearTimeout(grace);
      lifetime.removeEventListener("abort", cancel);
      controller.abort();
      if (!chosen) {
        reject(rungs.unreachable());
        return;
      }
      for (const other of order)
        if (settled.has(other)) {
          if (other.health && !rungs.isHost(other)) rungs.refuseStranger(other);
        } else if (order.indexOf(other) < order.indexOf(chosen))
          rungs.fail(other, noAnswer(performance.now() - started));
      resolve(chosen);
    }
    for (const rung of order)
      void rungs.probe(rung, controller.signal).then((result) => {
        if (controller.signal.aborted) {
          if (lifetime.aborted) reject(disconnected());
          return;
        }
        settled.add(rung);
        if (result.state === "reachable" && !grace)
          grace = setTimeout(
            () => {
              hurry = true;
              decide();
            },
            rung.route.url === remembered
              ? timing.rememberedGraceMs
              : timing.graceMs,
          );
        decide();
      });
  });
}
