import { Effect } from "effect";

/**
 * A refusal the caller can read as it stands: a label that is not ours, a
 * plist that is not ours, an install that could not work. It reaches stderr
 * unchanged.
 */
export class Refused extends Error {}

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
