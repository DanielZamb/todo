import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { type Capability, loadInventory } from "../ledger/inventory.ts";
import { readLedger } from "../ledger/query.ts";
import {
  assertAllowedSurfacesKey,
  isAllowedSurfacesKey,
  mergeEvidenceFiles,
  mergeEvidenceMaps,
  parseEvidenceFragment,
  serializeEvidenceMap,
} from "../scripts/m7-1/merge-evidence.ts";
import {
  BLOCKED_TRACK1_ROWS,
  buildTrack1Evidence,
  selectTrack1Rows,
} from "../scripts/m7-1/track1-evidence-builder.ts";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const ledgerEvidencePath = join(repoRoot, "harness/ledger/evidence.json");
const track1FragmentPath = join(
  repoRoot,
  "harness/scripts/m7-1/track1-evidence.json",
);

function loadBaseEvidence() {
  return parseEvidenceFragment(
    readFileSync(ledgerEvidencePath, "utf8"),
    "harness/ledger/evidence.json",
  );
}

it("enforces strict prefix ownership boundaries (allows non-server cli.* and electron.*; rejects http.*, sse.*, cli.server.*)", () => {
  expect(isAllowedSurfacesKey("cli.command.list")).toBe(true);
  expect(isAllowedSurfacesKey("cli.flag.add.direct")).toBe(true);
  expect(isAllowedSurfacesKey("electron.search.debounce")).toBe(true);

  for (const forbidden of [
    "http.operation.tasks.edit",
    "sse.event.taskcreated",
    "cli.server.status",
    "cli.server.version",
    "unknown.surface.row",
    "",
  ]) {
    expect(isAllowedSurfacesKey(forbidden)).toBe(false);
    expect(() => assertAllowedSurfacesKey(forbidden)).toThrow(
      "Refused evidence key",
    );
  }
});

it("merges deterministically, sorts keys, preserves existing candidate/server/http/sse entries, and passes readLedger", () => {
  const inventory = loadInventory();
  const base = loadBaseEvidence();
  const fragment = {
    "cli.flag.list.status": {
      rewrite: {
        scenario: "cli-list-status",
        citation: "apps/cli/test/list-input.test.ts, list --status all",
        kind: "approved-difference" as const,
        result: "green" as const,
      },
    },
    "cli.command.show": {
      rewrite: {
        scenario: "cli-show",
        citation: "apps/cli/test/task-show-prefix.test.ts, unique prefix",
        kind: "approved-difference" as const,
        result: "green" as const,
      },
    },
  };

  const summary = mergeEvidenceMaps(base, [fragment], inventory);
  expect(summary.added).toEqual(["cli.flag.list.status"]);
  expect(summary.updated).toEqual(["cli.command.show"]);
  expect(summary.unchanged).toEqual([]);
  expect(summary.json.endsWith("\n")).toBe(true);

  const parsedMerged = parseEvidenceFragment(summary.json, "merged");
  expect(Object.keys(parsedMerged)).toEqual(Object.keys(parsedMerged).sort());
  expect(parsedMerged["cli.command.show"]?.candidate).toEqual(
    base["cli.command.show"]?.candidate,
  );
  expect(parsedMerged["cli.command.show"]?.rewrite?.result).toBe("green");
  expect(
    parsedMerged["http.task-version.reads-catalog.200.tasks.item"],
  ).toEqual(base["http.task-version.reads-catalog.200.tasks.item"]);
  expect(readLedger(inventory, summary.json).length).toBe(inventory.length);
});

