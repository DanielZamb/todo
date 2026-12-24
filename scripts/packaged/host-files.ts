import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { EnvReads } from "./env-scan.ts";
import { MANIFEST_PATH, type Manifest } from "./manifest.ts";

/** The argument of every `skipIf(…)` and `runIf(…)` in the text, as written. */
export function gateConditions(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/\b(?:skipIf|runIf)\s*\(/g)) {
    const from = match.index + match[0].length;
    let depth = 1;
    let to = from;
    while (to < text.length && depth > 0) {
      if (text[to] === "(") depth += 1;
      if (text[to] === ")") depth -= 1;
      to += 1;
    }
    found.push(
      text
        .slice(from, to - 1)
        .replace(/\s+/g, " ")
        .trim(),
    );
  }
  return found;
}

/**
 * Keeps `host.files` to tests that only the operating system gates. A file that
 * also waits for a packaged binary would otherwise be skipped by the ordinary
 * suite and never run by the packaged one, with nothing to say so.
 */
export function checkHostFiles(
  root: string,
  manifest: Manifest,
  gated: ReadonlyArray<string>,
  readsOf: (file: string) => EnvReads,
): string[] {
  const failures: string[] = [];
  const { conditions, files } = manifest.host;
  const used = new Set<string>();
  for (const file of files) {
    if (file in manifest.files)
      failures.push(`${file} is under both files and host.files`);
    if (!existsSync(join(root, file))) {
      failures.push(`${MANIFEST_PATH} names ${file}, which does not exist`);
      continue;
    }
    if (!gated.includes(file)) {
      failures.push(
        `${MANIFEST_PATH} names ${file}, which no longer uses skipIf or runIf`,
      );
      continue;
    }
    for (const condition of gateConditions(
      readFileSync(join(root, file), "utf8"),
    )) {
      used.add(condition);
      if (!conditions.includes(condition))
        failures.push(
          `${file} gates on "${condition}", which is not in host.conditions`,
        );
    }
    const reads = readsOf(file);
    for (const name of reads.names)
      if (name in manifest.env)
        failures.push(
          `${file} reads ${name}, which names a packaged input, so it belongs under files`,
        );
    for (const read of reads.dynamic)
      failures.push(
        `${file} reads an environment variable by computed name (${read})`,
      );
  }
  for (const condition of conditions)
    if (!used.has(condition))
      failures.push(`no host file gates on "${condition}"`);
  return failures;
}
