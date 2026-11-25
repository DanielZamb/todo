import type { Capability } from "../../../ledger/inventory.ts";
import type { Track3RowReceipt } from "./evidence.ts";
import { TRACK3_BATCH_ROWS, type Track3BatchId } from "./partition.ts";

export const BATCH4_DECISION_ID =
  "decision:L3-2026-11-25-surfaces-wave6-esc-batch4";

export const M48_WIDE_PNG_SHA256 =
  "0db648c522edfd24ab422a5440a3f3633267daa509d7707d27ffab1713345018";
export const M48_COMPACT_PNG_SHA256 =
  "76aeb77f594f3ac958fb032f9b30a27b25198aaf6c47db2b3d9388b924c11098";
export const M48_SCENARIO_SHA256 =
  "bb709111588f6ad6fbe4e83f5f56080fe5cb891fa48fa31b50c36e0fbdd6b171";
export const M72_REPORT_SHA256 =
  "476ab4c639dcf4f9e848e166e5e3471359bb003223b41d635039dffb4c7bc259";
export const TRACK3_LIVE_REPORT_SHA256 =
  "38f0f2a848e9622927ab27397e7ea5a6bed3d9b26103ce616a7d8eb3b0500cf5";

/**
 * All 14 Wave 7 Task 107ff633 native Electron rows (3 Track 1 approved-difference
 * + 11 Bucket C parity: 4 partial code+test gaps + 7 unimplemented) strictly excluded
 * from Batch #4 closure.
 */
export const WAVE7_NATIVE_EXCLUDED_IDS = [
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
] as const;

export type Batch4CohortId =
  | "m48-history"
  | "m78-rewrite-only"
  | "m69-wave2"
  | "bucket-b-live";

export type Batch4ReceiptSpec = {
  readonly id: string;
  readonly cohort: Batch4CohortId;
  readonly group: string;
  readonly rewriteCitation: string;
};

const M72_CROSSCHECK_BY_ROW: Readonly<Record<string, string>> = {
  "electron.batch.edit": "check #5 batch-edit-tasks",
  "electron.import.preview": "check #6 import-preview-apply",
  "electron.import.apply": "check #6 import-preview-apply",
  "electron.window.appearance": "check #7 appearance-toggle",
  "electron.quick-add.open": "check #8 quick-add-button",
  "electron.quick-add.create": "check #8 quick-add-button",
  "electron.list.projects": "check #9 sidebar-projects-open",
  "electron.list.planning-views":
    "checks #10 planning-header-date & #12 footer-total-visible",
  "electron.list.priority-groups": "check #11 group-counts-filtered",
  "electron.filters.project-tag":
    "checks #1 project-filter-select, #2 tag-filter-select, #11 group-counts-filtered & #12 footer-total-visible",
  "electron.filters.advanced":
    "checks #3 priority-filter-select & #4 filters-popover-apply",
};

function m72Suffix(id: string): string {
  const note = M72_CROSSCHECK_BY_ROW[id];
  if (note === undefined) return "";
  return ` Cross-checked in docs/units/M7-2.md (${note}; harness/scripts/electron/m7-2/run.ts 16/16 passed on origin/main@f5461cb68, m7-2-report.json sha256 ${M72_REPORT_SHA256}).`;
}

const M48_HISTORY_SPECS: readonly Batch4ReceiptSpec[] = [
  {
    id: "electron.editor.history",
    cohort: "m48-history",
    group: "m48-electron-task-history",
    rewriteCitation: `${BATCH4_DECISION_ID}; docs/units/M5-8.md, harness/scripts/electron/rewrite-task-history.ts, harness/scenarios/m48-electron-task-history.json (Wave 5 live --non-showing packaged Electron run passed 33/33 steps on surfaces/wave5-staging@94992a53696a423e1bc204bf2336f5c0ee805f1a: scenario sha256 ${M48_SCENARIO_SHA256}, TaskCreated -> TaskEdited -> TaskCompleted version 3, wide PNG sha256 ${M48_WIDE_PNG_SHA256}, compact PNG sha256 ${M48_COMPACT_PNG_SHA256}, Keychain watch clean 0 matches, HOME_TODO_ABSENT, PORT_14310_FREE).`,
  },
];

