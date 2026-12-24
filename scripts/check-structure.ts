import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { bypassRule, bypassViolations } from "./bypass-rule.ts";
import {
  homeIsolationRule,
  homeIsolationViolations,
} from "./home-isolation-rule.ts";
import { ownerFolderRule, ownerFolderViolations } from "./owner-folder-rule.ts";
import {
  domainRuntimePurityRule,
  domainRuntimePurityViolations,
  grabBagFilenameRule,
  grabBagFilenameViolations,
  queryReadOnlyRule,
  queryReadOnlyViolations,
  sqliteBoundaryRule,
  sqliteBoundaryViolations,
} from "./platform-structure-rule.ts";
import {
  profilerLayeringRule,
  profilerLayeringViolations,
} from "./profiler-layering-rule.ts";
import {
  cliClientCoreRule,
  cliClientCoreViolations,
  clientCoreHeadlessRule,
  clientCoreHeadlessViolations,
  rendererSandboxBoundaryRule,
  rendererSandboxBoundaryViolations,
  surfacesAcyclicRule,
  surfacesAcyclicViolations,
} from "./surfaces-structure-rule.ts";

const root = resolve(process.argv[2] ?? join(import.meta.dirname, ".."));

type Rule = { readonly id: string; readonly text: string };
const failures: Array<string> = [];
const fail = (rule: Rule, detail: string) =>
  failures.push(`${rule.id} ${rule.text}: ${detail}`);

// ADR-0001: RRULE and Temporal evaluate calendar values without I/O.
const PURE_DEPENDENCIES = new Set([
  "effect",
  "rrule-temporal",
  "temporal-polyfill",
]);
const STORE_IMPORTERS = new Set(["apps/server"]);
// ADR-0009: the profiler's server-side recorder keeps its own SQLite file.
const PROFILER_RECORDER = "packages/profiler/src/recorder/";
const CLIENTS = ["apps/cli", "apps/electron", "packages/client-core"];

const domainIsPure: Rule = {
  id: "ADR-0001",
  text: "packages/domain depends only on pure libraries",
};
const onlyServerOpensSqlite: Rule = {
  id: "ADR-0002",
  text: "only the server side imports @todo/store or bun:sqlite",
};
const clientsUseClientCore: Rule = {
  id: "ADR-0017",
  text: "clients never import @todo/store, @todo/sync, the profiler recorder or bun:sqlite",
};
const serverTestsUseClientCore: Rule = {
  id: "ADR-0017",
  text: "apps/server may import @todo/client-core only in apps/server/test",
};
const harnessIsDetached: Rule = {
  id: "ADR-0010",
  text: "harness imports no app code",
};
const noMachinePaths: Rule = {
  id: "AGENTS.md",
  text: "no absolute machine paths in tracked files",
};
const ledgerSourceAudit: Rule = {
  id: "P2 fe5ccfa7",
  text: "pnpm check runs the Ledger source audit against its committed snapshot",
};

const sourceFiles = (dir: string): Array<string> => {
  const out: Array<string> = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      if (name === "node_modules" || name === "dist" || name.startsWith("."))
        continue;
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|mts|cts|js|mjs)$/.test(name)) out.push(p);
    }
  };
  walk(dir);
  return out;
};

const importsOf = (file: string): Array<string> => {
  const text = readFileSync(file, "utf8");
  const found: Array<string> = [];
  const pattern =
    /(?:import|export)\s[^"'`]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']|require\(\s*["']([^"']+)["']\s*\)/g;
  for (const m of text.matchAll(pattern)) {
    const spec = m[1] ?? m[2] ?? m[3] ?? m[4];
    if (spec) found.push(spec);
  }
  return found;
};

const workspaces = ["packages", "apps"].flatMap((group) =>
  readdirSync(join(root, group))
    .filter((name) => statSync(join(root, group, name)).isDirectory())
    .map((name) => `${group}/${name}`),
);

const domainManifest = JSON.parse(
  readFileSync(join(root, "packages/domain/package.json"), "utf8"),
) as { dependencies?: Record<string, string> };
for (const dep of Object.keys(domainManifest.dependencies ?? {}))
  if (!PURE_DEPENDENCIES.has(dep)) fail(domainIsPure, `depends on ${dep}`);

for (const ws of workspaces) {
  const src = join(root, ws, "src");
  let files: Array<string> = [];
  try {
    files = sourceFiles(src);
  } catch {
    continue;
  }
  for (const file of files) {
    if (
      ws === "packages/domain" &&
      /\bBun\s*\.\s*password\b/.test(readFileSync(file, "utf8"))
    )
      fail(domainIsPure, `${relative(root, file)} uses Bun.password`);
    for (const spec of importsOf(file)) {
      const where = relative(root, file).replaceAll("\\", "/");
      const isStorePackage =
        spec === "@todo/store" || spec.startsWith("@todo/store/");
      const isSqlite = spec === "bun:sqlite";
      const touchesStore = isStorePackage || isSqlite;
      const serverOnly =
        touchesStore ||
        spec === "@todo/sync" ||
        spec.startsWith("@todo/profiler/recorder");
      if (CLIENTS.includes(ws) && serverOnly)
        fail(clientsUseClientCore, `${where} imports ${spec}`);
      else if (
        isSqlite &&
        ws !== "packages/store" &&
        !where.startsWith(PROFILER_RECORDER)
      )
        fail(onlyServerOpensSqlite, `${where} imports ${spec}`);
      else if (
        isStorePackage &&
        !STORE_IMPORTERS.has(ws) &&
        ws !== "packages/store"
      )
        fail(onlyServerOpensSqlite, `${where} imports ${spec}`);
      if (
        ws === "packages/domain" &&
        (/^(bun:|node:)/.test(spec) || spec === "crypto" || spec === "bun")
      )
        fail(domainIsPure, `${where} imports ${spec}`);
    }
  }
}

