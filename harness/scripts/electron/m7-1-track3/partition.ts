import type { Capability, Evidence } from "../../../ledger/inventory.ts";

export type Track3Bucket = "A" | "B" | "C";

export type ArmCoverage =
  | "paired-c15-and-rewrite"
  | "rewrite-only"
  | "m85-source-reference";

export type Track3BatchId =
  | "m71-t3-signin-and-window"
  | "m71-t3-quick-add-and-list"
  | "m71-t3-filters-and-search"
  | "m71-t3-editor-fields"
  | "m71-t3-dependencies-graph-drag"
  | "m71-t3-live-sse-sync";

export type BucketCDisposition =
  | "implemented-native-m71"
  | "wave7-107ff633-open";

export type Track3RowClassification = {
  readonly id: string;
  readonly bucket: Track3Bucket;
  readonly armCoverage: ArmCoverage;
  readonly runner: string;
  readonly batchId?: Track3BatchId;
  readonly bucketCDisposition?: BucketCDisposition;
  readonly l3EscalationId?: string;
  readonly notes: string;
};

export type L3EscalationCandidate = {
  readonly id: string;
  readonly rows: readonly string[];
  readonly currentPolicy: "parity";
  readonly issue: string;
  readonly recommendation: string;
};

export type PartitionAuditReport = {
  readonly totalElectronRows: number;
  readonly approvedDifferenceRows: number;
  readonly alreadyGreenParityRows: number;
  readonly nonGreenParityRows: number;
  readonly classifiedRows: number;
  readonly missing: readonly string[];
  readonly extra: readonly string[];
  readonly duplicateIds: readonly string[];
  readonly nonElectronIds: readonly string[];
  readonly bucketCounts: {
    readonly A: number;
    readonly B: number;
    readonly C: number;
  };
  readonly armCounts: Readonly<Record<ArmCoverage, number>>;
  readonly batchCounts: Readonly<Record<Track3BatchId, number>>;
  readonly bucketCSubCounts: Readonly<Record<BucketCDisposition, number>>;
};

const M78_PAIRED_IDS = [
  "electron.search.clear",
  "electron.search.text",
  "electron.search.obsolete-publication",
  "electron.list.complete",
  "electron.list.reopen",
  "electron.editor.reopen",
  "electron.editor.recurrence-create",
  "electron.editor.recurrence-edit",
  "electron.editor.recurrence-skip",
  "electron.dependency.picker",
  "electron.dependency.initial-selection",
] as const;

const M69_WAVE2_REWRITE_IDS = [
  "electron.attachments.batch",
  "electron.attachments.files",
  "electron.attachments.jira",
  "electron.attachments.label",
  "electron.attachments.link",
  "electron.attachments.navigation",
  "electron.attachments.paste-image",
  "electron.attachments.remove",
  "electron.batch.edit",
  "electron.batch.edit-reload",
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
  "electron.import.apply",
  "electron.import.choose",
  "electron.import.close-missing",
  "electron.import.preview",
  "electron.import.refusal-recovery",
  "electron.import.report-keyboard",
  "electron.list.row-actions",
  "electron.profiles.delete-disabled",
  "electron.profiles.delete-empty",
  "electron.profiles.delete-with-tasks",
  "electron.profiles.external-deletion",
  "electron.profiles.menu",
  "electron.profiles.switch",
  "electron.snapshots.create",
  "electron.snapshots.list",
  "electron.snapshots.preview",
  "electron.snapshots.restore",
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
] as const;

export const TRACK3_BATCH_ROWS: Readonly<
  Record<Track3BatchId, readonly string[]>
