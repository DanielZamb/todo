import { lstatSync, readFileSync } from "node:fs";

/**
 * The text of a file, or undefined when nothing has its name. A link whose target is gone is an error: something was
 * stored there, and taking it for nothing would lose it.
 */
export function readFileIfPresent(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      throw error;
    if (lstatSync(path, { throwIfNoEntry: false }) === undefined)
      return undefined;
    throw new Error(`${path} is a link to a file that is not there.`);
  }
}
