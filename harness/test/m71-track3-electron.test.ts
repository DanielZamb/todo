import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { type Evidence, loadInventory } from "../ledger/inventory.ts";
import { readLedger } from "../ledger/query.ts";
import {
  BUCKET_C_LACKING_TEST_GAPS,
  BUCKET_C_VERIFIED_RECEIPTS,
  buildBucketCEvidenceFragment,
  buildTrack3EvidenceFragment,
  buildTrack3Report,
  formatTrack3EvidenceJson,
} from "../scripts/electron/m7-1-track3/evidence.ts";
import {
  auditElectronParityPartition,
  BUCKET_C_IMPLEMENTED_NATIVE,
  BUCKET_C_WAVE7_UNIMPLEMENTED,
  TRACK3_L3_ESCALATIONS,
  TRACK3_PARTITION,
} from "../scripts/electron/m7-1-track3/partition.ts";
import {
  createTrack3Driver,
  FORBIDDEN_TRACK3_PORTS,
  parseTrack3CliArgs,
  runTrack3BatchSuite,
  validateTrack3Config,
  writeTrack3EvidenceArtifacts,
} from "../scripts/electron/m7-1-track3/run.ts";
import {
  buildAllTrack3Scenarios,
  TRACK3_BATCHES,
} from "../scripts/electron/m7-1-track3/scenarios.ts";
import type {
  AccessibleElement,
  ElectronWindow,
} from "../src/electron/driver.ts";
import { decodeScenario } from "../src/scenario.ts";
import { withScratch } from "../src/scratch.ts";

const ALL_ROWS = loadInventory();
const ELECTRON_ROWS = ALL_ROWS.filter((row) => row.surface === "electron");
const EXISTING_EVIDENCE = JSON.parse(
  readFileSync(new URL("../ledger/evidence.json", import.meta.url), "utf8"),
) as Record<string, Evidence>;
const PRE_WAVE6_ELECTRON_EVIDENCE: Readonly<Record<string, Evidence>> =
  Object.fromEntries(
    Object.entries(EXISTING_EVIDENCE).filter(
      ([id]) =>
        !id.startsWith("electron.") ||
        id === "electron.editor.conflict" ||
        id === "electron.editor.merge",
    ),
  );

function fakeWindow(elements: readonly AccessibleElement[]): ElectronWindow {
  const indexed = elements.map((el, i) => ({ ...el, node: el.node ?? i + 1 }));
  return {
    async elements() {
      return indexed;
    },
    async readText(node) {
      const match = indexed.find((entry) => entry.node === node);
      return typeof match?.value === "string" ? match.value : "";
    },
    async click() {},
    async fill() {},
    async press() {},
  };
}

