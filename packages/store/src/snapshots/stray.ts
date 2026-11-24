import { lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

/**
 * The strays of the snapshots folder: what a killed process leaves behind. A
 * stray that cannot be removed is no reason to stop an open or a list. It is
 * recorded and kept, and the sweep goes on; the next one tries again.
 */

/** How many strays one process says it could not remove. */
const recordLimit = 1000;
// Strays are rare, but a list sweeps on every request: each is said once.
const recorded = new Set<string>();
let limitSaid = false;

const codeOf = (error: unknown) =>
  error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : "UNKNOWN";

/** The Store's one log: a line on stderr (see the Purge journal in sqlite/store.ts). */
function say(text: string) {
  try {
    process.stderr.write(`todo-store: warning: ${text}\n`);
  } catch {
    // A line of the log cannot fail an open or a list.
  }
}

/** Names the stray and the error code, never a path or a content. */
function recordStray(path: string, name: string, error: unknown) {
  if (recorded.has(path)) return;
  if (recorded.size >= recordLimit) {
    if (limitSaid) return;
    limitSaid = true;
    say(
      `more than ${recordLimit} strays could not be removed; no more are recorded in this process`,
    );
    return;
  }
  recorded.add(path);
  say(
    `could not remove stray ${name} from the snapshots folder (${codeOf(error)}); it stays and the next open tries again`,
  );
}

type Removal = {
  /** Leave anything but a regular file alone, a directory and a symlink too. */
  readonly regularFilesOnly?: boolean;
};

/** Removes one stray of the folder. A failure is recorded; it is not thrown. */
export function removeStray(
  directory: string,
  name: string,
  { regularFilesOnly = false }: Removal = {},
) {
  const path = join(directory, name);
  try {
    if (
      regularFilesOnly &&
      !lstatSync(path, { throwIfNoEntry: false })?.isFile()
    )
      return false;
    rmSync(path, { force: true });
    return true;
  } catch (error) {
    recordStray(path, name, error);
    return false;
  }
}

/**
 * Removes every stray in `directory` whose name matches, and nothing in a
 * subfolder. A folder that is a symlink is not followed, and one that is
 * missing is not created. A folder that cannot be read is not a stray: that
 * error propagates. Returns the removed names, sorted.
 */
export function sweepStrays(
  directory: string,
  matches: RegExp,
  removal: Removal = {},
) {
  if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory())
    return [];
  const removed: string[] = [];
  for (const name of readdirSync(directory).sort())
    if (matches.test(name) && removeStray(directory, name, removal))
      removed.push(name);
  return removed;
}
