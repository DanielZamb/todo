import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import {
  type Evidence,
  loadInventory,
  withEvidence,
} from "../ledger/inventory.ts";
import { readLedger } from "../ledger/query.ts";
import {
  BATCH4_COHORT_COUNTS,
  BATCH4_DECISION_ID,
  BATCH4_RECEIPT_SPECS,
  BATCH4_REWRITE_ONLY_IDS,
  buildBatch4RowReceipts,
  M48_COMPACT_PNG_SHA256,
  M48_WIDE_PNG_SHA256,
  M72_REPORT_SHA256,
  TRACK3_LIVE_REPORT_SHA256,
  WAVE7_NATIVE_EXCLUDED_IDS,
} from "../scripts/electron/m7-1-track3/bucket-rewrite-only-receipts.ts";
import {
  buildBatch4EvidenceFragment,
  DEFAULT_BATCH4_FRAGMENT_PATH,
  parseBatch4CliArgs,
  runBatch4Cli,
} from "../scripts/electron/m7-1-track3/build-batch4-fragment.ts";
import {
  BUCKET_C_LACKING_TEST_GAPS,
  buildTrack3EvidenceFragment,
  formatTrack3EvidenceJson,
} from "../scripts/electron/m7-1-track3/evidence.ts";
import {
  BUCKET_C_IMPLEMENTED_NATIVE,
  BUCKET_C_WAVE7_UNIMPLEMENTED,
  TRACK3_PARTITION,
} from "../scripts/electron/m7-1-track3/partition.ts";
import {
  mergeEvidenceMaps,
  parseEvidenceFragment,
} from "../scripts/m7-1/merge-evidence.ts";
import { BLOCKED_TRACK1_ROWS } from "../scripts/m7-1/track1-evidence-builder.ts";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const ledgerEvidencePath = join(repoRoot, "harness/ledger/evidence.json");
const bucketAPairedPath = join(
  repoRoot,
  "harness/scripts/electron/m7-1-track3/bucket-a-paired-evidence.json",
);
const ALL_ROWS = loadInventory();
const ELECTRON_ROWS = ALL_ROWS.filter((row) => row.surface === "electron");

