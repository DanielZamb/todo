import type { BuildRole } from "./scenario-task-bindings.ts";

/**
 * The one `equalsCapture` tie that a build's own clock can split: a new image Attachment's `added_at`
 * and the Task's `updated_at` in the reply of `upload-image`. Candidate 15 reads the clock for the
 * Attachment (`attachment-commands.ts:226`) and again for the write (`:53`), after it, so
 * `updated_at` can be a millisecond later than `added_at`. The rewrite reads one instant (P1 dfcaec55,
 * an approved difference), so its bound is exact.
 *
 * It is a named registry, never a field of a Scenario: exactly these keys, only instants, and a build
 * whose role is not named runs exact, like every other tie. `scenario-tie.test.ts` scans every Scenario
 * file for the image-upload form of the tie (an `equalsCapture` of `/body/updated_at` from an
 * `attachments/N/added_at` at a step that posts to `.../attachments/upload`) and fails on a two-sided
 * Scenario that states it and is not here, and on a key here that no Scenario states. A reference attach
 * (a post to `.../attachments`, one clock read for `added_at` and `updated_at`) is never in the registry.
 */
export const splitClockTies = [
  {
    scenario: "cli-m63-transfer",
    step: "upload-image",
    path: "/body/updated_at",
    from: "/body/attachments/1/added_at",
  },
  {
    scenario: "http-m63-transfer",
    step: "upload-image",
    path: "/body/updated_at",
    from: "/body/attachments/1/added_at",
  },
  {
    scenario: "cli-rm-force",
    step: "upload-image",
    path: "/body/updated_at",
    from: "/body/attachments/1/added_at",
  },
] as const;

/** How many milliseconds after its source the tied instant may be, by build. */
const boundMs = { candidate: 1, rewrite: 0 } as const;

export function tieToleranceMs(
  scenario: string,
  step: string,
  path: string,
  from: string,
  role: BuildRole | undefined,
): number {
  if (role === undefined) return 0;
  const named = splitClockTies.some(
    (tie) =>
      tie.scenario === scenario &&
      tie.step === step &&
      tie.path === path &&
      tie.from === from,
  );
  return named ? boundMs[role] : 0;
}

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

/**
 * Whether a registered tie accepts `actual` (the tied path) against `expected` (its source): both are
 * instants and `0 ≤ actual − expected ≤ bound`. A tie with no bound, or a pair that is not two
 * instants, is not accepted here, so the exact comparison decides, as for every other tie.
 */
export function withinTieTolerance(
  scenario: string,
  step: string,
  path: string,
  from: string,
  role: BuildRole | undefined,
  actual: unknown,
  expected: unknown,
): boolean {
  const bound = tieToleranceMs(scenario, step, path, from, role);
  if (bound === 0) return false;
  const later = epochMs(actual);
  const earlier = epochMs(expected);
  if (later === undefined || earlier === undefined) return false;
  const gap = later - earlier;
  return gap >= 0 && gap <= bound;
}