it("rejects forbidden prefixes, wrong kinds, mismatched scenarios, blank citations, unknown ids, and conflicting duplicates", () => {
  const inventory = loadInventory();
  const base = loadBaseEvidence();

  expect(() =>
    mergeEvidenceMaps(
      base,
      [
        {
          "http.operation.local.install": {
            rewrite: {
              scenario: "http-local",
              citation: "should be refused",
              kind: "absence",
              result: "green",
            },
          },
        },
      ],
      inventory,
    ),
  ).toThrow("Refused evidence key");

  expect(() =>
    mergeEvidenceMaps(
      base,
      [
        {
          "cli.server.status": {
            rewrite: {
              scenario: "cli-server",
              citation: "should be refused",
              kind: "differential",
              result: "green",
            },
          },
        },
      ],
      inventory,
    ),
  ).toThrow("Refused evidence key");

  expect(() =>
    mergeEvidenceMaps(
      base,
      [
        {
          "cli.command.does-not-exist": {
            rewrite: {
              scenario: "nonexistent",
              citation: "should fail unknown",
              kind: "approved-difference",
              result: "green",
            },
          },
        },
      ],
      inventory,
    ),
  ).toThrow("Unknown capability id");

  expect(() =>
    mergeEvidenceMaps(
      base,
      [
        {
          "cli.flag.list.status": {
            rewrite: {
              scenario: "wrong-scenario",
              citation: "apps/cli/test/list-input.test.ts",
              kind: "approved-difference",
              result: "green",
            },
          },
        },
      ],
      inventory,
    ),
  ).toThrow("does not prove the intended Scenario and policy");

  expect(() =>
    mergeEvidenceMaps(
      base,
      [
        {
          "cli.flag.list.status": {
            rewrite: {
              scenario: "cli-list-status",
              citation: "apps/cli/test/list-input.test.ts",
              kind: "differential",
              result: "green",
            },
          },
        },
      ],
      inventory,
    ),
  ).toThrow("does not prove the intended Scenario and policy");

  expect(() =>
    mergeEvidenceMaps(
      base,
      [
        {
          "cli.error.server_unverified": {
            rewrite: {
              scenario: "cli-error-server-unverified",
              citation: "apps/cli/src",
              kind: "approved-difference",
              result: "green",
            },
          },
        },
      ],
      inventory,
    ),
  ).toThrow("does not prove the intended Scenario and policy");

  expect(() =>
    parseEvidenceFragment(
      JSON.stringify({
        "cli.flag.list.status": {
          rewrite: {
            scenario: "cli-list-status",
            citation: "   ",
            kind: "approved-difference",
            result: "green",
          },
        },
      }),
    ),
  ).toThrow("scenario and citation must be non-empty");

  expect(() =>
    mergeEvidenceMaps(
      base,
      [
        {
          "cli.flag.list.status": {
            rewrite: {
              scenario: "cli-list-status",
              citation: "one",
              kind: "approved-difference",
              result: "green",
            },
          },
        },
        {
          "cli.flag.list.status": {
            rewrite: {
              scenario: "cli-list-status",
              citation: "two",
              kind: "approved-difference",
              result: "green",
            },
          },
        },
      ],
      inventory,
    ),
  ).toThrow("Conflicting duplicate fragment entries");
});

it("supports atomic file dry-run and write without modifying tracked evidence.json", () => {
  const scratch = join(tmpdir(), `m71-merge-${process.pid}-${Date.now()}`);
  mkdirSync(scratch, { recursive: true });
  try {
    const baseCopy = join(scratch, "evidence.json");
    const outCopy = join(scratch, "out-evidence.json");
    const origJson = serializeEvidenceMap(loadBaseEvidence());
    writeFileSync(baseCopy, origJson, "utf8");

    const dryRun = mergeEvidenceFiles({
      basePath: baseCopy,
      fragmentPaths: [track1FragmentPath],
      outPath: outCopy,
      write: false,
    });
    expect(dryRun.added.length + dryRun.updated.length).toBe(179);
    expect(() => readFileSync(outCopy, "utf8")).toThrow();

    const written = mergeEvidenceFiles({
      basePath: baseCopy,
      fragmentPaths: [track1FragmentPath],
      outPath: outCopy,
      write: true,
    });
    expect(readFileSync(outCopy, "utf8")).toBe(written.json);
    expect(readFileSync(baseCopy, "utf8")).toBe(origJson);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

it("covers 100% (182/182) of non-green rewrite-only non-server cli.*/electron.* SURFACES rows honestly", () => {
  const inventory: readonly Capability[] = loadInventory();
  const base = loadBaseEvidence();
  const track1Rows = selectTrack1Rows(inventory, base);
  expect(track1Rows).toHaveLength(182);

  const built = buildTrack1Evidence(inventory, base);
  const onDiskJson = readFileSync(track1FragmentPath, "utf8");
  expect(onDiskJson).toBe(built.json);

  const parsedFragment = parseEvidenceFragment(
    onDiskJson,
    "track1-evidence.json",
  );
  const greenIds = Object.keys(parsedFragment).sort();
  const blockedIds = Object.keys(BLOCKED_TRACK1_ROWS).sort();

  expect(greenIds).toHaveLength(179);
  expect(blockedIds).toEqual([
    "electron.native.cursor-persistence",
    "electron.native.menu-settings",
    "electron.native.tray",
  ]);
  expect(greenIds.filter((id) => blockedIds.includes(id))).toEqual([]);
  expect([...greenIds, ...blockedIds].sort()).toEqual(
    track1Rows.map((row) => row.id).sort(),
  );

  const merged = mergeEvidenceMaps(base, [parsedFragment], inventory);
  const baseGreenCount = readLedger(
    inventory,
    serializeEvidenceMap(base),
  ).filter((entry) => entry.proof === "green-rewrite").length;
  expect(merged.greenRewriteCount - baseGreenCount).toBe(179);
});
