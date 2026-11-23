// The profiler sits below the contract (ADR-0009; M6-8 8b).
//
// `@todo/contract` imports the profiler's schema modules, so the profiler must never import the contract back:
// not in its source (the recorder folder included) and not as a dependency in its manifest. The other way, the
// contract imports only the profiler's root, never `@todo/profiler/recorder` or another subpath: the recorder
// brings `bun:sqlite`, `bun:ffi` and `node:worker_threads` into whatever bundles the contract, the Electron
// renderer included. The rule is text-level, like `owner-folder-rule.ts`: it reads every import form (static,
// `export ... from`, side-effect, dynamic `import()`, `require`, type-only) and names `@todo/contract` and any
// subpath of it, or in the contract's source any `@todo/profiler/<subpath>` (a relative path into the
// profiler's source too). Lines that are comments are not read.
//
// `profilerLayeringViolations` is what `scripts/check-structure.ts` calls, and what the profiler's own test
// runs on the real tree and on synthetic inputs.

export type TrackedText = { readonly path: string; readonly text: string };

export const profilerLayeringRule = {
  id: "ADR-0009",
  text: "@todo/profiler never imports @todo/contract, and @todo/contract imports only the @todo/profiler root",
} as const;

const sourceFolder = "packages/profiler/src/";
const contractFolder = "packages/contract/src/";
const manifest = "packages/profiler/package.json";
const codeFile = /\.(?:ts|tsx|mts|cts|js|mjs)$/;
const contract = /^@todo\/contract(?:\/|$)/;
// A subpath of the profiler package, or a path into its source folder from outside it.
const profilerSubpath = /^@todo\/profiler\/|(?:^|\/)profiler\/src(?:\/|$)/;
// The same forms `check-structure.ts` reads, so a form it sees is a form this rule sees.
const importForm =
  /(?:import|export)\s[^"'`]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']|require\(\s*["']([^"']+)["']\s*\)/g;
const dependencyFields = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

const codeLines = (text: string) =>
  text
    .split("\n")
    .filter((line) => {
      const start = line.trimStart();
      return !(
        start.startsWith("//") ||
        start.startsWith("*") ||
        start.startsWith("/*")
      );
    })
    .join("\n");

export function profilerLayeringViolations(
  files: readonly TrackedText[],
): string[] {
  const found: string[] = [];
  for (const { path, text } of files) {
    if (path === manifest) {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        found.push(`${path} is not valid JSON`);
        continue;
      }
      for (const field of dependencyFields) {
        const table = parsed[field];
        if (table && typeof table === "object" && "@todo/contract" in table)
          found.push(`${path} lists @todo/contract in ${field}`);
      }
      continue;
    }
    if (!codeFile.test(path)) continue;
    const inProfiler = path.startsWith(sourceFolder);
    const inContract = path.startsWith(contractFolder);
    if (!inProfiler && !inContract) continue;
    for (const match of codeLines(text).matchAll(importForm)) {
      const spec = match[1] ?? match[2] ?? match[3] ?? match[4];
      if (!spec) continue;
      if (inProfiler && contract.test(spec))
        found.push(`${path} imports ${spec}`);
      if (inContract && profilerSubpath.test(spec))
        found.push(
          `${path} imports ${spec}: the contract imports only the @todo/profiler root`,
        );
    }
  }
  return found;
}