> = {
  "m71-t3-signin-and-window": [
    "electron.signin.compatibility",
    "electron.signin.compatibility-check-again",
    "electron.signin.credential-epoch",
    "electron.signin.failures",
    "electron.signin.form",
    "electron.signin.restore-ui",
    "electron.signin.signout",
    "electron.window.appearance",
    "electron.window.compact",
    "electron.window.compact-editor",
    "electron.window.compact-nav",
    "electron.window.mode-persistence",
    "electron.window.preload-boundary",
  ],
  "m71-t3-quick-add-and-list": [
    "electron.quick-add.add-edit",
    "electron.quick-add.create",
    "electron.quick-add.initial-dependencies",
    "electron.quick-add.open",
    "electron.quick-add.parse-preview",
    "electron.quick-add.refusal",
    "electron.quick-add.retain-draft",
    "electron.list.empty",
    "electron.list.planning-views",
    "electron.list.priority-groups",
    "electron.list.projects",
    "electron.list.row-metadata",
    "electron.list.scroll-whole-rows",
    "electron.list.select-editor",
    "electron.list.task-id-copy",
  ],
  "m71-t3-filters-and-search": [
    "electron.filters.advanced",
    "electron.filters.date-calendar",
    "electron.filters.inbox-status",
    "electron.filters.project-tag",
    "electron.filters.ready-blocked",
    "electron.filters.retained-on-failure",
    "electron.search.failure",
    "electron.search.focus-shortcut",
    "electron.search.prefix",
  ],
  "m71-t3-editor-fields": [
    "electron.editor.cancel",
    "electron.editor.close",
    "electron.editor.conflict-projection",
    "electron.editor.date-picker",
    "electron.editor.details",
    "electron.editor.energy-estimate",
    "electron.editor.priority",
    "electron.editor.project",
    "electron.editor.tags",
    "electron.editor.title-description",
  ],
  "m71-t3-dependencies-graph-drag": [
    "electron.dependency.batch",
    "electron.dependency.drag",
    "electron.dependency.drag-alternatives",
    "electron.dependency.follow-up",
    "electron.dependency.graph-diagram",
    "electron.dependency.graph-list",
    "electron.dependency.graph-mermaid",
    "electron.dependency.graph-search",
    "electron.dependency.metadata",
    "electron.dependency.picker-refresh",
    "electron.dependency.picker-shortcut",
    "electron.dependency.refusals",
  ],
  "m71-t3-live-sse-sync": [
    "electron.live.external-write",
    "electron.live.manual-reconnect",
    "electron.live.offline-reconnect",
    "electron.live.reconnect-id",
    "electron.live.restore-boundary",
  ],
};

export const BUCKET_C_IMPLEMENTED_NATIVE = [
  "electron.native.clipboard-copy",
  "electron.native.clipboard-paste",
  "electron.native.file-chooser",
  "electron.native.menu-diagnostics",
  "electron.native.menu-edit",
  "electron.native.menu-window",
  "electron.native.navigation-guard",
  "electron.native.notification-click",
  "electron.native.notification-failure",
  "electron.native.notification-restore",
  "electron.native.safe-storage",
  "electron.native.snapshot-reveal",
] as const;

export const BUCKET_C_WAVE7_UNIMPLEMENTED = [
  "electron.native.menu-compact",
  "electron.native.menu-quick-add",
  "electron.native.menu-show",
  "electron.native.menu-theme",
  "electron.native.menu-view",
  "electron.native.session-draft-persistence",
  "electron.native.window-lifecycle",
] as const;

const NATIVE_ESCALATION_OVERRIDES: Readonly<Record<string, string>> = {
  "electron.native.menu-compact": "L3-ESC-03",
  "electron.native.menu-quick-add": "L3-ESC-03",
  "electron.native.menu-show": "L3-ESC-03",
  "electron.native.menu-theme": "L3-ESC-03",
  "electron.native.menu-view": "L3-ESC-03",
  "electron.native.session-draft-persistence": "L3-ESC-04",
};

function buildBucketA(): readonly Track3RowClassification[] {
  const m78: Track3RowClassification[] = M78_PAIRED_IDS.map((id) => ({
    id,
    bucket: "A",
    armCoverage: "paired-c15-and-rewrite",
    runner: "harness/scripts/electron/candidate/journeys.ts (+M7-8/M7-2)",
    ...(id === "electron.search.clear" ? { l3EscalationId: "L3-ESC-05" } : {}),
    notes:
      "Both candidate 15 and rewrite arms implemented; run paired compare.ts for differential candidate+rewrite citations per inventory.ts:112-121.",
  }));
  const m48: Track3RowClassification = {
    id: "electron.editor.history",
    bucket: "A",
    armCoverage: "rewrite-only",
    runner: "harness/scripts/electron/rewrite-task-history.ts",
    notes:
      "M4-8 rewrite History scenario green on Wave 5; needs paired c15 arm receipt per inventory.ts:119.",
  };
  const m69: Track3RowClassification[] = M69_WAVE2_REWRITE_IDS.map((id) => ({
    id,
    bucket: "A",
    armCoverage: "rewrite-only",
    runner: id.startsWith("electron.diagnostics.")
      ? "harness/scripts/electron/m6-9/run.ts + apps/electron/test/diagnostics-window.test.ts (P2-c2a76fe3)"
      : "harness/scripts/electron/m6-9/run.ts (Wave 2)",
    notes:
      "Rewrite Wave 2 suite green (`M6-9` + `P2-c2a76fe3`); needs paired c15 verification-host arm for differential green-rewrite credit.",
  }));
  return [...m78, m48, ...m69];
}

