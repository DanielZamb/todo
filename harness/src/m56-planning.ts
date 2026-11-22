/**
 * The Planning day of an M5-6 run. The caller derives it once from the run's
 * clock and time zone, so no Scenario file names a calendar day.
 */
export type M56Planning = {
  readonly zone: string;
  /** Calendar days around today, in `zone`: D-1, D, D+6 and D+7. */
  readonly before: string;
  readonly today: string;
  readonly weekEnd: string;
  readonly afterWeek: string;
  /** D at 23:55 in Pacific/Honolulu, as the CLI accepts it. */
  readonly honoluluInput: string;
  /** The same instant in UTC, as the Task stores it: D+1 at 09:55. */
  readonly honoluluStored: string;
  /** That instant with milliseconds, as raw History prints it. */
  readonly honoluluStoredMs: string;
};

export const guardMinutes = 10;
const dayMs = 86_400_000;

const dayFormat = (zone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

export const hostZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The calendar day of an instant in a zone, as YYYY-MM-DD. */
export function localDay(instant: Date, zone: string) {
  return dayFormat(zone).format(instant);
}

/** A day shifted by whole calendar days, with no time zone involved. */
export function shiftDay(day: string, days: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * dayMs)
    .toISOString()
    .slice(0, 10);
}

/** The first instant after `instant` that falls on a later day in `zone`. */
function dayEnd(instant: Date, zone: string) {
  const today = localDay(instant, zone);
  let low = instant.getTime();
  let high = low + 2 * dayMs;
  while (high - low > 1) {
    const middle = low + Math.floor((high - low) / 2);
    if (localDay(new Date(middle), zone) === today) low = middle;
    else high = middle;
  }
  return new Date(high);
}

// Honolulu is UTC-10 all year, so 23:55 on D is 09:55 UTC on D+1.
function honoluluStored(today: string) {
  return `${shiftDay(today, 1)}T09:55:00Z`;
}

/**
 * Derives the Planning day, or refuses to start a run that the end of the day
 * would cross: fewer than ten minutes left in D, or fewer than ten minutes
 * before the Honolulu due instant.
 */
export function derivePlanning(now: Date, zone: string): M56Planning {
  const today = localDay(now, zone);
  const guard = guardMinutes * 60_000;
  const left = dayEnd(now, zone).getTime() - now.getTime();
  if (left < guard)
    throw new Error(
      `Fewer than ${guardMinutes} minutes remain in Planning day ${today} in ${zone}`,
    );
  const stored = honoluluStored(today);
  if (Date.parse(stored) - now.getTime() < guard)
    throw new Error(
      `The Honolulu due instant ${stored} is within ${guardMinutes} minutes of the run`,
    );
  return {
    zone,
    before: shiftDay(today, -1),
    today,
    weekEnd: shiftDay(today, 6),
    afterWeek: shiftDay(today, 7),
    honoluluInput: `${today}T23:55:00-10:00[Pacific/Honolulu]`,
    honoluluStored: stored,
    honoluluStoredMs: stored.replace("Z", ".000Z"),
  };
}

/** True when one process ran entirely inside Planning day D and before the due instant. */
export function ranInPlanningDay(
  planning: M56Planning,
  startedAt: Date,
  endedAt: Date,
) {
  return (
    startedAt.getTime() <= endedAt.getTime() &&
    localDay(startedAt, planning.zone) === planning.today &&
    localDay(endedAt, planning.zone) === planning.today &&
    endedAt.getTime() < Date.parse(planning.honoluluStored)
  );
}
