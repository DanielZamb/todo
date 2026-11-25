// M7-6 PLATFORM mechanical structure rules (ADR-0001, ADR-0002, ADR-0004, ADR-0013).
//
// Enforces four zero-false-positive repository invariants without line-count limits
// (which ADR-0013 explicitly rejects):
//   1. `sqliteBoundaryRule` (ADR-0002): separates `bun:sqlite` (allowed only in
//      `packages/store/src/` and `packages/profiler/src/recorder/`) from `@todo/store`
//      (allowed only in `apps/server/src/` and `packages/store/src/`).
//   2. `grabBagFilenameRule` (ADR-0013): forbids `helpers.*`, `utils.*`, `misc.*`,
//      or `common.*` filenames under `packages/*/src/` or `apps/*/src/`.
//   3. `queryReadOnlyRule` (ADR-0004 / ADR-0013): keeps `packages/store/src/queries/`
//      strictly read-only (no writer grants, write/append imports, or SQL mutations).
//   4. `domainRuntimePurityRule` (ADR-0001): keeps `packages/domain/src/` pure of
//      `Bun.*`, `process.*`, `Date.now()`, parameterless `new Date()`, `Math.random()`,
//      and `fetch()`.
//
// Text-only module: never touches the filesystem; `scripts/check-structure.ts` and
// `packages/store/test/platform-structure-rule.test.ts` feed it `{ path, text }` entries.

export type TrackedText = { readonly path: string; readonly text: string };

export const sqliteBoundaryRule = {
  id: "ADR-0002",
  text: "only packages/store/src and packages/profiler/src/recorder import bun:sqlite, and only apps/server/src imports @todo/store",
} as const;

export const grabBagFilenameRule = {
  id: "ADR-0013",
  text: "packages/*/src and apps/*/src contain no grab-bag helpers, utils, misc or common files",
} as const;

export const queryReadOnlyRule = {
  id: "ADR-0004 / ADR-0013",
  text: "packages/store/src/queries contains only read-only queries with no SQL writes or writer grants",
} as const;

export const domainRuntimePurityRule = {
  id: "ADR-0001",
  text: "packages/domain/src uses no runtime globals, wall-clock time, randomness or network fetch",
} as const;

const workspaceSourceFile =
  /^(?:packages|apps)\/[^/]+\/src\/.+\.(?:ts|tsx|mts|cts|js|mjs)$/u;
const grabBagFile =
  /^(?:packages|apps)\/[^/]+\/src\/(?:.+\/)?(?:helpers?|utils?|misc|common)\.(?:ts|tsx|mts|cts|js|mjs)$/iu;
const querySourceFile =
  /^packages\/store\/src\/queries\/.+\.(?:ts|tsx|mts|cts|js|mjs)$/u;
const domainSourceFile =
  /^packages\/domain\/src\/.+\.(?:ts|tsx|mts|cts|js|mjs)$/u;

const storeSourcePrefix = "packages/store/src/";
const profilerRecorderPrefix = "packages/profiler/src/recorder/";
const serverSourcePrefix = "apps/server/src/";

const importForm =
  /(?:import|export)\s[^"'`]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']|require\(\s*["']([^"']+)["']\s*\)/g;

const queryForbiddenImport =
  /^(?:bun:sqlite|(?:\.\.?\/)+append(?:\/|$)|(?:\.\.?\/)+sqlite\/store(?:\.ts)?$)/u;
const queryWriteGrant =
  /\b(?:WriteLease|withWriter|withPurgeWriter|withSnapshotWriter|withRestoreWriter|completePurgeCleanup|completeOwnPurgeCleanup)\b/u;
const querySqlMutation =
  /\b(?:INSERT\s+INTO|UPDATE\s+[A-Za-z_][A-Za-z0-9_]*\s+SET|DELETE\s+FROM|REPLACE\s+INTO|CREATE\s+TABLE|ALTER\s+TABLE|DROP\s+TABLE|VACUUM)\b/iu;

const domainRuntimeChecks: ReadonlyArray<{
  readonly label: string;
  readonly pattern: RegExp;
}> = [
  { label: "Bun runtime global", pattern: /\bBun\s*\./u },
  { label: "process global", pattern: /\bprocess\s*\./u },
  { label: "Date.now()", pattern: /\bDate\s*\.\s*now\s*\(/u },
  { label: "new Date()", pattern: /\bnew\s+Date\s*\(\s*\)/u },
  { label: "Math.random()", pattern: /\bMath\s*\.\s*random\s*\(/u },
  { label: "fetch()", pattern: /\bfetch\s*\(/u },
];

function isCommentLine(line: string): boolean {
  const trimmed = line.trimStart();
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("*")
  );
}

function nonCommentLines(text: string): ReadonlyArray<{
  readonly number: number;
  readonly line: string;
}> {
  const out: Array<{ readonly number: number; readonly line: string }> = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!isCommentLine(line)) out.push({ number: i + 1, line });
  }
  return out;
}

function importSpecifiers(text: string): readonly string[] {
  const code = nonCommentLines(text)
    .map(({ line }) => line)
    .join("\n");
  const found: string[] = [];
  for (const match of code.matchAll(importForm)) {
    const spec = match[1] ?? match[2] ?? match[3] ?? match[4];
    if (spec) found.push(spec);
  }
  return found;
}

export function sqliteBoundaryViolations(
  files: readonly TrackedText[],
): string[] {
  const found: string[] = [];
  for (const { path, text } of files) {
    if (!workspaceSourceFile.test(path)) continue;
    for (const spec of importSpecifiers(text)) {
      if (
        spec === "bun:sqlite" &&
        !path.startsWith(storeSourcePrefix) &&
        !path.startsWith(profilerRecorderPrefix)
      ) {
        found.push(`${path} imports ${spec}`);
      } else if (
        (spec === "@todo/store" || spec.startsWith("@todo/store/")) &&
        !path.startsWith(storeSourcePrefix) &&
        !path.startsWith(serverSourcePrefix)
      ) {
        found.push(`${path} imports ${spec}`);
      }
    }
  }
  return found;
}

export function grabBagFilenameViolations(
  files: readonly TrackedText[],
): string[] {
  const found: string[] = [];
  for (const { path } of files) {
    if (grabBagFile.test(path)) {
      found.push(`${path} uses a grab-bag filename`);
    }
  }
  return found;
}

export function queryReadOnlyViolations(
  files: readonly TrackedText[],
): string[] {
  const found: string[] = [];
  for (const { path, text } of files) {
    if (!querySourceFile.test(path)) continue;
    for (const spec of importSpecifiers(text)) {
      if (queryForbiddenImport.test(spec)) {
        found.push(`${path} imports write-boundary module ${spec}`);
      }
    }
    for (const { number, line } of nonCommentLines(text)) {
      const grant = line.match(queryWriteGrant);
      if (grant) {
        found.push(`${path}:${number} references write grant ${grant[0]}`);
      }
      const mutation = line.match(querySqlMutation);
      if (mutation) {
        found.push(
          `${path}:${number} contains SQL write statement ${mutation[0]}`,
        );
      }
    }
  }
  return found;
}

export function domainRuntimePurityViolations(
  files: readonly TrackedText[],
): string[] {
  const found: string[] = [];
  for (const { path, text } of files) {
    if (!domainSourceFile.test(path)) continue;
    for (const { number, line } of nonCommentLines(text)) {
      for (const { label, pattern } of domainRuntimeChecks) {
        if (pattern.test(line)) {
          found.push(`${path}:${number} uses ${label}`);
        }
      }
    }
  }
  return found;
}