function buildBucketB(): readonly Track3RowClassification[] {
  const batches = Object.keys(TRACK3_BATCH_ROWS) as Track3BatchId[];
  const rows: Track3RowClassification[] = [];
  for (const batchId of batches) {
    for (const id of TRACK3_BATCH_ROWS[batchId]) {
      rows.push({
        id,
        bucket: "B",
        armCoverage: "rewrite-only",
        runner: `harness/scripts/electron/m7-1-track3/run.ts (${batchId})`,
        batchId,
        ...(id === "electron.list.empty"
          ? { l3EscalationId: "L3-ESC-05" }
          : {}),
        notes:
          "Programmatic batched Track 3 rewrite scenario; pair with candidate 15 arm before emitting differential green-rewrite evidence.",
      });
    }
  }
  return rows;
}

function buildBucketC(): readonly Track3RowClassification[] {
  const implemented: Track3RowClassification[] =
    BUCKET_C_IMPLEMENTED_NATIVE.map((id) => ({
      id,
      bucket: "C",
      armCoverage: "m85-source-reference",
      runner: "main-process desktop unit tests + M8-5 stock hands-on",
      bucketCDisposition: "implemented-native-m71",
      l3EscalationId: NATIVE_ESCALATION_OVERRIDES[id] ?? "L3-ESC-01",
      notes:
        "Implemented native capability eligible for M7-1 closure via RW-2 d9a9ef9a source anchor + passing rewrite desktop-main test (decision:L3-2026-11-25-surfaces-wave6-esc-batch1) + M8-5 hands-on check.",
    }));
  const wave7Open: Track3RowClassification[] = BUCKET_C_WAVE7_UNIMPLEMENTED.map(
    (id) => ({
      id,
      bucket: "C",
      armCoverage: "m85-source-reference",
      runner: "Wave 7 107ff633 implementation + M8-5 stock-main hands-on",
      bucketCDisposition: "wave7-107ff633-open",
      l3EscalationId: NATIVE_ESCALATION_OVERRIDES[id] ?? "L3-ESC-01",
      notes:
        "Held strictly open for Wave 7 Task 107ff633 desktop implementation plus M8-5 macOS stock-main verification.",
    }),
  );
  return [...implemented, ...wave7Open];
}

export const TRACK3_PARTITION: readonly Track3RowClassification[] = [
  ...buildBucketA(),
  ...buildBucketB(),
  ...buildBucketC(),
];

export const TRACK3_L3_ESCALATIONS: readonly L3EscalationCandidate[] = [
  {
    id: "L3-ESC-01",
    rows: [...BUCKET_C_IMPLEMENTED_NATIVE, ...BUCKET_C_WAVE7_UNIMPLEMENTED],
    currentPolicy: "parity",
    issue:
      "RW-2 left these 19 electron.native.* parity rows referencing d9a9ef9a source + M8-5 hands-on verification (L3-ESC-02 reclassified attachment-open). Per decision:L3-2026-11-25-surfaces-wave6-esc-batch1, the 12 implemented native rows are eligible for M7-1 closure via d9a9ef9a source anchor + passing rewrite desktop-main test, while 7 remain held for Wave 7 Task 107ff633.",
    recommendation:
      "Emit bucket-c-evidence.json strictly for implemented native rows that already have verified passing rewrite tests (holding honest test/code gaps for Wave 6 follow-up) and complete M8-5 checks via docs/units/M8-5-checklist.md.",
  },
  {
    id: "L3-ESC-03",
    rows: [
      "electron.native.menu-compact",
      "electron.native.menu-quick-add",
      "electron.native.menu-show",
      "electron.native.menu-theme",
      "electron.native.menu-view",
    ],
    currentPolicy: "parity",
    issue:
      "P2-c2a76fe3 wired Window > Diagnostics (Cmd/Ctrl+Shift+D), File, editMenu, and windowMenu in app-menu.ts (making menu-edit and menu-window implemented), while these 5 stock macOS menu items remain deferred to Wave 7 Task 107ff633 (including Cmd/Ctrl+Shift+L scoping alongside Diagnostics live-pause).",
    recommendation:
      "Keep held under Wave 7 Task 107ff633 and verify full menu bar parity plus Cmd/Ctrl+Shift+L scoping during M8-5.",
  },
  {
    id: "L3-ESC-04",
    rows: ["electron.native.session-draft-persistence"],
    currentPolicy: "parity",
    issue:
      "Stock state.json Quick add draft restart persistence stays open under policy=parity for Wave 7 Task 107ff633 per decision:L3-2026-11-25-surfaces-wave6-esc-batch1.",
    recommendation:
      "Implement stock state.json per-Profile draft persistence in Wave 7 Task 107ff633 and verify in M8-5.",
  },
  {
    id: "L3-ESC-05",
    rows: ["electron.search.clear", "electron.list.empty"],
    currentPolicy: "parity",
    issue:
      "apps/electron/src/search/task-search.tsx:376-388 already clears Search on Escape on main; however, rendering both the toolbar Clear search button and the EmptyState Clear search CTA on zero search results (matching electron.list.empty and task-spotlight.test.tsx:183) causes unambiguous role+name lookup collisions under unindexed Clear search clicks.",
    recommendation:
      "Keep apps/electron/src/ unchanged and use scoped/indexed selection (or selective non-empty search fixtures) in paired search/empty harness drivers (policy remains parity).",
  },
];

