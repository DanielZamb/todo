import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { ENGINE_SIDECAR, ENGINE_SOURCE, engineReach } from "./engine-reach.ts";
import { scanEnvReads } from "./env-scan.ts";
import { verifyFixture } from "./fixture.ts";
import { checkHostFiles } from "./host-files.ts";
import {
  type Build,
  isIsolation,
  MANIFEST_PATH,
  type Manifest,
} from "./manifest.ts";

const codeFile = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
/** Tracked paths carry forward slashes on every system. */
const { dirname, normalize } = posix;
const relativeImport = /(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g;

/** Tracked source files under the manifest's roots that mention `skipIf` or `runIf`. */
export function gatedFiles(root: string, roots: ReadonlyArray<string>) {
  const grep = spawnSync(
    "git",
    ["grep", "-l", "-E", "skipIf|runIf", "--", ...roots],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  if (grep.status !== 0 && grep.status !== 1)
    throw new Error(`git grep exited ${grep.status}: ${grep.stderr}`);
  return grep.stdout
    .split("\n")
    .filter((file) => file !== "" && codeFile.test(file))
    .sort();
}

const testTree = (file: string) => {
  const at = file.indexOf("/test/");
  return at < 0 ? dirname(file) : file.slice(0, at + "/test/".length);
};

function resolveImport(root: string, from: string, spec: string) {
  const base = normalize(posix.join(dirname(from), spec));
  for (const candidate of [
    base,
    base.replace(/\.js$/, ".ts"),
    `${base}.ts`,
    posix.join(base, "index.ts"),
  ])
    if (existsSync(join(root, candidate)) && codeFile.test(candidate))
      return candidate;
  return undefined;
}

/** The file and every file it imports by a relative path inside its package's test tree. */
export function importClosure(root: string, file: string) {
  const tree = testTree(file);
  const seen = new Set<string>();
  const pending = [file];
  while (pending.length > 0) {
    const next = pending.pop() as string;
    if (seen.has(next)) continue;
    seen.add(next);
    const text = readFileSync(join(root, next), "utf8");
    for (const match of text.matchAll(relativeImport)) {
      const target = resolveImport(root, next, match[1] as string);
      if (target?.startsWith(tree) && !seen.has(target)) pending.push(target);
    }
  }
  return [...seen].sort();
}

/**
 * The source file a build compiles: a compile build's own source, or the entry
 * its package script passes to `scripts/compile.ts`. Other builds compile nothing.
 */
function compiledEntry(root: string, build: Build) {
  if (build.kind === "compile") return build.source;
  if (build.kind !== "package-script") return undefined;
  const file = join(root, build.package, "package.json");
  if (!existsSync(file)) return undefined;
  const scripts = (JSON.parse(readFileSync(file, "utf8")).scripts ??
    {}) as Record<string, string>;
  const compile = /scripts\/compile\.ts\s+(\S+)/.exec(
    scripts[build.script] ?? "",
  );
  return compile
    ? normalize(posix.join(build.package, compile[1] as string))
    : undefined;
}

export type FileReads = {
  readonly names: ReadonlyArray<string>;
  readonly dynamic: ReadonlyArray<string>;
};

export function readsOf(root: string, file: string): FileReads {
  const names = new Set<string>();
  const dynamic: string[] = [];
  for (const member of importClosure(root, file)) {
    const reads = scanEnvReads(readFileSync(join(root, member), "utf8"));
    for (const name of reads.names) names.add(name);
    for (const read of reads.dynamic) dynamic.push(`${member}: ${read}`);
  }
  return { names: [...names].sort(), dynamic };
}

/**
 * Every way the manifest and the tree can disagree. Each line names the rule,
 * the file and the variable, so a gate failure says what to change.
 */
export function checkManifest(root: string, manifest: Manifest) {
  const failures: string[] = [];
  const fail = (rule: string, detail: string) =>
    failures.push(`manifest ${rule}: ${detail}`);

  const gated = gatedFiles(root, manifest.roots);
  const hostFiles = manifest.host.files;
  const derived = gated.filter((file) => !hostFiles.includes(file));
  for (const detail of checkHostFiles(root, manifest, gated, (file) =>
    readsOf(root, file),
  ))
    fail("host", detail);
  for (const file of derived)
    if (!(file in manifest.files))
      fail(
        "file-list",
        `${file} uses skipIf or runIf and is not in ${MANIFEST_PATH}: map it under files, or under host.files when only the operating system decides`,
      );
  const ids = new Map<string, string>();
  for (const [file, entry] of Object.entries(manifest.files)) {
    if (!existsSync(join(root, file)))
      fail(
        "file-missing",
        `${MANIFEST_PATH} names ${file}, which does not exist`,
      );
    else if (!derived.includes(file))
      fail(
        "file-not-gated",
        `${MANIFEST_PATH} names ${file}, which no longer uses skipIf or runIf`,
      );
    const other = ids.get(entry.id);
    if (other) fail("file-id", `${file} and ${other} share id ${entry.id}`);
    ids.set(entry.id, file);
    if (entry.companion && !(entry.companion in manifest.companions))
      fail("companion", `${file} names unknown companion ${entry.companion}`);
  }

  for (const [name, source] of Object.entries(manifest.env)) {
    if ("build" in source) {
      const build = manifest.builds[source.build];
      if (!build)
        fail("env-build", `${name} maps to unknown build ${source.build}`);
      else if ("output" in source && source.output !== undefined) {
        const outputs = build.kind === "package-script" ? build.outputs : [];
        if (!outputs.includes(source.output))
          fail(
            "env-build",
            `${name} wants ${source.output}, which build ${source.build} does not produce`,
          );
      }
    }
    if ("binDir" in source && source.requires) {
      const produced = new Set<string>();
      for (const build of Object.values(manifest.builds)) {
        if (build.kind === "compile") produced.add(build.output);
        if (build.kind === "package-script")
          for (const output of build.outputs) produced.add(output);
      }
      for (const required of source.requires)
        if (!produced.has(required))
          fail(
            "bin-requires",
            `${name} needs ${required} in the bin directory, and no build produces it`,
          );
    }
    if ("companion" in source && !(source.companion in manifest.companions))
      fail(
        "env-companion",
        `${name} maps to unknown companion ${source.companion}`,
      );
  }
  for (const [name, companion] of Object.entries(manifest.companions)) {
    const build = manifest.builds[companion.build];
    if (build?.kind !== "compile")
      fail(
        "companion",
        `companion ${name} needs a compile build, not ${companion.build}`,
      );
  }

  // A binary whose imports reach engine.ts opens the Engine sidecar from beside
  // itself, so every variable that names it must require the sidecar. This is
  // what lets a subset run, and the build order, find it.
  const engineFile = join(root, ENGINE_SOURCE);
  if (
    !existsSync(engineFile) ||
    !readFileSync(engineFile, "utf8").includes(ENGINE_SIDECAR)
  )
    fail(
      "sidecar",
      `${ENGINE_SOURCE} no longer names ${ENGINE_SIDECAR}; update scripts/packaged/engine-reach.ts`,
    );
  const reach = engineReach(root);
  const unfollowed = new Set<string>();
  for (const [name, source] of Object.entries(manifest.env)) {
    if (!("build" in source)) continue;
    const build = manifest.builds[source.build];
    const entry = build && compiledEntry(root, build);
    if (!entry) continue;
    const reached = reach(entry);
    for (const problem of reached.problems) unfollowed.add(problem);
    const required = "binDir" in source ? (source.requires ?? []) : [];
    if (reached.chain && !required.includes(ENGINE_SIDECAR))
      fail(
        "sidecar",
        `${name} runs build ${source.build}, which loads ${ENGINE_SIDECAR} from beside its binary (${reached.chain.join(" -> ")}), and ${MANIFEST_PATH} does not require it; add "binDir": true, "requires": ["${ENGINE_SIDECAR}"]`,
      );
  }
  for (const problem of [...unfollowed].sort()) fail("engine-reach", problem);

  const read = new Set<string>();
  for (const file of derived) {
    const entry = manifest.files[file];
    if (!existsSync(join(root, file))) continue;
    const reads = readsOf(root, file);
    for (const dynamic of reads.dynamic)
      fail(
        "read-dynamic",
        `${file} reads an environment variable by computed name (${dynamic})`,
      );
    for (const name of reads.names) {
      read.add(name);
      if (manifest.ambient.includes(name)) continue;
      if (!(name in manifest.env))
        fail(
          "var-unmapped",
          `${file} reads ${name}, which ${MANIFEST_PATH} does not map`,
        );
    }
    if (!entry) continue;
    const isolated = reads.names.some((name) => {
      const source = manifest.env[name];
      return source !== undefined && isIsolation(source);
    });
    const expected = isolated ? "inner" : "outer";
    if (entry.mode !== expected)
      fail(
        "mode",
        `${file} is ${entry.mode} but ${isolated ? "reads an isolation variable" : "reads none"}, so it must be ${expected}`,
      );
    if (entry.companion) {
      const wanted = Object.entries(manifest.env).filter(
        ([, source]) =>
          "companion" in source && source.companion === entry.companion,
      );
      for (const [name] of wanted)
        if (!reads.names.includes(name))
          fail(
            "companion",
            `${file} has companion ${entry.companion} but does not read ${name}`,
          );
    }
  }
  for (const name of Object.keys(manifest.env))
    if (!read.has(name))
      fail(
        "var-stale",
        `${MANIFEST_PATH} maps ${name}, which no gated file reads`,
      );

  const writers = new Map<string, string>();
  for (const [id, build] of Object.entries(manifest.builds)) {
    const names =
      build.kind === "package-script"
        ? build.outputs
        : build.kind === "compile"
          ? [build.output]
          : [];
    for (const name of names) {
      const other = writers.get(name);
      if (other)
        fail("output-clash", `builds ${other} and ${id} both write ${name}`);
      writers.set(name, id);
    }
  }

  const used = new Set<string>();
  for (const source of Object.values(manifest.env))
    if ("build" in source) used.add(source.build);
  for (const companion of Object.values(manifest.companions))
    used.add(companion.build);
  for (const [id, build] of Object.entries(manifest.builds)) {
    if (!used.has(id) && !(build.kind === "package-script" && build.smoke))
      fail("build-unused", `build ${id} feeds no variable`);
    if (build.kind === "compile" && !existsSync(join(root, build.source)))
      fail("build-source", `build ${id} source ${build.source} does not exist`);
    if (
      build.kind === "package-script" &&
      !existsSync(join(root, build.package, "package.json"))
    )
      fail(
        "build-source",
        `build ${id} package ${build.package} does not exist`,
      );
    if (build.kind === "fixture")
      for (const detail of verifyFixture(
        root,
        build.directory,
        build.provenance,
      ))
        fail("fixture", `${id}: ${detail}`);
  }
  return failures;
}
