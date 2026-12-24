import type { TrackedText } from "./owner-folder-rule.ts";

// A child process that a test starts must not find the owner's real home. macOS and Linux read it from HOME, Windows
// only from USERPROFILE, and without it asks the system for the account's own folder. A test that set HOME alone wrote to
// a real Todo configuration on Windows on 2026-12-24, so an environment that names one must name both.

export const homeIsolationRule = {
  id: "ADR-0031",
  text: "an environment that sets HOME for a child process sets USERPROFILE too",
} as const;

// An object that is an `env`, or that names HOME beside another variable every process has.
const object = /(\benv(?:ironment)?\s*[:=]\s*)?\{((?:[^{}]|\$\{[^{}]*\})*)\}/gu;
const beside = /(?<![\w.])(?:PATH|TMPDIR)\b|\.\.\.(?:process\.)?env\b/u;
// A quoted path is a value to compare: a test's own folder is never written out.
const setsHome = /(?<![\w.])HOME\s*:(?!\s*(?:string\b|"))/u;
const setsProfile = /(?<![\w.])USERPROFILE\s*:/u;

export function homeIsolationViolations(files: readonly TrackedText[]) {
  const found: string[] = [];
  for (const { path, text } of files) {
    if (!/\.(?:ts|tsx|mts|mjs|js)$/u.test(path)) continue;
    for (const match of text.matchAll(object)) {
      const body = match[2] ?? "";
      if (!match[1] && !beside.test(body)) continue;
      if (!setsHome.test(body) || setsProfile.test(body)) continue;
      const line = text.slice(0, match.index).split("\n").length;
      found.push(`${path}:${line}`);
    }
  }
  return found;
}