/**
 * Audits TRACK3_PARTITION against `electron.tsv` rows and existing `evidence.json`,
 * proving 100% disjoint coverage of all non-green `parity` rows on `electron`.
 */
export function auditElectronParityPartition(
  rows: readonly Capability[],
  existingEvidence: Readonly<Record<string, Evidence>>,
): PartitionAuditReport {
  const electronRows = rows.filter((row) => row.surface === "electron");
  const approvedDifferenceRows = electronRows.filter(
    (row) => row.policy === "approved-difference",
  ).length;
  const parityRows = electronRows.filter((row) => row.policy === "parity");
  const alreadyGreenParityRows = parityRows.filter(
    (row) => existingEvidence[row.id]?.rewrite !== undefined,
  ).length;
  const nonGreenParityIds = new Set(
    parityRows
      .filter((row) => existingEvidence[row.id]?.rewrite === undefined)
      .map((row) => row.id),
  );

  const seen = new Set<string>();
  const duplicates = new Set<string>();
  const nonElectron = new Set<string>();
  const bucketCounts = { A: 0, B: 0, C: 0 };
  const armCounts: Record<ArmCoverage, number> = {
    "paired-c15-and-rewrite": 0,
    "rewrite-only": 0,
    "m85-source-reference": 0,
  };
  const batchCounts: Record<Track3BatchId, number> = {
    "m71-t3-signin-and-window": 0,
    "m71-t3-quick-add-and-list": 0,
    "m71-t3-filters-and-search": 0,
    "m71-t3-editor-fields": 0,
    "m71-t3-dependencies-graph-drag": 0,
    "m71-t3-live-sse-sync": 0,
  };
  const bucketCSubCounts: Record<BucketCDisposition, number> = {
    "implemented-native-m71": 0,
    "wave7-107ff633-open": 0,
  };

  for (const entry of TRACK3_PARTITION) {
    if (seen.has(entry.id)) duplicates.add(entry.id);
    seen.add(entry.id);
    if (!entry.id.startsWith("electron.")) nonElectron.add(entry.id);
    bucketCounts[entry.bucket] += 1;
    armCounts[entry.armCoverage] += 1;
    if (entry.batchId) batchCounts[entry.batchId] += 1;
    if (entry.bucketCDisposition) {
      bucketCSubCounts[entry.bucketCDisposition] += 1;
    }
  }

  return {
    totalElectronRows: electronRows.length,
    approvedDifferenceRows,
    alreadyGreenParityRows,
    nonGreenParityRows: nonGreenParityIds.size,
    classifiedRows: TRACK3_PARTITION.length,
    missing: [...nonGreenParityIds].filter((id) => !seen.has(id)).sort(),
    extra: [...seen].filter((id) => !nonGreenParityIds.has(id)).sort(),
    duplicateIds: [...duplicates].sort(),
    nonElectronIds: [...nonElectron].sort(),
    bucketCounts,
    armCounts,
    batchCounts,
    bucketCSubCounts,
  };
}
