import { Effect } from "effect";

export type LaunchResult = {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
};
export type Launchctl = (
  args: readonly string[],
) => Effect.Effect<LaunchResult, Error>;

/**
 * `launchctl`, found by name on the caller's PATH. Candidate 15 ran it by its
 * absolute path; the name lets a test put a fake first on PATH, and a caller
 * who controls PATH already runs code as this user. Nothing in this server
 * names an absolute launchctl path (a source test holds to that).
 */
export const launchctl: Launchctl = (args) =>
  Effect.tryPromise({
    try: async () => {
      const child = Bun.spawn(["launchctl", ...args], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const [code, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      return { code, stdout, stderr };
    },
    catch: (cause) => new Error("Unable to run launchctl", { cause }),
  });

/** A launchctl call whose answer must be success. */
export const checked = (run: Launchctl, args: readonly string[]) =>
  run(args).pipe(
    Effect.flatMap((result) =>
      result.code === 0
        ? Effect.void
        : Effect.fail(
            new Error(
              `launchctl ${args[0]} failed (${result.code}): ${result.stderr}`,
            ),
          ),
    ),
  );
