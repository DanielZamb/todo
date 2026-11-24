import { Instant } from "@todo/domain";
import { Schema } from "effect";

const decodeInstant = Schema.decodeUnknownSync(Instant);

/**
 * The millisecond at which scheduled work on an Instant is due: the Instant
 * itself, or one millisecond later when it carries a non-zero digit beyond the
 * millisecond. JavaScript time has no finer unit, so an Instant "0.0005 s past
 * the second" is not reached until the next whole millisecond. Candidate 15
 * `scheduled-work.ts` `deadline`.
 */
export function deadline(value: Instant): number {
  return Date.parse(value) + (/\.\d{3}\d*[1-9]\d*Z$/.test(value) ? 1 : 0);
}

/**
 * The key a ReminderFired row stores for a due Instant, and the one a later
 * pass looks it up by: the fraction without trailing zeros, at least three
 * digits ("...:00Z" is "...:00.000Z", ".5Z" is ".500Z", ".123456Z" stays).
 * Candidate 15 `scheduled-work.ts` `receiptKey`.
 */
export function receiptKey(value: Instant): Instant {
  return decodeInstant(
    value.replace(
      /(?:\.([0-9]+))?Z$/,
      (_match, fraction: string | undefined) =>
        `.${(fraction ?? "").replace(/0+$/, "").padEnd(3, "0")}Z`,
    ),
  );
}
