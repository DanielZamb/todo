// The profiler sits below the contract (ADR-0009; M6-8 8b).
//
// `@todo/contract` imports the profiler's schema modules, so the profiler must never import the contract back:
// not in its source (the recorder folder included) and not as a dependency in its manifest. The rule is
// text-level, like `owner-folder-rule.ts`: it reads every import form (static, `export ... from`, side-effect,
// dynamic `import()`, `require`, type-only) and names `@todo/contract` and any subpath of it. Lines that are
// comments are not read.
//
// `profilerLayeringViolations` is what `scripts/check-structure.ts` calls, and what the profiler's own test
// runs on the real tree and on synthetic inputs.

export type TrackedText = { readonly path: string; readonly text: string };

export const profilerLayeringRule = {
  id: "ADR-0009",
  text: "@todo/profiler never imports @todo/contract",
} as const;

const sourceFolder = "packages/profiler/src/";
const manifest = "packages/profiler/package.json";
const codeFile = /\.(?:ts|tsx|mts|cts|js|mjs)$/;
const contract = /^@todo\/contract(?:\/|$)/;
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
    if (!path.startsWith(sourceFolder) || !codeFile.test(path)) continue;
    for (const match of codeLines(text).matchAll(importForm)) {
      const spec = match[1] ?? match[2] ?? match[3] ?? match[4];
      if (spec && contract.test(spec)) found.push(`${path} imports ${spec}`);
    }
  }
  return found;
}
