/**
 * The clock-tie rule (unit C of the Oracle's method parity, P1 97d020c7; owner decision 2026-11-22 12:30): how many times a build reads its clock for one
 * response is the build's own. Two instants of one response that a Scenario ties (`equalsCapture`: the tied leaf equals its source) may differ by a
 * few milliseconds when one build stamps them from two clock reads and the other from one, and the later one is never earlier.
 *
 * A tie is accepted when both leaves are RFC 3339 instants in UTC with milliseconds that exist, and `0 ≤ path − from ≤ clockSkewMs`, on either build. Every gap
 * above 0 is recorded (`ScenarioResult.clockTies`, then a `clock-tie` `method` difference with both builds' gaps), so a build that starts reading its
 * clock twice stays visible. Any other tie is exact, as before: a gap outside the bound, a negative one, and a pair that is not two instants.
 *
 * It replaces a registry of three named ties that bound the candidate by 1 ms and the rewrite by none: candidate 15's image upload stamps the Attachment's
 * `added_at` at `attachment-commands.ts:226` and the Task's `updated_at` from a second read at `:53`. See `docs/units/upload-instant-tie.md`.
 */
export const clockSkewMs = 5;

// An RFC 3339 instant in UTC with milliseconds, the form both builds write.
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

function epochMs(value: unknown): number | undefined {
  if (typeof value !== "string" || !instant.test(value)) return undefined;
  const ms = Date.parse(value);
  // A date that does not exist (the 30th of February) is not an instant.
  return Number.isNaN(ms) || new Date(ms).toISOString() !== value
    ? undefined
    : ms;
}

/** How many milliseconds `actual` (the tied leaf) is after `expected` (its source) when both are instants; undefined for any other pair. */
export function instantGapMs(
  actual: unknown,
  expected: unknown,
): number | undefined {
  const later = epochMs(actual);
  const earlier = epochMs(expected);
  return later === undefined || earlier === undefined
    ? undefined
    : later - earlier;
}

/** Whether a gap is one clock split: 0 to `clockSkewMs` milliseconds, never before the source. */
export const isClockSplit = (gap: number | undefined): gap is number =>
  gap !== undefined && gap >= 0 && gap <= clockSkewMs;
