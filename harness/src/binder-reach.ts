import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";

// Which harness test files reach a binder of port 14310, by what they use and not by what they import (P1 13717444).
//
// The only code that binds 14310 is `isolation-controls.mjs`, which `prepareIsolation` (harness/src/isolation.ts) names in the
// command it builds; `proveIsolation`, and the scripts that build the command themselves, all call it. A file reaches a binder
// when, following only the imports it actually uses, it uses one of those names. A re-export is followed to the module that
// defines the name, so a test that takes one helper from a barrel does not reach everything the barrel exports. (By module
// closure, where every import counts, 39 of 94 test files reach a caller; by name closure, 9 do.)
//
// The reading is by regular expressions, because the installed TypeScript has no JavaScript API. It over-approximates inside a
// module (every name a module uses counts for each of its exports) and it does not see a child run by a computed path. It is
// the early, named warning. The port trap (harness/test/support/port-trap.ts) is the guard that does not depend on this reading.
export type Tree = ReadonlyMap<string, string>;
export type Seed = { readonly module: string; readonly name: string };

export const binderSeeds: readonly Seed[] = [
  { module: "harness/src/isolation.ts", name: "proveIsolation" },
  { module: "harness/src/isolation.ts", name: "prepareIsolation" },
];

export const isHarnessTest = (path: string) =>
  /^harness\/test\/[^/]+\.test\.ts$/u.test(path);

type Module = {
  readonly imports: Map<string, { from: string; name: string }>;
  readonly reexports: { from: string; exported: string; original: string }[];
  readonly stars: string[];
  readonly dynamic: string[];
  readonly used: Set<string>;
};