const M78_REWRITE_ONLY_SPECS: readonly Batch4ReceiptSpec[] = [
  {
    id: "electron.dependency.initial-selection",
    cohort: "m78-rewrite-only",
    group: "series-initial-dependency",
    rewriteCitation: `${BATCH4_DECISION_ID}; docs/units/M7-8.md, docs/units/M7-8-wave5.md, harness/scripts/electron/candidate/supervisor.ts, harness/scripts/electron/candidate/journeys.ts, harness/scripts/electron/candidate/m78-journeys.ts (Wave 5 live packaged Electron rewrite-arm journey series-initial-dependency passed attempt 1 on surfaces/wave5-staging@94992a53696a423e1bc204bf2336f5c0ee805f1a: projection.json 833 B with FREQ=DAILY and initial depends_on, clean census.ts and Keychain watch 0 matches; companion quick-add initial dependencies check in docs/units/M7-1-track3-electron.md, track3-live-report.json sha256 ${TRACK3_LIVE_REPORT_SHA256}).`,
  },
];

const M69_WAVE2_AREA_GROUPS: ReadonlyArray<
  readonly [scenarioId: string, rowIds: readonly string[]]
> = [
  [
    "m69-attachments",
    [
      "electron.attachments.batch",
      "electron.attachments.files",
      "electron.attachments.jira",
      "electron.attachments.label",
      "electron.attachments.link",
      "electron.attachments.navigation",
      "electron.attachments.paste-image",
      "electron.attachments.remove",
    ],
  ],
  [
    "m69-batch-import",
    [
      "electron.batch.edit",
      "electron.batch.edit-reload",
      "electron.import.apply",
      "electron.import.choose",
      "electron.import.close-missing",
      "electron.import.preview",
      "electron.import.refusal-recovery",
      "electron.import.report-keyboard",
    ],
  ],
  [
    "m69-profiles-discovery-transfer",
    [
      "electron.dependency.delete",
      "electron.discovery.copy-show",
      "electron.discovery.directory",
      "electron.discovery.lookup",
      "electron.discovery.not-found-recovery",
      "electron.discovery.retry-dismiss",
      "electron.editor.copy",
      "electron.editor.move",
      "electron.editor.revert",
      "electron.editor.transfer-result",
      "electron.list.row-actions",
      "electron.profiles.delete-disabled",
      "electron.profiles.delete-empty",
      "electron.profiles.delete-with-tasks",
      "electron.profiles.external-deletion",
      "electron.profiles.menu",
      "electron.profiles.switch",
    ],
  ],
  [
    "m69-snapshots",
    [
      "electron.snapshots.create",
      "electron.snapshots.list",
      "electron.snapshots.preview",
      "electron.snapshots.restore",
    ],
  ],
  [
    "m69-diagnostics-profiler",
    [
      "electron.diagnostics.activity",
      "electron.diagnostics.auth",
      "electron.diagnostics.clients",
      "electron.diagnostics.errors",
      "electron.diagnostics.latency",
      "electron.diagnostics.live-pause",
      "electron.diagnostics.operations",
      "electron.diagnostics.profile",
      "electron.diagnostics.profiles",
      "electron.diagnostics.refresh-backoff",
      "electron.diagnostics.scheduler",
      "electron.diagnostics.sessions",
      "electron.diagnostics.storage",
      "electron.diagnostics.window",
    ],
  ],
];

function buildM69Wave2Specs(): readonly Batch4ReceiptSpec[] {
  const specs: Batch4ReceiptSpec[] = [];
  for (const [scenarioId, rowIds] of M69_WAVE2_AREA_GROUPS) {
    const diagnosticsNote =
      scenarioId === "m69-diagnostics-profiler"
        ? " Cross-verified in docs/units/P2-c2a76fe3.md (dedicated Diagnostics BrowserWindow + live SVG charts visual gate PASS on surfaces/wave5-staging@3deb1bf7c65e46620ce26c19c361cdfa6b6853dd; apps/electron/test/diagnostics-window.test.ts, apps/electron/src/shell/diagnostics-view.test.tsx, apps/electron/src/shell/diagnostics-charts.test.tsx)."
        : "";
    for (const id of rowIds) {
      specs.push({
        id,
        cohort: "m69-wave2",
        group: scenarioId,
        rewriteCitation: `${BATCH4_DECISION_ID}; docs/units/M6-9.md, harness/scripts/electron/m6-9/run.ts, harness/scripts/electron/m6-9/scenarios.ts (Wave 5 live packaged Electron scenario ${scenarioId} passed, 7/7 Wave 2 scenarios green on surfaces/wave5-staging@94992a53696a423e1bc204bf2336f5c0ee805f1a, PORT_14310_FREE; port-free invariant in harness/test/m69-wave2-scenarios.test.ts).${diagnosticsNote}${m72Suffix(id)}`,
      });
    }
  }
  return specs;
}

