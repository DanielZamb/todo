import { Schema } from "effect";

/**
 * Why a job pass failed, in the words Diagnostics records. A kind, never the
 * error's message: a message can carry a path, a statement or a row, and a
 * Span is read by people and by agents who were not given those.
 *
 * - `storage`: SQLite refused, busy, full, read-only or corrupt. Its code
 *   starts with `SQLITE_`.
 * - `validation`: a stored value did not decode against its Schema.
 * - `aborted`: the work was interrupted (an `AbortError`).
 * - `internal`: anything else, including a filesystem error.
 */
export type JobFailureKind = "storage" | "validation" | "aborted" | "internal";

const sqliteCode = /^SQLITE_/u;

export function classifyFailure(error: unknown): JobFailureKind {
  if (Schema.isSchemaError(error)) return "validation";
  if (typeof error === "object" && error !== null) {
    const { code, name } = error as { code?: unknown; name?: unknown };
    if (typeof code === "string" && sqliteCode.test(code)) return "storage";
    if (name === "AbortError") return "aborted";
  }
  return "internal";
}

/**
 * A job that cannot get past a fault fails on every pass, once a second. The
 * first failure of a kind is recorded; the same kind from the same job is not
 * recorded again until a minute of the job's own clock has passed. A pass that
 * does not throw ends the run of failures, so the next failure is recorded at
 * once.
 */
export const failureCollapseMs = 60_000;

/**
 * Whether a failure of a kind is recorded, given when the same kind was last
 * recorded (undefined if not since the job last succeeded). Exactly a minute
 * later is recorded. A clock set back records too, so a moved clock cannot
 * silence a job for as long as it was moved.
 */
export function recordsFailure(
  previous: number | undefined,
  now: number,
): boolean {
  return (
    previous === undefined ||
    now < previous ||
    now - previous >= failureCollapseMs
  );
}
