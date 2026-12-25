import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Valid build stamp embedded as TODO_BUILD_ID: 8-64 lowercase hex chars or "dev". */
export const BUILD_ID_PATTERN = /^(?:[0-9a-f]{8,64}|dev)$/u;

/**
 * A compiled Bun program reads `bunfig.toml` and `.env` from the folder it is started in unless its build turns that
 * off. `todo` runs in folders that others wrote, where a `preload` is their code and `HTTPS_PROXY` their proxy.
 */
export const isolationFlags = [
  "--no-compile-autoload-bunfig",
  "--no-compile-autoload-dotenv",
] as const;

/** Returns true when `value` matches the allowed TODO_BUILD_ID format. */
export function isValidBuildId(value: string): boolean {
  return BUILD_ID_PATTERN.test(value);
}

/**
 * Resolves TODO_BUILD_ID cleanly: explicit overrides must validate strictly; otherwise
 * uses `readGitHead()` when valid and falls back to `"dev"`.
 */
export function resolveCompileBuildId(
  explicit: string | undefined,
  readGitHead: () => string | undefined,
): string {
  if (explicit !== undefined) {
    if (!isValidBuildId(explicit)) {
      throw new Error(
        `Invalid TODO_BUILD_ID ${JSON.stringify(explicit)}: expected 8-64 lowercase hex characters or "dev".`,
      );
    }
    return explicit;
  }
  const head = readGitHead()?.trim();
  if (head !== undefined && isValidBuildId(head)) return head;
  return "dev";
}

/**
 * Removes hidden `.*.bun-build` regular files left beside compiled executables by
 * `bun build --compile` without following symlinks or recursing.
 */
export function cleanBunBuildTemporaries(directory: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const removed: string[] = [];
  for (const name of entries.sort()) {
    if (!/^\..*\.bun-build$/u.test(name)) continue;
    const candidate = join(directory, name);
    const stat = lstatSync(candidate, { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    try {
      unlinkSync(candidate);
      removed.push(name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return removed;
}

if (import.meta.main) {
  const [source, output] = process.argv.slice(2);
  if (!source || !output)
    throw new Error("Usage: compile.ts <source> <output>");
  const build = resolveCompileBuildId(process.env.TODO_BUILD_ID, () => {
    try {
      return execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: import.meta.dirname,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      return undefined;
    }
  });
  const destination = resolve(output);
  const outDir = dirname(destination);
  mkdirSync(outDir, { recursive: true });
  if (process.platform === "win32") {
    const exePath = destination.toLowerCase().endsWith(".exe")
      ? destination
      : `${destination}.exe`;
    try {
      unlinkSync(exePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  try {
    execFileSync(
      "bun",
      [
        "build",
        "--compile",
        ...isolationFlags,
        resolve(source),
        "--define",
        `TODO_BUILD_ID=${JSON.stringify(build)}`,
        "--outfile",
        destination,
      ],
      { cwd: outDir, stdio: "inherit" },
    );
  } finally {
    cleanBunBuildTemporaries(outDir);
  }
}