function buildBucketBLiveSpecs(): readonly Batch4ReceiptSpec[] {
  const specs: Batch4ReceiptSpec[] = [];
  const batchIds = Object.keys(TRACK3_BATCH_ROWS) as Track3BatchId[];
  for (const batchId of batchIds) {
    for (const id of TRACK3_BATCH_ROWS[batchId]) {
      specs.push({
        id,
        cohort: "bucket-b-live",
        group: batchId,
        rewriteCitation: `${BATCH4_DECISION_ID}; docs/units/M7-1-track3-electron.md, harness/scripts/electron/m7-1-track3/live.ts, harness/scripts/electron/m7-1-track3/live-scenarios.ts, harness/scripts/electron/m7-1-track3/live-report.ts (Wave 6 live packaged Electron runner batch ${batchId} passed on origin/main@f5461cb68 / 949363d6 binaries: 6/6 batches / 64/64 rows green, track3-live-report.json sha256 ${TRACK3_LIVE_REPORT_SHA256}, keychainEventCount: 2 clean, HOME_TODO_ABSENT, PORT_14310_FREE).${m72Suffix(id)}`,
      });
    }
  }
  return specs;
}

const M69_WAVE2_SPECS = buildM69Wave2Specs();
const BUCKET_B_LIVE_SPECS = buildBucketBLiveSpecs();

export const BATCH4_COHORT_COUNTS = {
  m48History: M48_HISTORY_SPECS.length,
  m78RewriteOnly: M78_REWRITE_ONLY_SPECS.length,
  m69Wave2: M69_WAVE2_SPECS.length,
  bucketBLive: BUCKET_B_LIVE_SPECS.length,
  total:
    M48_HISTORY_SPECS.length +
    M78_REWRITE_ONLY_SPECS.length +
    M69_WAVE2_SPECS.length +
    BUCKET_B_LIVE_SPECS.length,
} as const;

export const BATCH4_RECEIPT_SPECS: readonly Batch4ReceiptSpec[] = [
  ...M48_HISTORY_SPECS,
  ...M78_REWRITE_ONLY_SPECS,
  ...M69_WAVE2_SPECS,
  ...BUCKET_B_LIVE_SPECS,
].sort((a, b) => a.id.localeCompare(b.id));

export const BATCH4_REWRITE_ONLY_IDS: readonly string[] =
  BATCH4_RECEIPT_SPECS.map((spec) => spec.id);

/** Formats the audited candidate 15 source-anchor citation under L3 Batch #4 Option B. */
export function formatBatch4CandidateCitation(row: Capability): string {
  return `d9a9ef9a:${row.source} (harness/ledger/data/electron.tsv audited anchor; ${BATCH4_DECISION_ID} Option B — M7-8 11/11 paired Electron host in docs/units/M7-8.md + candidate 16 UI redesign per grill.md:7, ADR-0009, decisions.md#L532-L539)`;
}

/** Builds all 117 Track 3 Batch #4 row receipts from `electron.tsv` rows. */
export function buildBatch4RowReceipts(
  electronRows: readonly Capability[],
): readonly Track3RowReceipt[] {
  const rowMap = new Map<string, Capability>();
  for (const row of electronRows) {
    if (row.surface === "electron") {
      rowMap.set(row.id, row);
    }
  }
  const excluded = new Set<string>(WAVE7_NATIVE_EXCLUDED_IDS);
  return BATCH4_RECEIPT_SPECS.map((spec) => {
    if (excluded.has(spec.id)) {
      throw new Error(
        `Refused Wave 7 native row in Batch #4 receipts: ${spec.id}.`,
      );
    }
    const row = rowMap.get(spec.id);
    if (!row) {
      throw new Error(`Missing electron.tsv row for Batch #4: ${spec.id}.`);
    }
    if (row.policy !== "parity") {
      throw new Error(
        `Batch #4 accepts parity rows only; got ${spec.id} (${row.policy}).`,
      );
    }
    return {
      id: spec.id,
      candidateCitation: formatBatch4CandidateCitation(row),
      rewriteCitation: spec.rewriteCitation,
    };
  });
}
