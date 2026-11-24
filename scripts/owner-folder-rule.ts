// The owner's Todo folders and tracked code (STANDING-ORDERS section 4; P1 ba1339c6).
//
// No command or script names the owner's real-home Todo folders: the legacy folder (`.todo-cli`, with its backups)
// and the future real home (`.todo`). The exceptions are the five tracked sites below, which name them to protect
// them: the section 5 profile text and its future-home path, control 4's read from inside the sandbox, and the
// must-be-absent checks of the journey census and the position batch.
//
// The rule is text-level, so it tells a real-home join from a scratch join by what the join starts from, never by a
// variable's name:
//   (a) a shell or profile form (`~/`, `$HOME/`, `${HOME}/`, `@HOME@/`) followed by a folder, on a code line;
//   (b) a folder literal in a file that also holds a real-home source (`homedir`, `userInfo(`, `process.env.HOME`,
//       `Bun.env.HOME`) or hosts a site, on a code line;
//   (c) the five sites are the only lines allowed to do either, each by file and exact line, so a sixth site, or a
//       site's own line with the other folder, is a violation;
//   (d) the real account home (`userInfo()` or `homedir()`) may be computed only in the files listed in
//       `realHomeFiles`, so a join of a real home handed across files starts in a reviewed file.
// A join under a scratch HOME (`join(root, ".todo-cli")` in a fixture) has none of these and passes. Limit: a base
// handed in by a caller from outside `realHomeFiles` is invisible to any text check. Comment lines and markdown are
// not read.
//
// `ownerFolderViolations` is what `scripts/check-structure.ts` calls; run as a script it reads
// `[{ "path": ..., "text": ... }]` on stdin and prints the violations as a JSON array.

import { readFileSync } from "node:fs";

export type TrackedText = { readonly path: string; readonly text: string };

export const ownerFolderRule = {
  id: "STANDING-ORDERS §4",
  text: "no tracked code names the owner's real-home Todo folders outside the five sites",
} as const;

// `.todo-cli` with any suffix (its backups), or `.todo` that is not the start of a longer name.
export const folderSource = "\\.todo(?:-cli|(?![A-Za-z0-9_-]))";

const shellForm = new RegExp(
  `(?:~|\\$HOME\\b|\\$\\{HOME[^}]*\\}|@HOME@)["']?/+${folderSource}`,
);
const folderLiteral = new RegExp(`(?<=["'\`/])${folderSource}`);
const realHomeSource =
  /\bhomedir\b|\buserInfo\s*\(|process\.env\.HOME\b|process\.env\[["']HOME["']\]|Bun\.env\.HOME\b/;
const accountHome = /\buserInfo\s*\(|\bhomedir\s*\(|\{[^}]*\bhomedir\b[^}]*\}/;

// The files that define the rule or test it. They hold folder names as data, so they are read by hand, not by this
// rule; an exact path list, never a directory.
const ruleFiles: ReadonlySet<string> = new Set([
  "scripts/guard-bash.ts",
  "scripts/owner-folder-rule.ts",
  "harness/test/guard-bash.test.ts",
  "harness/test/guard-tools.test.ts",
  "harness/test/owner-folder-rule.test.ts",
]);

export type Site = {
  readonly id: string;
  readonly file: string;
  /** The exact line, trimmed. */
  readonly line: string;
};

// Brief sites 1 and 3 are the two literals in isolation.ts: the profile render, and the future-home path that the
// isolation controls get as an argument (they name no folder themselves).
export const sites: readonly Site[] = [
  {
    id: "1 profile render, legacy folder",
    file: "harness/src/isolation.ts",
    line: 'const legacyHome = join(homedir, ".todo-cli");',
  },
  {
    id: "1 and 3 profile render and future-home path",
    file: "harness/src/isolation.ts",
    line: 'const protectedPaths = [legacyHome, join(homedir, ".todo")];',
  },
  {
    id: "1 profile text, legacy folder",
    file: "scripts/packaged/isolation.sb",
    line: '(deny file-read* file-write* (subpath "@HOME@/.todo-cli"))',
  },
  {
    id: "1 profile text, future home",
    file: "scripts/packaged/isolation.sb",
    line: '(deny file-read* file-write* (subpath "@HOME@/.todo"))',
  },
  {
    id: "2 control 4, read from inside the sandbox",
    file: "scripts/packaged/controls.mjs",
    line: 'readdirSync(join(home, ".todo-cli"));',
  },
  {
    id: "4 journey census, future home absent",
    file: "harness/scripts/electron/candidate/census.ts",
    line: 'lstatSync(join(home, ".todo"));',
  },
  {
    id: "5 position batch, nothing left under the real home",
    file: "harness/scripts/position-batch.ts",
    line: 'forbidden: [join(homedir(), ".todo")],',
  },
];

const siteFiles: ReadonlySet<string> = new Set(sites.map(({ file }) => file));

// Where the real account home may be computed: the sites that need it, the packaged profile builder, and a test that
// only checks that no output carries it.
export const realHomeFiles: ReadonlySet<string> = new Set([
  "harness/src/isolation.ts",
  "harness/scripts/electron/candidate/census.ts",
  "harness/scripts/position-batch.ts",
  "scripts/packaged/isolation.ts",
  "harness/test/receipt-version.test.ts",
]);

const codeFile = (path: string) =>
  /^(?:harness|scripts)\//.test(path) &&
  /\.(?:ts|tsx|mts|cts|js|mjs|cjs|sh|sb)$/.test(path);

const commentLine = (path: string, line: string) => {
  const text = line.trim();
  if (path.endsWith(".sb")) return text.startsWith(";");
  if (path.endsWith(".sh")) return text.startsWith("#");
  return /^(?:\/\/|\/\*|\*)/.test(text);
};

/** Every violation, as `path:line what`. */
export function ownerFolderViolations(files: readonly TrackedText[]): string[] {
  const out: string[] = [];
  for (const { path, text } of files) {
    if (!codeFile(path) || ruleFiles.has(path)) continue;
    const lines = text.split("\n");
    const code = lines
      .map((line, index) => ({ line, number: index + 1 }))
      .filter(({ line }) => !commentLine(path, line));
    // A file that hosts a site is a real-home file by definition, whatever its joins start from.
    const hasSource =
      siteFiles.has(path) || code.some(({ line }) => realHomeSource.test(line));
    for (const { line, number } of code) {
      const where = `${path}:${number}`;
      const allowed = sites.some(
        (site) => site.file === path && site.line === line.trim(),
      );
      if (!allowed && shellForm.test(line))
        out.push(`${where} names a real-home Todo folder through a shell form`);
      else if (!allowed && hasSource && folderLiteral.test(line))
        out.push(
          `${where} joins a real-home source with a Todo folder outside the five sites`,
        );
      if (!realHomeFiles.has(path) && accountHome.test(line))
        out.push(`${where} computes the real account home`);
    }
  }
  return out;
}

if (import.meta.main) {
  const files = JSON.parse(readFileSync(0, "utf8")) as TrackedText[];
  process.stdout.write(`${JSON.stringify(ownerFolderViolations(files))}\n`);
}
