import type { ManagedServerRefusal } from "@todo/contract/lifecycle";
import { Effect } from "effect";

/**
 * A refusal the caller can read as it stands: a label that is not ours, a
 * plist that is not ours, an install that could not work. It reaches stderr
 * unchanged; ownership refusals carry a typed `code` for one-line JSON output.
 */
export class Refused extends Error {
  readonly code?: ManagedServerRefusal["refused"];

  constructor(message: string, code?: ManagedServerRefusal["refused"]) {
    super(message);
    if (code !== undefined) this.code = code;
  }
}

/** One-line JSON refusal for stdout when a lifecycle refusal carries a typed `code`. */
export function lifecycleRefusalLine(error: unknown): string | null {
  if (!(error instanceof Refused) || error.code === undefined) return null;
  const payload: ManagedServerRefusal = { refused: error.code };
  return `${JSON.stringify(payload)}\n`;
}

/** Runs file work: a refusal passes through, anything else is named a file operation failure. */
export const io = <A>(run: () => A) =>
  Effect.try({
    try: run,
    catch: (cause) =>
      cause instanceof Refused
        ? cause
        : new Error(
            `LaunchAgent file operation failed: ${cause instanceof Error ? cause.message : String(cause)}`,
            { cause },
          ),
  });
