import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { prepareIsolation, sandboxExec } from "../../../src/isolation.ts";
import { protectScratch, withScratch } from "../../../src/scratch.ts";

/**
 * SHA-256 of the section 5 profile text, owner's home filled in: the same value as `PROFILE_SHA256` in
 * `scripts/packaged/isolation.ts`. A harness file may not import that module (ADR-0010), so the test reads the
 * other constant as text and compares.
 */
export const section5ProfileSha256 =
  "7f34755b080e2be71cfbb2bdbff45f4dedc7ff5790ff22c1bebbdd83a9044ac7";

export type VersionRun = (
  command: string,
  args: readonly string[],
  options: {
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
    readonly timeout: number;
  },
) => {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: Error | undefined;
};

const spawnVersion: VersionRun = (command, args, options) =>
  spawnSync(command, [...args], {
    cwd: options.cwd,
    env: { ...options.env },
    timeout: options.timeout,
    encoding: "utf8",
  });

export type VersionDependencies = {
  readonly run?: VersionRun;
  /** Writes the section 5 profile into the scratch root and returns its path. */
  readonly prepare?: (
    root: string,
    env: Record<string, string>,
  ) => Promise<{ readonly profile: string }>;
};

const prepareProfile: NonNullable<VersionDependencies["prepare"]> = (
  root,
  env,
) => prepareIsolation(root, env, "outside-cli");

/** What the CLI left in its scratch folders: the root holds only `home`, `tmp` and the profile, and both of those stay empty. */
function leftBehind(root: string, home: string, tmp: string) {
  const unexpected = (directory: string, allowed: readonly string[]) =>
    readdirSync(directory)
      .filter((name) => !allowed.includes(name))
      .map((name) => relative(root, join(directory, name)));
  return [
    ...unexpected(root, ["home", "tmp", "isolation.sb"]),
    ...unexpected(home, []),
    ...unexpected(tmp, []),
  ];
}

/**
 * The line `<bin>/todo --version` prints, run as every harness binary runs (STANDING-ORDERS section 5): under the pinned
 * profile with `sandbox-exec`, in a scratch HOME and TMPDIR, with exactly HOME, TMPDIR and PATH in its environment. The
 * scratch root is removed afterwards, and kept (named in the error) when the CLI wrote anything into it.
 */
export function readBuildVersion(
  bin: string,
  { run = spawnVersion, prepare = prepareProfile }: VersionDependencies = {},
) {
  return withScratch("receipt-version", async (root, scratch) => {
    const env = {
      HOME: scratch.HOME,
      USERPROFILE: scratch.HOME,
      TMPDIR: scratch.TMPDIR,
      PATH: scratch.PATH,
    };
    const { profile } = await prepare(root, env);
    const text = readFileSync(profile);
    const actual = createHash("sha256").update(text).digest("hex");
    if (actual !== section5ProfileSha256)
      throw new Error(
        `isolation profile sha256 ${actual}, expected ${section5ProfileSha256}`,
      );
    const result = run(
      sandboxExec,
      ["-f", profile, join(bin, "todo"), "--version"],
      { cwd: root, env, timeout: 10_000 },
    );
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(
        `todo --version exited ${result.status}: ${result.stderr}`,
      );
    await protectScratch(root, () => {
      const left = leftBehind(root, env.HOME, env.TMPDIR);
      if (left.length > 0)
        throw new Error(`the CLI wrote into its scratch: ${left.join(", ")}`);
    });
    return result.stdout;
  });
}