describe("M7-1 Track 3 Batch #4 117-row rewrite-only fragment (port-free)", () => {
  it("matches exact set TRACK3_PARTITION \\ (10 Bucket A paired U 19 Bucket C) with zero Wave 7 107ff633 native overlap", () => {
    const bucketAPaired = JSON.parse(
      readFileSync(bucketAPairedPath, "utf8"),
    ) as Record<string, Evidence>;
    const bucketAPairedIds = Object.keys(bucketAPaired).sort();
    expect(bucketAPairedIds).toHaveLength(10);

    const bucketCIds = [
      ...BUCKET_C_IMPLEMENTED_NATIVE,
      ...BUCKET_C_WAVE7_UNIMPLEMENTED,
    ].sort();
    expect(bucketCIds).toHaveLength(19);
    expect(
      TRACK3_PARTITION.filter((entry) => entry.bucket === "C")
        .map((entry) => entry.id)
        .sort(),
    ).toEqual(bucketCIds);

    const excludedFromBatch4 = new Set([...bucketAPairedIds, ...bucketCIds]);
    const expected117 = TRACK3_PARTITION.map((entry) => entry.id)
      .filter((id) => !excludedFromBatch4.has(id))
      .sort();

    expect(expected117).toHaveLength(117);
    expect(new Set(BATCH4_REWRITE_ONLY_IDS).size).toBe(117);
    expect(BATCH4_REWRITE_ONLY_IDS).toEqual(expected117);
    expect(BATCH4_COHORT_COUNTS).toEqual({
      m48History: 1,
      m78RewriteOnly: 1,
      m69Wave2: 51,
      bucketBLive: 64,
      total: 117,
    });

    const cohortTotals = {
      m48History: BATCH4_RECEIPT_SPECS.filter(
        (spec) => spec.cohort === "m48-history",
      ).length,
      m78RewriteOnly: BATCH4_RECEIPT_SPECS.filter(
        (spec) => spec.cohort === "m78-rewrite-only",
      ).length,
      m69Wave2: BATCH4_RECEIPT_SPECS.filter(
        (spec) => spec.cohort === "m69-wave2",
      ).length,
      bucketBLive: BATCH4_RECEIPT_SPECS.filter(
        (spec) => spec.cohort === "bucket-b-live",
      ).length,
    };
    expect(cohortTotals).toEqual({
      m48History: 1,
      m78RewriteOnly: 1,
      m69Wave2: 51,
      bucketBLive: 64,
    });

    const expectedWave7Native14 = [
      "electron.native.clipboard-copy",
      "electron.native.clipboard-paste",
      "electron.native.cursor-persistence",
      "electron.native.file-chooser",
      "electron.native.menu-compact",
      "electron.native.menu-quick-add",
      "electron.native.menu-settings",
      "electron.native.menu-show",
      "electron.native.menu-theme",
      "electron.native.menu-view",
      "electron.native.safe-storage",
      "electron.native.session-draft-persistence",
      "electron.native.tray",
      "electron.native.window-lifecycle",
    ].sort();
    expect(expectedWave7Native14).toHaveLength(14);
    expect(Object.keys(BLOCKED_TRACK1_ROWS)).toEqual([]);
    expect(BUCKET_C_LACKING_TEST_GAPS).toEqual([]);
    expect(BUCKET_C_WAVE7_UNIMPLEMENTED).toEqual([]);
    expect([...WAVE7_NATIVE_EXCLUDED_IDS].sort()).toEqual(
      expectedWave7Native14,
    );

    const batch4Set = new Set(BATCH4_REWRITE_ONLY_IDS);
    for (const nativeId of expectedWave7Native14) {
      expect(batch4Set.has(nativeId), `Forbidden native row ${nativeId}`).toBe(
        false,
      );
    }
  });

  it("emits 117 valid differential green entries with d9a9ef9a:<row.source> anchors, verified SHA-256s, existing repo paths, and withEvidence()", () => {
    const receipts = buildBatch4RowReceipts(ELECTRON_ROWS);
    const built = buildTrack3EvidenceFragment({
      electronRows: ELECTRON_ROWS,
      receipts,
    });

    expect(built.greenRewriteRows).toHaveLength(117);
    expect(built.pendingCandidateRows).toEqual([]);
    expect(built.candidateOnlyRows).toEqual([]);
    expect(Object.keys(built.entries)).toEqual(BATCH4_REWRITE_ONLY_IDS);

    const rowMap = new Map(ELECTRON_ROWS.map((row) => [row.id, row]));
    const pathPattern =
      /\b(?:docs|apps|packages|harness)\/[a-zA-Z0-9._/-]+\.(?:tsx|ts|md|json|tsv)/gu;

    for (const [id, entry] of Object.entries(built.entries)) {
      const row = rowMap.get(id);
      expect(row, `Missing capability row ${id}`).toBeDefined();
      if (!row) continue;

      expect(row.policy).toBe("parity");
      expect(entry.candidate?.scenario).toBe(row.scenario);
      expect(entry.rewrite?.scenario).toBe(row.scenario);
      expect(entry.rewrite?.kind).toBe("differential");
      expect(entry.rewrite?.result).toBe("green");

      const candidateCitation = entry.candidate?.citation ?? "";
      const rewriteCitation = entry.rewrite?.citation ?? "";
      expect(candidateCitation).toContain(`d9a9ef9a:${row.source}`);
      expect(candidateCitation).toContain(BATCH4_DECISION_ID);
      expect(candidateCitation).toContain("docs/units/M7-8.md");
      expect(candidateCitation).toContain("grill.md:7");
      expect(candidateCitation).toContain("ADR-0009");
      expect(candidateCitation).toContain("decisions.md#L532-L539");
      expect(rewriteCitation).toContain(BATCH4_DECISION_ID);

      expect(`${candidateCitation} ${rewriteCitation}`).not.toMatch(
        /\/(?:Users|home)\//u,
      );

      const citedPaths = [...rewriteCitation.matchAll(pathPattern)];
      expect(
        citedPaths.length,
        `Expected repo paths for ${id}`,
      ).toBeGreaterThan(0);
      for (const match of citedPaths) {
        expect(
          existsSync(join(repoRoot, match[0])),
          `Missing cited path for ${id}: ${match[0]}`,
        ).toBe(true);
      }

      const evidenced = withEvidence(row, entry);
      expect(evidenced.proof).toBe("green-rewrite");
      expect(evidenced.disposition).toBe("parity");
    }

    const historyCitation =
      built.entries["electron.editor.history"]?.rewrite?.citation ?? "";
    expect(historyCitation).toContain(M48_WIDE_PNG_SHA256);
    expect(historyCitation).toContain(M48_COMPACT_PNG_SHA256);

    const initialDepCitation =
      built.entries["electron.dependency.initial-selection"]?.rewrite
        ?.citation ?? "";
    expect(initialDepCitation).toContain("series-initial-dependency");
    expect(initialDepCitation).toContain("projection.json");

    expect(
      built.entries["electron.batch.edit"]?.rewrite?.citation ?? "",
    ).toContain(M72_REPORT_SHA256);
    expect(
      built.entries["electron.window.appearance"]?.rewrite?.citation ?? "",
    ).toContain(M72_REPORT_SHA256);
    expect(
      built.entries["electron.signin.form"]?.rewrite?.citation ?? "",
    ).toContain(TRACK3_LIVE_REPORT_SHA256);
    expect(
      built.entries["electron.live.external-write"]?.rewrite?.citation ?? "",
    ).toContain(TRACK3_LIVE_REPORT_SHA256);
  });

  it("merges cleanly with preBatch4Base via mergeEvidenceMaps adding 117 green-rewrite without editing harness/ledger/evidence.json", () => {
    const rawBefore = readFileSync(ledgerEvidencePath, "utf8");
    const liveBase = parseEvidenceFragment(
      rawBefore,
      "harness/ledger/evidence.json",
      { preserveKeyOrder: true },
    );
    const preBatch4Base: Record<string, (typeof liveBase)[string]> = {
      ...liveBase,
    };
    for (const id of BATCH4_REWRITE_ONLY_IDS) {
      delete preBatch4Base[id];
    }
    const baseGreenCount = readLedger(
      ALL_ROWS,
      JSON.stringify(preBatch4Base),
    ).filter((entry) => entry.proof === "green-rewrite").length;

    const built = buildBatch4EvidenceFragment({
      rows: ALL_ROWS,
      baseEvidence: preBatch4Base,
    });
    expect(built.rowCount).toBe(117);
    expect(built.addedCount).toBe(117);
    expect(built.updatedCount).toBe(0);
    expect(built.unchangedCount).toBe(0);
    expect(built.mergedGreenRewriteCount - baseGreenCount).toBe(117);

    const merged = mergeEvidenceMaps(
      preBatch4Base,
      [built.result.entries],
      ALL_ROWS,
    );
    expect(merged.greenRewriteCount - baseGreenCount).toBe(117);
    expect(merged.added).toHaveLength(117);
    expect(merged.updated).toEqual([]);
    expect(merged.unchanged).toEqual([]);

    const validatedLedger = readLedger(ALL_ROWS, merged.json);
    expect(
      validatedLedger.filter((entry) => entry.proof === "green-rewrite")
        .length - baseGreenCount,
    ).toBe(117);

    for (const excludedId of WAVE7_NATIVE_EXCLUDED_IDS) {
      expect(built.result.entries[excludedId]).toBeUndefined();
    }

    expect(readFileSync(ledgerEvidencePath, "utf8")).toBe(rawBefore);
  });

  it("supports CLI --dry-run, --write, --check in temp storage and enforces < 600 lines, ADR-0010, port-free safety, and zero machine paths", () => {
    expect(parseBatch4CliArgs([])).toEqual({
      mode: "dry-run",
      outPath: DEFAULT_BATCH4_FRAGMENT_PATH,
    });
    expect(parseBatch4CliArgs(["--write"]).mode).toBe("write");
    expect(parseBatch4CliArgs(["--check"]).mode).toBe("check");
    expect(() => parseBatch4CliArgs(["--write", "--check"])).toThrow(
      /Conflicting/u,
    );
    expect(() => parseBatch4CliArgs(["--unknown"])).toThrow(/Unknown/u);
    expect(() => parseBatch4CliArgs(["--out"])).toThrow(/--out requires/u);
    expect(() => parseBatch4CliArgs(["--out", ledgerEvidencePath])).toThrow(
      /Refusing to overwrite/u,
    );

    const rawBase = readFileSync(ledgerEvidencePath, "utf8");
    const liveBase = parseEvidenceFragment(
      rawBase,
      "harness/ledger/evidence.json",
      { preserveKeyOrder: true },
    );
    const preBatch4Base: Record<string, (typeof liveBase)[string]> = {
      ...liveBase,
    };
    for (const id of BATCH4_REWRITE_ONLY_IDS) {
      delete preBatch4Base[id];
    }
    const built = buildBatch4EvidenceFragment({
      rows: ALL_ROWS,
      baseEvidence: preBatch4Base,
    });

    const scratch = mkdtempSync(join(tmpdir(), "m71-batch4-"));
    try {
      const tempOut = join(scratch, "batch4-117-evidence.json");
      const dryRun = runBatch4Cli(["--dry-run", "--out", tempOut], {
        rows: ALL_ROWS,
        baseEvidence: preBatch4Base,
      });
      expect(dryRun.rowCount).toBe(117);
      expect(dryRun.pendingCandidateCount).toBe(0);
      expect(dryRun.candidateOnlyCount).toBe(0);
      expect(dryRun.mergedGreenRewriteCount).toBe(
        built.mergedGreenRewriteCount,
      );
      expect(existsSync(tempOut)).toBe(false);

      expect(() =>
        runBatch4Cli(["--check", "--out", tempOut], {
          rows: ALL_ROWS,
          baseEvidence: preBatch4Base,
        }),
      ).toThrow(/missing/u);

      const written = runBatch4Cli(["--write", "--out", tempOut], {
        rows: ALL_ROWS,
        baseEvidence: preBatch4Base,
      });
      expect(written.rowCount).toBe(117);
      expect(readFileSync(tempOut, "utf8")).toBe(
        formatTrack3EvidenceJson(built.result.entries),
      );

      const checked = runBatch4Cli(["--check", "--out", tempOut], {
        rows: ALL_ROWS,
        baseEvidence: preBatch4Base,
      });
      expect(checked.mergedGreenRewriteCount).toBe(
        built.mergedGreenRewriteCount,
      );
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }

    if (existsSync(DEFAULT_BATCH4_FRAGMENT_PATH)) {
      expect(readFileSync(DEFAULT_BATCH4_FRAGMENT_PATH, "utf8")).toBe(
        built.json,
      );
    }

    const workspacePrefix = `${"@todo"}/`;
    const importSpecRe = /(?:from|import)\s*["']([^"']+)["']/gu;
    for (const rel of [
      "harness/scripts/electron/m7-1-track3/bucket-rewrite-only-receipts.ts",
      "harness/scripts/electron/m7-1-track3/build-batch4-fragment.ts",
      "harness/test/m71-track3-batch4.test.ts",
    ]) {
      const text = readFileSync(join(repoRoot, rel), "utf8");
      expect(text.split("\n").length, `${rel} < 600 lines`).toBeLessThan(600);
      expect(text, `${rel} zero machine paths`).not.toMatch(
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
          `${rel} must not import isolation ${spec}`,
        ).toBe(false);
        if (rel.startsWith("harness/test/")) {
          expect(
            spec.startsWith("../src/"),
            `${rel} must not import ../src/ (${spec})`,
          ).toBe(false);
        }
      }
    }

    const docText = readFileSync(
      join(repoRoot, "docs/units/M7-1-track3-electron.md"),
      "utf8",
    );
    expect(docText).not.toMatch(/\/(?:Users|home)\//u);
  });
});
