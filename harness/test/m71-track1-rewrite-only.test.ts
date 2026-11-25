import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { loadInventory } from "../ledger/inventory.ts";
import { parseEvidenceFragment } from "../scripts/m7-1/merge-evidence.ts";
import {
  BLOCKED_TRACK1_ROWS,
  buildTrack1Evidence,
  selectTrack1Rows,
} from "../scripts/m7-1/track1-evidence-builder.ts";
import {
  assertLiveTaskVersionShape,
  assertSchemaHasOnlyLiveVersion,
  parseTrack1ProofArgs,
} from "../scripts/m7-1/track1-proof.ts";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const readRepo = (relPath: string) =>
  readFileSync(join(repoRoot, relPath), "utf8");

function walkCodeFiles(relDir: string): string[] {
  const out: string[] = [];
  const visit = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === "dist") continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) visit(full);
      else if (/\.(?:ts|tsx)$/u.test(name)) out.push(full);
    }
  };
  visit(join(repoRoot, relDir));
  return out.sort();
}

it("proves all 3 dropped legacy CLI transport error codes and /local command route are absent in rewrite sources", () => {
  const cliSources = [
    ...walkCodeFiles("apps/cli/src"),
    ...walkCodeFiles("packages/client-core/src"),
    ...walkCodeFiles("apps/server/src"),
    ...walkCodeFiles("packages/contract/src"),
  ];
  expect(cliSources.length).toBeGreaterThan(20);

  for (const file of cliSources) {
    const text = readFileSync(file, "utf8");
    expect(text, `${file} must not emit server_command_not_run`).not.toContain(
      "server_command_not_run",
    );
    expect(
      text,
      `${file} must not emit server_command_unsupported`,
    ).not.toContain("server_command_unsupported");
    expect(text, `${file} must not emit server_unverified`).not.toContain(
      "server_unverified",
    );
  }

  for (const file of [
    ...walkCodeFiles("apps/server/src"),
    ...walkCodeFiles("packages/contract/src"),
  ]) {
    const text = readFileSync(file, "utf8");
    expect(text, `${file} must not define a /local route`).not.toMatch(
      /["']\/local(?:\/command)?["']/u,
    );
  }

  const failuresTs = readRepo("packages/client-core/src/failures.ts");
  expect(failuresTs).toContain('"server_required"');
  expect(failuresTs).toContain("exitCode: 1");
  expect(failuresTs).toContain('"write_outcome_unknown"');
  expect(failuresTs).toContain(
    "The server may have applied this command. Inspect History before retrying.",
  );
});

it("verifies CLI compatibility routing flags (--direct, --require-server, config write-mode) across all 59 routed commands", () => {
  const argvTs = readRepo("apps/cli/src/argv.ts");
  expect(argvTs).toContain('direct: booleanFlag("direct")');
  expect(argvTs).toContain('requireServer: booleanFlag("require-server")');

  const programTs = readRepo("apps/cli/src/program.ts");
  expect(programTs).toContain(
    "is retained for compatibility. This command uses the Todo server.",
  );
  const serverInputTs = readRepo("apps/cli/src/server-input.ts");
  expect(serverInputTs).toContain("TODO_DB");

  const configTs = readRepo("apps/cli/src/config.ts");
  expect(configTs).toContain(
    'Schema.Literals(["automatic", "direct", "server"])',
  );
  expect(configTs).toContain(
    '"write-mode must be automatic, direct or server"',
  );

  const inventory = loadInventory();
  const track1 = selectTrack1Rows(inventory, {});
  const directCmds = track1
    .filter((r) => r.scenario === "cli-routing-direct")
    .map((r) => r.id.replace(/^cli\.flag\./u, "").replace(/\.direct$/u, ""))
    .sort();
  const requireServerCmds = track1
    .filter((r) => r.scenario === "cli-routing-require-server")
    .map((r) =>
      r.id.replace(/^cli\.flag\./u, "").replace(/\.require-server$/u, ""),
    )
    .sort();

  expect(directCmds).toHaveLength(59);
  expect(requireServerCmds).toEqual(directCmds);
});

it("verifies live CLI Task/Error shapes use single version, defaults match ADR-0011, and dependency advice wording matches ruling", () => {
  const outputShapes = readRepo("apps/cli/src/output-shapes.ts");
  expect(outputShapes).toContain("export const TaskTime15");
  expect(outputShapes).toContain("export const OperationPosition15");

  const removeShape = readRepo("apps/cli/src/remove-shape.ts");
  const removeKeysBlock = removeShape.slice(
    removeShape.indexOf("export const removeKeys"),
    removeShape.indexOf("const generated"),
  );
  expect(removeKeysBlock).toContain('"version"');
  expect(removeKeysBlock).not.toContain('"entity_version"');
  expect(removeKeysBlock).not.toContain('"row_version"');

  const historyShape = readRepo("apps/cli/src/history-shape.ts");
  expect(historyShape).toContain('"entity_version"');
  expect(historyShape).toContain('"row_version"');

  const cliServerInput = readRepo("apps/cli/src/server-input.ts");
  const clientServerOps = readRepo(
    "packages/client-core/src/managed-server/operations.ts",
  );
  expect(cliServerInput).toContain("defaultServerPort = 4311");
  expect(clientServerOps).toContain("defaultServerPort = 4311");

  const warningsTs = readRepo(
    "packages/domain/src/graph/dependency-warnings.ts",
  );
  expect(warningsTs).toContain("This Task depends on $");
  expect(warningsTs).toContain(
    "Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.",
  );

  assertLiveTaskVersionShape({ id: "t-1", version: 2 }, 2);
  expect(() =>
    assertLiveTaskVersionShape({ id: "t-1", entity_version: 1, version: 2 }),
  ).toThrow("entity_version");
  expect(() =>
    assertLiveTaskVersionShape({ id: "t-1", row_version: 2, version: 2 }),
  ).toThrow("row_version");

  assertSchemaHasOnlyLiveVersion(
    { properties: { task: { properties: { version: { type: "integer" } } } } },
    "ok",
  );
  expect(() =>
    assertSchemaHasOnlyLiveVersion(
      { properties: { row_version: { type: "integer" }, version: {} } },
      "legacy",
    ),
  ).toThrow("row_version");

  expect(
    parseTrack1ProofArgs([
      "--cli",
      "./dist/todo",
      "--server",
      "./dist/todo-server",
    ]).cliBin.endsWith("/dist/todo"),
  ).toBe(true);
});

it("verifies 4 approved-difference Electron rows and cli.command.schema JSON Schema 2020-12 discovery are implemented, and documents exact code gaps for the 3 blocked Electron native rows", () => {
  const bridgeTs = readRepo("apps/electron/desktop/bridge.ts");
  expect(bridgeTs).toContain("Due now");

  const openerTs = readRepo("apps/electron/desktop/desktop-shell-opener.ts");
  expect(openerTs).toContain('OBSIDIAN_BUNDLE_ID = "md.obsidian"');
  const shellPathsTs = readRepo("apps/electron/desktop/desktop-shell-paths.ts");
  expect(shellPathsTs).toContain("openAttachment");
  expect(shellPathsTs).toContain("revealAttachment");

  const referenceTs = readRepo("apps/cli/src/reference.ts");
  expect(referenceTs).toContain("https://json-schema.org/draft/2020-12/schema");

  const conflictMergeTs = readRepo("apps/electron/src/tasks/conflict-merge.ts");
  expect(conflictMergeTs).toContain('"rule"');

  for (const file of walkCodeFiles("apps/electron/src/search")) {
    const text = readFileSync(file, "utf8");
    expect(text, `${file} must not debounce search`).not.toContain(
      "setTimeout",
    );
  }

  for (const file of walkCodeFiles("apps/electron/desktop")) {
    const text = readFileSync(file, "utf8");
    expect(
      text,
      `desktop ${file} confirms Tray absent at 62d14683`,
    ).not.toMatch(/\bnew\s+Tray\b|\bTray\b/u);
  }
  const appMenuTs = readRepo("apps/electron/desktop/app-menu.ts");
  expect(appMenuTs).not.toContain("CommandOrControl+,");
  expect(appMenuTs).not.toContain('"Settings"');

  const mainTs = readRepo("apps/electron/desktop/main.ts");
  expect(mainTs).not.toContain("state.json");

  expect(Object.keys(BLOCKED_TRACK1_ROWS).sort()).toEqual([
    "electron.native.cursor-persistence",
    "electron.native.menu-settings",
    "electron.native.tray",
  ]);

  const liveEvidence = parseEvidenceFragment(
    readRepo("harness/ledger/evidence.json"),
    "harness/ledger/evidence.json",
  );
  expect(
    selectTrack1Rows(loadInventory(), liveEvidence).map((r) => r.id),
  ).toEqual([
    "electron.native.cursor-persistence",
    "electron.native.menu-settings",
    "electron.native.tray",
  ]);

  const built = buildTrack1Evidence();
  expect(built.totalTrack1).toBe(184);
  expect(built.verifiedCount).toBe(181);
  expect(built.blockedIds).toEqual([
    "electron.native.cursor-persistence",
    "electron.native.menu-settings",
    "electron.native.tray",
  ]);
  expect(built.fragment["electron.native.attachment-open"]?.rewrite?.kind).toBe(
    "approved-difference",
  );
  expect(built.fragment["cli.command.schema"]?.rewrite?.kind).toBe(
    "approved-difference",
  );
});

it("enforces ADR-0010, port-free isolation safety, line budgets (< 600), zero machine paths, and valid citations across M7-1 Track 1 artifacts", () => {
  const m71CodeFiles = [
    "harness/scripts/m7-1/merge-evidence.ts",
    "harness/scripts/m7-1/track1-evidence-builder.ts",
    "harness/scripts/m7-1/track1-proof.ts",
    "harness/test/m71-merge-evidence.test.ts",
    "harness/test/m71-track1-rewrite-only.test.ts",
  ];
  const workspacePrefix = `${"@todo"}/`;
  const importSpecRe = /(?:from|import)\s*["']([^"']+)["']/gu;
  for (const rel of m71CodeFiles) {
    const text = readRepo(rel);
    expect(text.split("\n").length, `${rel} must be < 600 lines`).toBeLessThan(
      600,
    );
    expect(text, `${rel} must not contain machine paths`).not.toMatch(
      /\/(?:Users|home)\//u,
    );
    for (const match of text.matchAll(importSpecRe)) {
      const spec = match[1] ?? "";
      expect(
        spec.startsWith(workspacePrefix),
        `${rel} imports workspace package ${spec}`,
      ).toBe(false);
      expect(
        spec.includes("isolation"),
        `${rel} must not import isolation module ${spec}`,
      ).toBe(false);
      if (rel.startsWith("harness/test/")) {
        expect(
          spec.startsWith("../src/"),
          `${rel} must not import ../src/ (${spec}) to keep leased.json clean`,
        ).toBe(false);
      }
    }
  }

  const docText = readRepo("docs/units/M7-1-track1.md");
  expect(docText).not.toMatch(/\/(?:Users|home)\//u);

  const built = buildTrack1Evidence();
  const pathPattern =
    /\b(?:docs|apps|packages|harness)\/[a-zA-Z0-9._/-]+(?:\.(?:tsx|ts|md|json|tsv)|\/src\b)/gu;
  const citedPaths = new Set<string>();
  for (const entry of Object.values(built.fragment)) {
    const citation = entry.rewrite?.citation ?? "";
    expect(citation).not.toMatch(/\/(?:Users|home)\//u);
    for (const match of citation.matchAll(pathPattern)) {
      citedPaths.add(match[0]);
    }
  }
  expect(citedPaths.size).toBeGreaterThan(20);
  for (const relPath of citedPaths) {
    expect(
      existsSync(join(repoRoot, relPath)),
      `Cited path missing at repo root: ${relPath}`,
    ).toBe(true);
  }
});
