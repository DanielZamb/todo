import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";

/** The one source file that loads the Engine sidecar, and the sidecar's name. */
export const ENGINE_SOURCE = "packages/store/src/sqlite/engine.ts";
export const ENGINE_SIDECAR = "libtodo-sqlite3.dylib";

/** Tracked paths carry forward slashes on every system. */
const { dirname, normalize } = posix;
const codeFile = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/**
 * `import … from "x"`, `export … from "x"` and `import "x"`, each at the start of
 * a line. A type-only statement (`import type`, `export type … from`) is erased
 * by the compiler and never reaches a binary, so group 1 marks it for skipping.
 */
const statement =
  /^[ \t]*(?:import|export)\s+(type\s+)?(?:[^;"'`]*?\bfrom\s*)?(["'])([^"'\n]+)\2/gm;
/**
 * `import("x")` and `require("x")`. The argument must be one plain string: a
 * template with `${…}`, a concatenation or any expression is a computed call,
 * which no scan can follow, so it is reported rather than read as a specifier.
 */
const literalCall =
  /\b(?:import|require)\s*\(\s*(?:"([^"\n]+)"|'([^'\n]+)'|`([^`$\n]+)`)\s*\)/g;
const computedCall =
  /\b(?:import|require)\s*\(\s*(?!(?:"[^"\n]*"|'[^'\n]*'|`[^`$\n]*`)\s*\))([^)]+)\)/g;

type Node = {
  /** Resolved files this file imports, sorted. */
  readonly edges: ReadonlyArray<string>;
  /** Imports this walk could not follow. Each one fails the manifest check. */
  readonly problems: ReadonlyArray<string>;
};

export type Reach = {
  /** One shortest import chain from the entry to `ENGINE_SOURCE`, if any. */
  readonly chain: ReadonlyArray<string> | undefined;
  /** Every import in the entry's closure that could not be followed. */
  readonly problems: ReadonlyArray<string>;
};

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** Workspace package name to its directory and `exports` map. */
function workspacePackages(root: string) {
  const found = new Map<
    string,
    { dir: string; exports: Record<string, unknown> }
  >();
  for (const group of ["packages", "apps"]) {
    for (const name of readdirSync(join(root, group)).sort()) {
      const dir = `${group}/${name}`;
      const file = join(root, dir, "package.json");
      if (!isFile(file)) continue;
      const json = JSON.parse(readFileSync(file, "utf8")) as {
        name?: string;
        exports?: Record<string, unknown>;
      };
      if (json.name) found.set(json.name, { dir, exports: json.exports ?? {} });
    }
  }
  return found;
}

/**
 * Whether a source file's imports reach `ENGINE_SOURCE`, which is what makes a
 * compiled binary open `ENGINE_SIDECAR` from beside itself at run time.
 *
 * Resolution is strict. A relative import resolves to the path, the path with
 * `.js` read as `.ts`, the path plus `.ts`, or its `index.ts`; a file that is not
 * code (JSON) is a leaf. A `@todo/*` import resolves through the `exports` map of
 * the workspace package of that name. Every other bare specifier (`effect`,
 * `node:*`, `bun:*`, `@effect/vitest`) is skipped by name: it is outside the
 * repository. A relative or `@todo/*` import that resolves to nothing, and an
 * import or require whose argument is not a string literal, are problems the
 * caller must report, never skipped; each names its file and line, and
 * `check.ts` turns each into a manifest check error (rc 10). Each file is read
 * once, and every walk visits its files in sorted order, so the chain is the
 * same on every run.
 *
 * The scan is textual, like `env-scan.ts`: it over-approximates reach (an import
 * the fixture never calls still counts) and cannot see a computed specifier,
 * which is why that is a problem too.
 */
export function engineReach(root: string) {
  const packages = workspacePackages(root);
  const nodes = new Map<string, Node>();
  const walks = new Map<string, Reach>();

  const resolveRelative = (from: string, spec: string) => {
    const base = normalize(posix.join(dirname(from), spec));
    for (const candidate of [
      base,
      base.replace(/\.js$/, ".ts"),
      `${base}.ts`,
      posix.join(base, "index.ts"),
    ])
      if (isFile(join(root, candidate))) return candidate;
    return undefined;
  };

  const resolveWorkspace = (spec: string) => {
    const [scope, name, ...rest] = spec.split("/");
    const found = packages.get(`${scope}/${name}`);
    const target =
      found?.exports[rest.length > 0 ? `./${rest.join("/")}` : "."];
    if (!found || typeof target !== "string") return undefined;
    const path = normalize(posix.join(found.dir, target));
    return isFile(join(root, path)) ? path : undefined;
  };

  const load = (file: string): Node => {
    const known = nodes.get(file);
    if (known) return known;
    const edges = new Set<string>();
    const problems: string[] = [];
    if (!isFile(join(root, file)))
      problems.push(`${file}: the file does not exist`);
    else if (codeFile.test(file)) {
      const text = readFileSync(join(root, file), "utf8");
      const lineAt = (index: number) => text.slice(0, index).split("\n").length;
      /** Each specifier with the line of its first mention. */
      const specs = new Map<string, number>();
      const mention = (spec: string, index: number) => {
        if (!specs.has(spec)) specs.set(spec, lineAt(index));
      };
      for (const match of text.matchAll(statement))
        if (!match[1])
          mention(
            match[3] as string,
            (match.index as number) + match[0].lastIndexOf(match[3] as string),
          );
      for (const match of text.matchAll(literalCall))
        mention(
          (match[1] ?? match[2] ?? match[3]) as string,
          match.index as number,
        );
      for (const match of text.matchAll(computedCall))
        problems.push(
          `${file}:${lineAt(match.index as number)}: a computed import or require, ${JSON.stringify(match[0].replace(/\s+/g, " "))}, cannot be followed; name the file with a string literal`,
        );
      for (const [spec, line] of [...specs].sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      )) {
        const relative = spec.startsWith(".");
        if (!relative && !spec.startsWith("@todo/")) continue;
        const target = relative
          ? resolveRelative(file, spec)
          : resolveWorkspace(spec);
        if (target) edges.add(target);
        else
          problems.push(
            `${file}:${line}: ${relative ? "relative" : "workspace"} import "${spec}" resolves to no file`,
          );
      }
    }
    const node = { edges: [...edges].sort(), problems: problems.sort() };
    nodes.set(file, node);
    return node;
  };

  return (entry: string): Reach => {
    const known = walks.get(entry);
    if (known) return known;
    const parent = new Map<string, string | undefined>([[entry, undefined]]);
    const queue = [entry];
    const problems = new Set<string>();
    for (let at = 0; at < queue.length; at++) {
      const node = load(queue[at] as string);
      for (const problem of node.problems) problems.add(problem);
      for (const next of node.edges)
        if (!parent.has(next)) {
          parent.set(next, queue[at]);
          queue.push(next);
        }
    }
    let chain: string[] | undefined;
    if (parent.has(ENGINE_SOURCE)) {
      chain = [];
      for (let at: string | undefined = ENGINE_SOURCE; at; at = parent.get(at))
        chain.unshift(at);
    }
    const reach = { chain, problems: [...problems].sort() };
    walks.set(entry, reach);
    return reach;
  };
}
