import { Schema } from "effect";

/**
 * Why a job pass failed, in the words Diagnostics records. A kind, never the
 * error's message: a message can carry a path, a statement or a row, and a
 * Span is read by people and by agents who were not given those.
 *
 * - `storage`: the disk or the database refused. A `code` that starts with
 *   `SQLITE_`, or is one of ENOSPC, EDQUOT, EROFS, EIO, EACCES and EPERM, on
 *   the error or on one of the `cause`s it wraps (see `storageFault`). An
 *   error that carries no such code anywhere, such as a plain `Error` thrown
 *   with only a message, is not storage whatever the message says.
 * - `validation`: a stored value did not decode against its Schema.
 * - `aborted`: the work was interrupted (an `AbortError`).
 * - `internal`: anything else.
 */
export type JobFailureKind = "storage" | "validation" | "aborted" | "internal";

const sqliteCode = /^SQLITE_/u;
const filesystemCodes: ReadonlySet<string> = new Set([
  "ENOSPC",
  "EDQUOT",
  "EROFS",
  "EIO",
  "EACCES",
  "EPERM",
]);
/** How many `cause`s are followed from the error itself. */
export const causeLinks = 4;

/**
 * Whether the error, or a `cause` it wraps, carries a storage `code`. The
 * error is link 0 and at most `causeLinks` causes are followed, so a cycle
 * ends. Only codes are read, never a message, and an `AggregateError`'s
 * members are not followed.
 */
export function storageFault(error: unknown): boolean {
  let link: unknown = error;
  for (let depth = 0; depth <= causeLinks; depth++) {
    if (typeof link !== "object" || link === null) return false;
    const { code, cause } = link as { code?: unknown; cause?: unknown };
    if (
      typeof code === "string" &&
      (sqliteCode.test(code) || filesystemCodes.has(code))
    )
      return true;
    link = cause;
  }
  return false;
}

export function classifyFailure(error: unknown): JobFailureKind {
  if (Schema.isSchemaError(error)) return "validation";
  if (storageFault(error)) return "storage";
  if (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "AbortError"
  )
    return "aborted";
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
