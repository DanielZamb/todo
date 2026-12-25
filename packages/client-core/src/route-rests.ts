/**
 * Routes that pass their checks and fail requests, such as a proxy that answers the health check and swallows the rest.
 *
 * The first failure is forgiven. After two in a short time, or one that ran out of time, the route comes last for a
 * while. A check that fails ends that at once: then the route is down, and must be used again as soon as it is back.
 */
export type RouteRest = {
  readonly strikes: number;
  /** Both are milliseconds since 1970, so that another process can read them. */
  readonly struck_at: number;
  readonly until: number;
};
export type RouteRests = Readonly<Record<string, RouteRest>>;

export const strikesToRest = 2;
const strikeMemoryMs = 120_000;

export function routeRests({
  stored = {},
  restMs,
  now,
  changed,
}: {
  readonly stored?: RouteRests | undefined;
  readonly restMs: number;
  readonly now: () => number;
  readonly changed: (rests: RouteRests) => void;
}) {
  const rests = new Map(Object.entries(stored));

  /** The clock can be set back, and then a rest must not last longer than it should. */
  function current(url: string) {
    const rest = rests.get(url);
    if (!rest) return undefined;
    const time = now();
    if (rest.until > time)
      return rest.until - time <= restMs ? rest : undefined;
    const since = time - Math.max(rest.struck_at, rest.until);
    return since >= 0 && since <= strikeMemoryMs ? rest : undefined;
  }

  const publish = () => changed(Object.fromEntries(rests));

  return {
    until(url: string) {
      const rest = current(url);
      return rest && rest.until > now() ? rest.until : null;
    },
    /** Counts a failure, and says whether the route rests from now on. */
    strike(url: string, weight: number) {
      const time = now();
      const strikes = (current(url)?.strikes ?? 0) + weight;
      const resting = strikes >= strikesToRest;
      rests.set(url, {
        // After its rest, one more failure is enough.
        strikes: resting ? strikesToRest - 1 : strikes,
        struck_at: time,
        until: resting ? time + restMs : 0,
      });
      publish();
      return resting;
    },
    clear(url: string) {
      if (rests.delete(url)) publish();
    },
  };
}