const serverRoot = join(root, "apps", "server");
const serverTests = join(serverRoot, "test") + sep;
for (const file of sourceFiles(serverRoot)) {
  if (file.startsWith(serverTests)) continue;
  for (const spec of importsOf(file)) {
    if (spec === "@todo/client-core" || spec.startsWith("@todo/client-core/"))
      fail(
        serverTestsUseClientCore,
        `${relative(root, file).replaceAll("\\", "/")} imports ${spec}`,
      );
  }
}

const harnessRoot = join(root, "harness");
for (const file of sourceFiles(harnessRoot)) {
  for (const spec of importsOf(file)) {
    const where = relative(root, file);
    if (spec.startsWith("@todo/"))
      fail(harnessIsDetached, `${where} imports ${spec}`);
    if (spec.startsWith(".")) {
      const target = resolve(join(file, ".."), spec);
      if (!target.startsWith(harnessRoot + sep))
        fail(harnessIsDetached, `${where} imports ${spec}`);
    }
  }
}

const tracked = Bun.spawnSync(["git", "ls-files", "-z"], { cwd: root })
  .stdout.toString()
  .split("\0")
  .filter(Boolean);
const machinePath = /\/Users\/[A-Za-z0-9._-]+\/|\/home\/[A-Za-z0-9._-]+\//;
const trackedText: Array<{ path: string; text: string }> = [];
for (const path of tracked) {
  if (/\.(png|jpg|jpeg|gif|ico|woff2?|lock|svg)$/.test(path)) continue;
  if (path === "pnpm-lock.yaml" || path === "scripts/check-structure.ts")
    continue;
  let text: string;
  try {
    text = readFileSync(join(root, path), "utf8");
  } catch {
    continue;
  }
  if (machinePath.test(text)) fail(noMachinePaths, path);
  trackedText.push({ path, text });
}

// M6-6: the macOS-password bypass exists only in the test-only probe build; its marker never appears in shipped source.
for (const path of bypassViolations(trackedText)) fail(bypassRule, path);

// P1 ba1339c6: no tracked code names the owner's real-home Todo folders outside the five sites (STANDING-ORDERS section 4).
for (const violation of ownerFolderViolations(trackedText))
  fail(ownerFolderRule, violation);

// A child process that a test starts must not find the owner's real home on Windows either.
for (const violation of homeIsolationViolations(trackedText))
  fail(homeIsolationRule, violation);

// M6-8 8b: the contract imports the profiler's schemas, so the profiler never imports the contract back.
for (const violation of profilerLayeringViolations(trackedText))
  fail(profilerLayeringRule, violation);

// M7-6: PLATFORM mechanical boundaries, naming cohesion, read-only queries, and pure domain.
for (const violation of sqliteBoundaryViolations(trackedText))
  fail(sqliteBoundaryRule, violation);
for (const violation of grabBagFilenameViolations(trackedText))
  fail(grabBagFilenameRule, violation);
for (const violation of queryReadOnlyViolations(trackedText))
  fail(queryReadOnlyRule, violation);
for (const violation of domainRuntimePurityViolations(trackedText))
  fail(domainRuntimePurityRule, violation);

// M7-6: SURFACES mechanical boundaries (client-core headless, renderer sandbox, CLI delegation, acyclic runtime graph).
for (const violation of clientCoreHeadlessViolations(trackedText))
  fail(clientCoreHeadlessRule, violation);
for (const violation of rendererSandboxBoundaryViolations(trackedText))
  fail(rendererSandboxBoundaryRule, violation);
for (const violation of cliClientCoreViolations(trackedText))
  fail(cliClientCoreRule, violation);
for (const violation of surfacesAcyclicViolations(trackedText))
  fail(surfacesAcyclicRule, violation);

// P2 fe5ccfa7: the audit of the Ledger against candidate 15's source facts is a harness test over a committed
// snapshot, so every `pnpm check` and gate runs it. Deleting the test or its call must not pass silently.
for (const [file, needles] of [
  [
    "harness/test/ledger-source-snapshot.test.ts",
    ["auditAgainstSnapshot(", "parseSnapshot(readFileSync(snapshotFile"],
  ],
  ["harness/ledger/source-facts.snapshot.tsv", ["# sha256\t"]],
] as const) {
  let text = "";
  try {
    text = readFileSync(join(root, file), "utf8");
  } catch {
    fail(ledgerSourceAudit, `${file} is missing`);
    continue;
  }
  for (const needle of needles)
    if (!text.includes(needle))
      fail(ledgerSourceAudit, `${file} no longer holds ${needle}`);
}

if (failures.length > 0) {
  for (const f of failures) console.error(f);
  console.error(`check-structure: ${failures.length} violation(s)`);
  process.exit(1);
}
console.log(
  `check-structure ok: ${workspaces.length} workspaces, harness, ${tracked.length} tracked files`,
);
