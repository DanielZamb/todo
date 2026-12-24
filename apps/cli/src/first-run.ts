import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { makePrivateDirectory } from "@todo/private-files";
import { generatedAt } from "./output.ts";

export const firstRunNotice =
  "Notice: This CLI is optimized for agents and strict consistency. Human? run `todo --help-human-flag` for guided onboarding.\n";

/**
 * Shows the first-run notice once and records that it was shown. Only a command that would show the notice
 * calls this (P1 f9e70b82): a read-only invocation neither shows nor records it, and writes nothing under the
 * Todo home. The marker is `<directory>/.first_run_disclaimer_seen`; an existing marker means the notice was
 * shown before, and the directory is left as it is.
 */
export function firstRun(
  directory: string,
  notify: (text: string) => void = (text) => {
    process.stderr.write(text);
  },
) {
  makePrivateDirectory(directory, { recursive: true });
  try {
    writeFileSync(
      join(directory, ".first_run_disclaimer_seen"),
      generatedAt(),
      { flag: "wx", mode: 0o600 },
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST")
      return false;
    throw error;
  }
  notify(firstRunNotice);
  return true;
}