const comments = /\/\*[\s\S]*?\*\//gu;
const lineComments = /(^|[^:"'`\\])\/\/.*$/gmu;
const strings = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/gu;

function resolveSpec(tree: Tree, from: string, spec: string) {
  if (!spec.startsWith(".")) return undefined;
  const base = posix.normalize(posix.join(posix.dirname(from), spec));
  return [base, `${base}.ts`, `${base}.mjs`, posix.join(base, "index.ts")].find(
    (candidate) => tree.has(candidate),
  );
}

const names = (list: string) =>
  list
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "" && !part.startsWith("type "))
    .map((part) => {
      const [original = "", alias] = part.split(/\s+as\s+/u);
      return { original, local: alias ?? original };
    });

function parse(tree: Tree, path: string, source: string): Module {
  const text = source.replace(comments, "").replace(lineComments, "$1");
  const module: Module = {
    imports: new Map(),
    reexports: [],
    stars: [],
    dynamic: [],
    used: new Set(),
  };
  let rest = text;
  for (const match of text.matchAll(
    /^[ \t]*import\s+(type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["'];?/gmu,
  )) {
    rest = rest.replace(match[0], " ");
    const from = resolveSpec(tree, path, match[3] ?? "");
    if (!from || match[1]) continue;
    const clause = (match[2] ?? "").trim();
    const braces = /\{([\s\S]*)\}/u.exec(clause);
    const head = clause
      .replace(/\{[\s\S]*\}/u, "")
      .replace(/,\s*$/u, "")
      .trim();
    if (head.startsWith("* as "))
      module.imports.set(head.slice(5).trim(), { from, name: "*" });
    else if (head) module.imports.set(head, { from, name: "default" });
    if (braces)
      for (const { original, local } of names(braces[1] ?? ""))
        module.imports.set(local, { from, name: original });
  }
  for (const match of text.matchAll(
    /^[ \t]*export\s+(type\s+)?\{([\s\S]*?)\}\s+from\s+["']([^"']+)["'];?/gmu,
  )) {
    rest = rest.replace(match[0], " ");
    const from = resolveSpec(tree, path, match[3] ?? "");
    if (!from || match[1]) continue;
    for (const { original, local } of names(match[2] ?? ""))
      module.reexports.push({ from, exported: local, original });
  }
  for (const match of text.matchAll(
    /^[ \t]*export\s+\*\s+from\s+["']([^"']+)["']/gmu,
  )) {
    const from = resolveSpec(tree, path, match[1] ?? "");
    if (from) module.stars.push(from);
  }
  for (const match of text.matchAll(/import\(\s*["']([^"']+)["']\s*\)/gu)) {
    const from = resolveSpec(tree, path, match[1] ?? "");
    if (from) module.dynamic.push(from);
  }
  for (const match of rest
    .replace(strings, '""')
    .matchAll(/[A-Za-z_$][\w$]*/gu))
    module.used.add(match[0]);
  return module;
}

/**
 * For each test file, among those the tree names, that reaches a seed: the shortest chain of modules from the test to the one that
 * uses the seed name, then the seed itself. Following only the imports a file uses, a re-export to the module that defines the
 * name, a namespace or default import as the whole module, and a dynamic `import("…")` literal.
 */
export function binderChains(
  tree: Tree,
  seeds: readonly Seed[] = binderSeeds,
  isTest: (path: string) => boolean = isHarnessTest,
): Map<string, string[]> {
  const modules = new Map<string, Module>();
  for (const [path, source] of tree)
    modules.set(path, parse(tree, path, source));

  const definer = (
    path: string,
    name: string,
    seen = new Set<string>(),
  ): string => {
    const key = `${path}:${name}`;
    if (seen.has(key)) return path;
    seen.add(key);
    const module = modules.get(path);
    if (!module) return path;
    const named = module.reexports.find((entry) => entry.exported === name);
    if (named) return definer(named.from, named.original, seen);
    for (const star of module.stars) {
      const found = definer(star, name, seen);
      if (found !== star || modules.get(star)?.used.has(name)) return found;
    }
    return path;
  };
  const edges = (path: string) => {
    const module = modules.get(path);
    const out = new Set<string>();
    if (!module) return out;
    for (const [local, source] of module.imports)
      if (module.used.has(local))
        out.add(
          source.name === "*" || source.name === "default"
            ? source.from
            : definer(source.from, source.name),
        );
    for (const target of module.dynamic) out.add(target);
    return out;
  };
  // The seed a module uses by name from the seed's own module, if any.
  const seedUsed = (path: string) => {
    const module = modules.get(path);
    if (!module) return undefined;
    return seeds.find(
      (seed) =>
        path !== seed.module &&
        [...module.imports].some(
          ([local, source]) =>
            source.from === seed.module &&
            (source.name === seed.name || source.name === "*") &&
            module.used.has(local),
        ),
    );
  };
  const chains = new Map<string, string[]>();
  for (const test of [...tree.keys()].filter(isTest).sort()) {
    const parent = new Map<string, string | undefined>([[test, undefined]]);
    const queue = [test];
    for (let index = 0; index < queue.length; index += 1) {
      const next = queue[index] as string;
      const seed = seedUsed(next);
      if (seed) {
        const chain: string[] = [`${seed.module}#${seed.name}`];
        for (
          let step: string | undefined = next;
          step !== undefined;
          step = parent.get(step)
        )
          chain.unshift(step);
        chains.set(test, chain);
        break;
      }
      for (const target of edges(next))
        if (!parent.has(target)) {
          parent.set(target, next);
          queue.push(target);
        }
    }
  }
  return chains;
}

export const testsReachingBinders = (
  tree: Tree,
  seeds?: readonly Seed[],
  isTest?: (path: string) => boolean,
) => [...binderChains(tree, seeds, isTest).keys()];

/**
 * The checked-in list of test files that need the 14310 lease (harness/test/support/leased.json), as text: each file with the chain
 * that reaches a binder, relative to the harness. `bun harness/scripts/port-free-leased.ts --write` writes it.
 */
export function renderLeased(
  chains: ReadonlyMap<string, readonly string[]>,
): string {
  const harness = (path: string) => path.replace(/^harness\//u, "");
  const leased = Object.fromEntries(
    [...chains].map(([test, chain]) => [
      harness(test),
      chain.map(harness).join(" -> "),
    ]),
  );
  return `${JSON.stringify(
    {
      about:
        "Test files that reach harness/src/isolation.ts#proveIsolation or #prepareIsolation, which run the isolation controls that listen on 14310. They run only under the 14310 lease. Generated: bun harness/scripts/port-free-leased.ts --write",
      leased,
    },
    null,
    2,
  )}\n`;
}

/** The harness's own sources, scripts and tests, as repository-relative paths and text. */
export function readTree(
  repository: string,
  directories: readonly string[] = [
    "harness/src",
    "harness/scripts",
    "harness/test",
  ],
): Tree {
  const tree = new Map<string, string>();
  const walk = (directory: string) => {
    for (const name of readdirSync(join(repository, directory))) {
      if (name === "node_modules") continue;
      const path = posix.join(directory, name);
      if (statSync(join(repository, path)).isDirectory()) walk(path);
      else if (/\.(ts|mjs)$/u.test(name) && !name.endsWith(".d.mts"))
        tree.set(path, readFileSync(join(repository, path), "utf8"));
    }
  };
  for (const directory of directories)
    if (existsSync(join(repository, directory))) walk(directory);
  return tree;
}

/** Every file under the harness that vitest's default include would have run: used to prove none is left out of the projects. */
export function testFiles(repository: string): string[] {
  const found: string[] = [];
  const walk = (directory: string) => {
    for (const name of readdirSync(join(repository, directory))) {
      if (name === "node_modules") continue;
      const path = posix.join(directory, name);
      if (statSync(join(repository, path)).isDirectory()) walk(path);
      else if (/\.(test|spec)\.[cm]?[jt]sx?$/u.test(name)) found.push(path);
    }
  };
  walk("harness");
  return found.sort();
}
