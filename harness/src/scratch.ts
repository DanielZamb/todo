import { execFileSync } from "node:child_process";
import { lstatSync, realpathSync, rmSync } from "node:fs";
import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import {
  errorGraph,
  failAfterCleanup,
  OperationCleanupFailure,
} from "./cleanup-error.mjs";

export class ScratchCleanupRefused extends Error {}

function preservesScratch(error: unknown) {
  for (const cause of errorGraph(error))
    if (cause instanceof ScratchCleanupRefused) return true;
  return false;
}

export function isCleanupFailure(error: unknown) {
  for (const cause of errorGraph(error))
    if (
      cause instanceof OperationCleanupFailure ||
      cause instanceof ScratchCleanupRefused
    )
      return true;
  return false;
}

export async function protectScratch<T>(root: string, close: () => T) {
  try {
    return await close();
  } catch (cause) {
    throw new ScratchCleanupRefused(
      `Preserved scratch root ${root}: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
  }
}

export type ScratchCleanup = {
  readonly root: string;
  childDirectory(name: string): string | undefined;
  removeDirectory(name?: string): void;
};

function ownCleanup(
  root: string,
  temp: string,
  prefix: string,
): ScratchCleanup {
  const identity = lstatSync(root, { bigint: true });
  const refuse = (reason: string) =>
    new ScratchCleanupRefused(`Preserved scratch root ${root}: ${reason}`);

  function checkedDirectory(name?: string) {
    if (
      name !== undefined &&
      (!name || basename(name) !== name || name === "." || name === "..")
    )
      throw refuse(
        `expected one scratch child name, got ${JSON.stringify(name)}`,
      );
    const candidate = name === undefined ? root : join(root, name);
    try {
      const current = lstatSync(root, { bigint: true, throwIfNoEntry: false });
      if (
        !current?.isDirectory() ||
        current.dev !== identity.dev ||
        current.ino !== identity.ino ||
        current.birthtimeNs !== identity.birthtimeNs ||
        dirname(root) !== temp ||
        !basename(root).startsWith(prefix) ||
        realpathSync(root) !== root
      )
        throw refuse("run root no longer matches the allocated directory");
      if (name !== undefined) {
        const child = lstatSync(candidate, { throwIfNoEntry: false });
        if (!child) return undefined;
        if (
          !child.isDirectory() ||
          dirname(candidate) !== root ||
          realpathSync(candidate) !== candidate
        )
          throw refuse(`expected an owned child directory at ${candidate}`);
      }
      return candidate;
    } catch (cause) {
      if (cause instanceof ScratchCleanupRefused) throw cause;
      throw new ScratchCleanupRefused(
        `Preserved scratch root ${root}: could not verify ${candidate}`,
        { cause },
      );
    }
  }

  return {
    root,
    childDirectory: checkedDirectory,
    removeDirectory(name) {
      const candidate = checkedDirectory(name);
      if (candidate === undefined) return;
      try {
        // A child that has just exited can hold a file for a moment on Windows.
        rmSync(candidate, { recursive: true, maxRetries: 10 });
      } catch (cause) {
        throw new ScratchCleanupRefused(
          `Preserved scratch root ${root}: could not remove ${candidate}`,
          { cause },
        );
      }
    },
  };
}

const windows = process.platform === "win32";

type WindowsVariable = "SystemRoot" | "TEMP" | "TMP" | "USERPROFILE";

export type ScratchEnvironment = {
  HOME: string;
  TMPDIR: string;
  PATH: string;
  LANG: string;
} & { [Name in WindowsVariable]?: string };

const systemEnvironment = (home: string, temp: string) => {
  if (!windows) return { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
  const root = process.env.SystemRoot ?? "C:\\Windows";
  // Windows reads the home folder from USERPROFILE, never HOME; its sockets and DLLs need SystemRoot.
  return {
    PATH: `${join(root, "System32")};${root}`,
    SystemRoot: root,
    TEMP: temp,
    TMP: temp,
    USERPROFILE: home,
  };
};

const userTemp = () =>
  process.platform === "darwin"
    ? execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
        encoding: "utf8",
        timeout: 1000,
      }).trim()
    : tmpdir();

export async function withScratch<A>(
  label: string,
  use: (
    root: string,
    env: ScratchEnvironment,
    cleanup: ScratchCleanup,
  ) => Promise<A>,
): Promise<A> {
  const temp = userTemp();
  if (!isAbsolute(temp))
    throw new Error("Could not locate the user temp directory");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(label))
    throw new Error(`Invalid scratch label: ${JSON.stringify(label)}`);
  const canonicalTemp = await realpath(temp);
  const prefix = `todo-${label}-`;
  const root = await mkdtemp(join(canonicalTemp, prefix));
  if (windows) {
    // mkdtemp is 0700 elsewhere; here the folder inherits whatever the temp folder grants. The SIDs are SYSTEM and Administrators.
    const { USERDOMAIN: domain = "." } = process.env;
    execFileSync(
      join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe"),
      [
        root,
        "/inheritance:r",
        "/grant:r",
        `${domain}\\${process.env.USERNAME}:(OI)(CI)F`,
        "*S-1-5-18:(OI)(CI)F",
        "*S-1-5-32-544:(OI)(CI)F",
      ],
      { stdio: "ignore", timeout: 5000 },
    );
  }
  const cleanup = ownCleanup(root, canonicalTemp, prefix);
  let value: A;
  try {
    const HOME = join(root, "home");
    const TMPDIR = join(root, "tmp");
    await mkdir(HOME, { mode: 0o700 });
    await mkdir(TMPDIR, { mode: 0o700 });
    value = await use(
      root,
      {
        HOME,
        TMPDIR,
        LANG: "en_US.UTF-8",
        ...systemEnvironment(HOME, TMPDIR),
      },
      cleanup,
    );
  } catch (error) {
    if (preservesScratch(error)) throw error;
    return failAfterCleanup(error, () => cleanup.removeDirectory());
  }
  cleanup.removeDirectory();
  return value;
}