describe("M7-1 Track 3 Electron parity partition, batches, and evidence emitter (port-free)", () => {
  it("partitions 100% (146/146) of non-green Electron parity rows cleanly across Buckets A, B, and C", () => {
    const audit = auditElectronParityPartition(
      ALL_ROWS,
      PRE_WAVE6_ELECTRON_EVIDENCE,
    );
    expect(audit.totalElectronRows).toBe(155);
    expect(audit.approvedDifferenceRows).toBe(7);
    expect(audit.alreadyGreenParityRows).toBe(2);
    expect(audit.nonGreenParityRows).toBe(146);
    expect(audit.classifiedRows).toBe(146);
    expect(audit.missing).toEqual([]);
    expect(audit.extra).toEqual([]);
    expect(audit.duplicateIds).toEqual([]);
    expect(audit.nonElectronIds).toEqual([]);

    expect(audit.bucketCounts).toEqual({ A: 63, B: 64, C: 19 });
    expect(audit.armCounts).toEqual({
      "paired-c15-and-rewrite": 11,
      "rewrite-only": 116,
      "m85-source-reference": 19,
    });
    expect(audit.bucketCSubCounts).toEqual({
      "implemented-native-m71": 12,
      "wave7-107ff633-open": 7,
    });

    const liveAudit = auditElectronParityPartition(ALL_ROWS, EXISTING_EVIDENCE);
    expect(liveAudit.alreadyGreenParityRows).toBe(20);
    expect(liveAudit.nonGreenParityRows).toBe(128);
    expect(liveAudit.missing).toEqual([]);
    expect(liveAudit.extra).toHaveLength(18);

    const ids = new Set(TRACK3_PARTITION.map((entry) => entry.id));
    expect(ids.has("electron.editor.conflict")).toBe(false);
    expect(ids.has("electron.editor.merge")).toBe(false);
    expect(ids.has("electron.native.attachment-open")).toBe(false);
    expect(ids.has("electron.native.tray")).toBe(false);
  });

  it("maps 100% of Bucket B (64/64) across 6 decoded batched Scenarios without duplicates or secret leaks", () => {
    const bucketBRows = new Set(
      TRACK3_PARTITION.filter((entry) => entry.bucket === "B").map(
        (entry) => entry.id,
      ),
    );
    const batchRowIds = TRACK3_BATCHES.flatMap((batch) => batch.ledgerRows);
    expect(new Set(batchRowIds).size).toBe(64);
    expect(batchRowIds).toHaveLength(64);
    expect(new Set(batchRowIds)).toEqual(bucketBRows);

    for (const batch of TRACK3_BATCHES) {
      const partitionBatchIds = TRACK3_PARTITION.filter(
        (entry) => entry.batchId === batch.id,
      ).map((entry) => entry.id);
      expect(batch.ledgerRows).toEqual(partitionBatchIds);
    }

    const passphrase = "m71-unit-test-secret-phrase";
    const scenarios = buildAllTrack3Scenarios({ passphrase });
    expect(scenarios.size).toBe(6);
    for (const batch of TRACK3_BATCHES) {
      const scenario = scenarios.get(batch.id);
      expect(scenario).toBeDefined();
      if (!scenario) continue;
      expect(decodeScenario(scenario).steps.length).toBeGreaterThan(5);
    }
  });

  it("tracks all Bucket C rows in L3 escalations and validates all escalation row references", () => {
    const partitionIds = new Set(TRACK3_PARTITION.map((entry) => entry.id));
    const bucketCIds = new Set(
      TRACK3_PARTITION.filter((entry) => entry.bucket === "C").map(
        (entry) => entry.id,
      ),
    );
    for (const esc of TRACK3_L3_ESCALATIONS) {
      expect(esc.rows.length).toBeGreaterThan(0);
      for (const rowId of esc.rows) {
        expect(partitionIds.has(rowId)).toBe(true);
      }
    }
    const nativeEsc = TRACK3_L3_ESCALATIONS.find((e) => e.id === "L3-ESC-01");
    expect(new Set(nativeEsc?.rows ?? [])).toEqual(bucketCIds);
  });

  it("emits valid electron.* evidence fragments aligned with inventory.ts:112-121 and readLedger", async () => {
    expect(() =>
      buildTrack3EvidenceFragment({
        electronRows: ELECTRON_ROWS,
        receipts: [
          {
            id: "http.operation.reads.quickadd",
            candidateCitation: "c15",
            rewriteCitation: "rw",
          },
        ],
      }),
    ).toThrow(/electron\.\* rows only/);

    expect(() =>
      buildTrack3EvidenceFragment({
        electronRows: ELECTRON_ROWS,
        receipts: [
          {
            id: "electron.native.tray",
            candidateCitation: "c15",
            rewriteCitation: "rw",
          },
        ],
      }),
    ).toThrow(/non-parity/);

    const built = buildTrack3EvidenceFragment({
      electronRows: ELECTRON_ROWS,
      receipts: [
        {
          id: "electron.signin.form",
          rewriteCitation: "rewrite-only citation (pending c15 arm)",
        },
        {
          id: "electron.search.text",
          candidateCitation: "candidate 15 search journey",
          rewriteCitation: "rewrite paired search journey",
        },
        {
          id: "electron.editor.history",
          candidateCitation: "candidate 15 history citation only",
        },
      ],
    });
    expect(built.pendingCandidateRows).toEqual(["electron.signin.form"]);
    expect(built.greenRewriteRows).toEqual(["electron.search.text"]);
    expect(built.candidateOnlyRows).toEqual(["electron.editor.history"]);
    expect(Object.keys(built.entries)).toEqual([
      "electron.editor.history",
      "electron.search.text",
    ]);

    const merged = { ...EXISTING_EVIDENCE, ...built.entries };
    const validated = readLedger(ALL_ROWS, JSON.stringify(merged));
    expect(validated.find((r) => r.id === "electron.search.text")?.proof).toBe(
      "green-rewrite",
    );
    expect(
      validated.find((r) => r.id === "electron.editor.history")?.proof,
    ).toBe("c15-exercised");

    await withScratch("m71-t3-test", async (root) => {
      const audit = auditElectronParityPartition(ALL_ROWS, EXISTING_EVIDENCE);
      const report = buildTrack3Report({
        mode: "dry-run",
        audit,
        evidenceResult: built,
        batches: ["m71-t3-signin-and-window"],
      });
      const outDir = join(root, "artifacts");
      const written = writeTrack3EvidenceArtifacts(outDir, {
        evidenceResult: built,
        report,
      });
      expect(existsSync(written.evidencePath)).toBe(true);
      expect(readFileSync(written.evidencePath, "utf8")).toBe(
        formatTrack3EvidenceJson(built.entries),
      );
      expect(() =>
        writeTrack3EvidenceArtifacts(outDir, { evidenceResult: built, report }),
      ).toThrow(/Refusing to overwrite/);
    });
  });

  it("refuses forbidden 4310/14310 ports, real .todo paths, and executes Track 3 driver in-memory", async () => {
    expect(FORBIDDEN_TRACK3_PORTS.has(4310)).toBe(true);
    expect(FORBIDDEN_TRACK3_PORTS.has(14310)).toBe(true);
    for (const port of [4310, 14310]) {
      expect(() =>
        validateTrack3Config({ scratchHome: "/tmp/t3-home", port }),
      ).toThrow(/forbidden live\/lease port/);
    }
    expect(() =>
      validateTrack3Config({ scratchHome: "/tmp/.todo/bad", port: 0 }),
    ).toThrow(/protected Todo folder/);

    expect(
      parseTrack3CliArgs(["--dry-run", "--batch", "m71-t3-live-sse-sync"]),
    ).toEqual({
      action: "dry-run",
      batches: ["m71-t3-live-sse-sync"],
    });
    expect(() => parseTrack3CliArgs(["--unknown"])).toThrow(/Unknown/);

    const scenarios = buildAllTrack3Scenarios();
    const results = await runTrack3BatchSuite(scenarios, {
      batchIds: ["m71-t3-live-sse-sync"],
      driver: createTrack3Driver(),
      withSession: (use) =>
        use({
          window: fakeWindow([
            { role: "heading", name: "Sign in to Todo", value: null },
            { role: "textbox", name: "Passphrase", value: "" },
            { role: "button", name: "Sign in", value: null },
            { role: "button", name: "Reconnect", value: null },
          ]),
        }),
    });
    expect(results).toHaveLength(1);
    expect(results[0]?.result.kind).toBe("passed");
  });

  it("emits honest Bucket C and Bucket A paired evidence, tracks exact test/code gaps, and passes hygiene + readLedger", () => {
    const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
    const bucketAPath = join(
      repoRoot,
      "harness/scripts/electron/m7-1-track3/bucket-a-paired-evidence.json",
    );
    const bucketCPath = join(
      repoRoot,
      "harness/scripts/electron/m7-1-track3/bucket-c-evidence.json",
    );

    const built = buildBucketCEvidenceFragment(ELECTRON_ROWS);
    expect(built.pendingCandidateRows).toEqual([]);
    expect(built.candidateOnlyRows).toEqual([]);
    expect(built.greenRewriteRows).toEqual([
      "electron.native.menu-diagnostics",
      "electron.native.menu-edit",
      "electron.native.menu-window",
      "electron.native.navigation-guard",
      "electron.native.notification-click",
      "electron.native.notification-failure",
      "electron.native.notification-restore",
      "electron.native.snapshot-reveal",
    ]);

    const onDiskJson = readFileSync(bucketCPath, "utf8");
    expect(onDiskJson).toBe(formatTrack3EvidenceJson(built.entries));

    expect(BUCKET_C_IMPLEMENTED_NATIVE).toHaveLength(12);
    expect(BUCKET_C_WAVE7_UNIMPLEMENTED).toHaveLength(7);
    expect(BUCKET_C_VERIFIED_RECEIPTS).toHaveLength(8);
    expect(BUCKET_C_LACKING_TEST_GAPS).toHaveLength(4);

    const implementedSet = new Set<string>(BUCKET_C_IMPLEMENTED_NATIVE);
    const wave7Set = new Set<string>(BUCKET_C_WAVE7_UNIMPLEMENTED);
    for (const id of implementedSet) {
      expect(wave7Set.has(id)).toBe(false);
    }
    expect(
      new Set([
        ...BUCKET_C_VERIFIED_RECEIPTS.map((r) => r.id),
        ...BUCKET_C_LACKING_TEST_GAPS.map((g) => g.id),
      ]),
    ).toEqual(implementedSet);

    const bucketAJson = JSON.parse(readFileSync(bucketAPath, "utf8")) as Record<
      string,
      Evidence
    >;
    expect(Object.keys(bucketAJson).sort()).toEqual([
      "electron.dependency.picker",
      "electron.editor.recurrence-create",
      "electron.editor.recurrence-edit",
      "electron.editor.recurrence-skip",
      "electron.editor.reopen",
      "electron.list.complete",
      "electron.list.reopen",
      "electron.search.clear",
      "electron.search.obsolete-publication",
      "electron.search.text",
    ]);

    const ledger = readLedger(ALL_ROWS, JSON.stringify(EXISTING_EVIDENCE));
    expect(
      ledger.filter((r) => r.proof === "green-rewrite").length,
    ).toBeGreaterThanOrEqual(1511);
    expect(
      ledger.filter(
        (r) => r.surface === "electron" && r.proof === "green-rewrite",
      ).length,
    ).toBeGreaterThanOrEqual(24);

    const pathPattern =
      /\b(?:docs|apps|packages|harness)\/[a-zA-Z0-9._/-]+\.(?:tsx|ts|md|json|tsv)/gu;
    for (const entry of Object.values(built.entries)) {
      const candidateCitation = entry.candidate?.citation ?? "";
      const rewriteCitation = entry.rewrite?.citation ?? "";
      expect(candidateCitation).toContain("d9a9ef9a:");
      expect(`${candidateCitation} ${rewriteCitation}`).not.toMatch(
        /\/(?:Users|home)\//u,
      );
      for (const match of rewriteCitation.matchAll(pathPattern)) {
        expect(
          existsSync(join(repoRoot, match[0])),
          `Missing Bucket C cited path: ${match[0]}`,
        ).toBe(true);
      }
    }

    for (const entry of Object.values(bucketAJson)) {
      expect(entry.rewrite?.kind).toBe("differential");
      expect(entry.rewrite?.result).toBe("green");
      const candidateCitation = entry.candidate?.citation ?? "";
      const rewriteCitation = entry.rewrite?.citation ?? "";
      expect(candidateCitation).toContain("d9a9ef9a");
      expect(`${candidateCitation} ${rewriteCitation}`).not.toMatch(
        /\/(?:Users|home)\//u,
      );
      for (const match of `${candidateCitation} ${rewriteCitation}`.matchAll(
        pathPattern,
      )) {
        expect(
          existsSync(join(repoRoot, match[0])),
          `Missing Bucket A cited path: ${match[0]}`,
        ).toBe(true);
      }
    }

    for (const rel of [
      "harness/scripts/electron/m7-1-track3/partition.ts",
      "harness/scripts/electron/m7-1-track3/evidence.ts",
      "harness/scripts/electron/m7-1-track3/scenarios.ts",
      "harness/scripts/electron/m7-1-track3/run.ts",
      "harness/test/m71-track3-electron.test.ts",
    ]) {
      const code = readFileSync(join(repoRoot, rel), "utf8");
      expect(code.split("\n").length, `${rel} < 600 lines`).toBeLessThan(600);
      expect(code, `${rel} zero machine paths`).not.toMatch(
        /\/(?:Users|home)\//u,
      );
    }
  });
});
