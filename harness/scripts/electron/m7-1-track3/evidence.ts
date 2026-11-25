import type {
  CandidateEvidence,
  Capability,
  Evidence,
  RewriteEvidence,
} from "../../../ledger/inventory.ts";
import { withEvidence } from "../../../ledger/inventory.ts";
import {
  BUCKET_C_IMPLEMENTED_NATIVE,
  type PartitionAuditReport,
  type Track3BatchId,
} from "./partition.ts";

export type Track3RowReceipt = {
  readonly id: string;
  readonly candidateCitation?: string | undefined;
  readonly rewriteCitation?: string | undefined;
};

export type Track3EvidenceBuildResult = {
  readonly entries: Readonly<Record<string, Evidence>>;
  readonly pendingCandidateRows: readonly string[];
  readonly greenRewriteRows: readonly string[];
  readonly candidateOnlyRows: readonly string[];
};

export type Track3Report = {
  readonly track: "m7-1-track3-electron";
  readonly mode: "audit" | "dry-run" | "rewrite-only" | "paired";
  readonly audit: PartitionAuditReport;
  readonly batches: readonly Track3BatchId[];
  readonly greenRewriteRows: readonly string[];
  readonly candidateOnlyRows: readonly string[];
  readonly pendingCandidateRows: readonly string[];
};

function cleanCitation(raw: string | undefined, label: string, id: string) {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error(`${id}: ${label} must be non-empty when supplied.`);
  }
  return trimmed;
}

/**
 * Emits a sorted `electron.*`-only evidence map compatible with W1's `merge-evidence.ts`
 * and `harness/ledger/query.ts`, strictly honoring `inventory.ts:112-121`:
 * - Differential `parity` rows require BOTH `candidate.scenario === row.scenario` and `rewrite`.
 * - Rewrite-only receipts (no candidate arm citation yet) are held in `pendingCandidateRows`
 *   rather than emitting invalid `rewrite`-only differential JSON.
 */
export function buildTrack3EvidenceFragment(input: {
  readonly electronRows: readonly Capability[];
  readonly receipts: readonly Track3RowReceipt[];
}): Track3EvidenceBuildResult {
  const rowMap = new Map<string, Capability>();
  for (const row of input.electronRows) {
    if (row.surface === "electron") rowMap.set(row.id, row);
  }

  const seen = new Set<string>();
  const unsorted: Array<readonly [string, Evidence]> = [];
  const pendingCandidateRows: string[] = [];
  const greenRewriteRows: string[] = [];
  const candidateOnlyRows: string[] = [];

  for (const receipt of input.receipts) {
    if (!receipt.id.startsWith("electron.")) {
      throw new Error(
        `Track 3 evidence accepts electron.* rows only; got ${receipt.id}.`,
      );
    }
    if (seen.has(receipt.id)) {
      throw new Error(`Duplicate Track 3 receipt for ${receipt.id}.`);
    }
    seen.add(receipt.id);

    const row = rowMap.get(receipt.id);
    if (!row) {
      throw new Error(`Unknown Electron capability row: ${receipt.id}.`);
    }
    if (row.policy !== "parity") {
      throw new Error(
        `Track 3 receipt refused for non-parity row ${receipt.id} (policy=${row.policy}).`,
      );
    }

    const candidateText = cleanCitation(
      receipt.candidateCitation,
      "candidateCitation",
      row.id,
    );
    const rewriteText = cleanCitation(
      receipt.rewriteCitation,
      "rewriteCitation",
      row.id,
    );

    if (candidateText === undefined && rewriteText !== undefined) {
      pendingCandidateRows.push(row.id);
      continue;
    }
    if (candidateText === undefined) continue;

    const candidate: CandidateEvidence = {
      scenario: row.scenario,
      citation: candidateText,
    };
    const rewrite: RewriteEvidence | undefined =
      rewriteText !== undefined
        ? {
            scenario: row.scenario,
            citation: rewriteText,
            kind: "differential",
            result: "green",
          }
        : undefined;
    const evidence: Evidence =
      rewrite !== undefined ? { candidate, rewrite } : { candidate };

    withEvidence(row, evidence);
    unsorted.push([row.id, evidence]);
    if (rewrite !== undefined) greenRewriteRows.push(row.id);
    else candidateOnlyRows.push(row.id);
  }

  unsorted.sort(([a], [b]) => a.localeCompare(b));
  return {
    entries: Object.fromEntries(unsorted),
    pendingCandidateRows: [...pendingCandidateRows].sort(),
    greenRewriteRows: [...greenRewriteRows].sort(),
    candidateOnlyRows: [...candidateOnlyRows].sort(),
  };
}

/** Serializes sorted Track 3 evidence entries to match `harness/ledger/evidence.json` formatting. */
export function formatTrack3EvidenceJson(
  entries: Readonly<Record<string, Evidence>>,
): string {
  const sorted = Object.keys(entries)
    .sort()
    .flatMap((key) => {
      const value = entries[key];
      return value !== undefined ? ([[key, value]] as const) : [];
    });
  return `${JSON.stringify(Object.fromEntries(sorted), null, 2)}\n`;
}

/** Builds the structured Track 3 summary report combining partition audit and evidence counts. */
export function buildTrack3Report(input: {
  readonly mode: Track3Report["mode"];
  readonly audit: PartitionAuditReport;
  readonly evidenceResult: Track3EvidenceBuildResult;
  readonly batches: readonly Track3BatchId[];
}): Track3Report {
  return {
    track: "m7-1-track3-electron",
    mode: input.mode,
    audit: input.audit,
    batches: [...input.batches],
    greenRewriteRows: input.evidenceResult.greenRewriteRows,
    candidateOnlyRows: input.evidenceResult.candidateOnlyRows,
    pendingCandidateRows: input.evidenceResult.pendingCandidateRows,
  };
}

export type BucketCVerifiedSpec = {
  readonly id: string;
  readonly rewriteCitation: string;
};

export type BucketCLackingTestGap = {
  readonly id: string;
  readonly gapKind: "test-only" | "partial-code-and-test";
  readonly reason: string;
};

/**
 * Nineteen implemented native `parity` rows with verified passing desktop-main unit tests,
 * eligible for M7-1 closure via `decision:L3-2026-11-25-surfaces-wave6-esc-batch1` and Wave 7 Task `107ff633`.
 */
export const BUCKET_C_VERIFIED_RECEIPTS: readonly BucketCVerifiedSpec[] = [
  {
    id: "electron.native.clipboard-copy",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; Wave 7 107ff633: apps/electron/desktop/clipboard-native.ts (`createClipboardCopyHandler`, `validateTaskIdCopy`, `validateMermaidCopy`, `validateClipboardCopyText`), apps/electron/desktop/ipc-native.ts; apps/electron/test/desktop-native-wave7.test.ts, apps/electron/test/desktop-wave7-glue.test.ts; M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.clipboard-paste",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; Wave 7 107ff633: apps/electron/desktop/clipboard-native.ts (`readClipboardImage`, `readClipboardImageFromSource`), apps/electron/desktop/ipc-native.ts (`channels.clipboardReadImage`), apps/electron/src/tasks/attachments-panel.tsx; apps/electron/test/desktop-native-wave7.test.ts, apps/electron/test/desktop-wave7-glue.test.ts; M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.file-chooser",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; Wave 7 107ff633: apps/electron/desktop/clipboard-native.ts (`createFileChooser`), apps/electron/desktop/ipc-native.ts (`channels.fileChooserChooseFiles`), apps/electron/src/tasks/attachments-panel.tsx; apps/electron/test/desktop-native-wave7.test.ts, apps/electron/test/desktop-wave7-glue.test.ts; M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.menu-compact",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; Wave 7 107ff633: apps/electron/desktop/app-menu.ts (`Toggle Compact`), apps/electron/desktop/native-runtime.ts (`channels.menuToggleCompact`), apps/electron/src/tasks/use-desktop-menu-actions.ts; apps/electron/test/desktop-native-wave7.test.ts, apps/electron/test/desktop-wave7-glue.test.ts; M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.menu-diagnostics",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; apps/electron/desktop/app-menu.ts (`Window > Diagnostics`, `CommandOrControl+Shift+D`), apps/electron/desktop/diagnostics-window.ts; apps/electron/test/diagnostics-window.test.ts (`builds Window > Diagnostics menu with CmdOrCtrl+Shift+D and skips menu in scratch mode`, `manages single-instance Diagnostics BrowserWindow, bounds persistence, scratch isolation, and broadcasts`, `wires diagnostics IPC channels without closing shared transport on secondary window destruction`); M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.menu-edit",
    rewriteCitation:
      'decision:L3-2026-11-25-surfaces-wave6-esc-batch1; apps/electron/desktop/app-menu.ts (`{ role: "editMenu" }`); apps/electron/test/diagnostics-window.test.ts (`builds Window > Diagnostics menu with CmdOrCtrl+Shift+D and skips menu in scratch mode` asserting native `editMenu` role on darwin and non-darwin templates); M8-5 stock check in docs/units/M8-5-checklist.md.',
  },
  {
    id: "electron.native.menu-quick-add",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; Wave 7 107ff633: apps/electron/desktop/app-menu.ts (`Quick Add`, `CommandOrControl+N`), apps/electron/desktop/native-runtime.ts (`channels.menuQuickAdd`), apps/electron/src/tasks/use-desktop-menu-actions.ts; apps/electron/test/desktop-native-wave7.test.ts, apps/electron/test/desktop-wave7-glue.test.ts; M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.menu-show",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; Wave 7 107ff633: apps/electron/desktop/app-menu.ts (`Show Todo`), apps/electron/desktop/native-runtime.ts, apps/electron/desktop/window-lifecycle.ts; apps/electron/test/desktop-native-wave7.test.ts, apps/electron/test/desktop-wave7-glue.test.ts; M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.menu-theme",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; Wave 7 107ff633: apps/electron/desktop/app-menu.ts (`Toggle Appearance`, `CommandOrControl+Shift+L` scoped outside Diagnostics window), apps/electron/desktop/native-runtime.ts, apps/electron/src/tasks/use-desktop-menu-actions.ts; apps/electron/test/desktop-native-wave7.test.ts, apps/electron/test/desktop-wave7-glue.test.ts; M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.menu-view",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; Wave 7 107ff633: apps/electron/desktop/app-menu.ts (`View` submenu with reload, devtools, zoom, fullscreen roles alongside `Toggle Compact` and `Toggle Appearance`); apps/electron/test/desktop-native-wave7.test.ts; M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.menu-window",
    rewriteCitation:
      'decision:L3-2026-11-25-surfaces-wave6-esc-batch1; apps/electron/desktop/app-menu.ts (`role: "windowMenu"`, `minimize`, `zoom`, `front`); apps/electron/test/diagnostics-window.test.ts (`builds Window > Diagnostics menu with CmdOrCtrl+Shift+D and skips menu in scratch mode` asserting `windowMenu`, `minimize`, `zoom`, and macOS `front` roles); M8-5 stock check in docs/units/M8-5-checklist.md.',
  },
  {
    id: "electron.native.navigation-guard",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; apps/electron/desktop/browser-policy.ts (`installBrowserPolicy`), apps/electron/desktop/asset-policy.ts, apps/electron/desktop/ipc.ts; apps/electron/test/desktop.test.ts (`installBrowserPolicy denies external popups, blocks foreign navigation/redirects/webviews/downloads, and denies permissions`, `refuses outside files, symlink escapes, subframes and foreign network requests`); M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.notification-click",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; apps/electron/desktop/notifications.ts, apps/electron/desktop/main.ts (restore/show/focus window), apps/electron/desktop/ipc.ts; apps/electron/test/desktop-notifications.test.ts (`focuses the window, clears tracking, and emits click metadata once on notification click`, `wires notification IPC handlers and teardown cleanly in installBridge`); M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.notification-failure",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; apps/electron/desktop/notifications.ts (`NOTIFICATION_FAILURE_GUIDANCE`, active map cleanup on throw or failed event); apps/electron/test/desktop-notifications.test.ts (`surfaces guidance and clears tracked notification on sync or async failure, recovering on show`); M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.notification-restore",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; apps/electron/desktop/notifications.ts (`clear(generation)` closing active notifications and resetting delivered generation/seq); apps/electron/test/desktop-notifications.test.ts (`closes outstanding notifications on restore clear and allows the same seq in a new generation`); M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.safe-storage",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; Wave 7 107ff633: apps/electron/desktop/credentials.ts (corrupt-ciphertext unlink/recovery on load, 0o600 ciphertext persistence, sign-out clear); apps/electron/test/desktop.test.ts, apps/electron/test/desktop-native-wave7.test.ts; M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.session-draft-persistence",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; Wave 7 107ff633: apps/electron/desktop/desktop-state.ts, apps/electron/src/tasks/quick-add-draft-persistence.ts, apps/electron/src/session/session-state-persistence.ts; apps/electron/test/desktop-native-wave7.test.ts, apps/electron/test/desktop-wave7-glue.test.ts; M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.snapshot-reveal",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; docs/units/M6-9.md; apps/electron/desktop/desktop-shell-paths.ts (`resolveContainedSnapshotPath`, `revealSnapshot`), apps/electron/desktop/ipc.ts (`channels.revealSnapshot`); apps/electron/test/desktop-shell-paths.test.ts (`pins Snapshot reveal paths in main to <canonicalSnapshotsRoot>/<uuid>.sqlite and rejects foreign or manifest paths`, `enforces isTrustedAppFrame, input validation, and headless OS shell isolation on desktop IPC channels`); M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
  {
    id: "electron.native.window-lifecycle",
    rewriteCitation:
      "decision:L3-2026-11-25-surfaces-wave6-esc-batch1; Wave 7 107ff633: apps/electron/desktop/window-lifecycle.ts (`createWindowLifecycleController`: darwin close-hides-instead-of-quit, activate reopens main window, before-quit disposal); apps/electron/test/desktop-native-wave7.test.ts, apps/electron/test/desktop-wave7-glue.test.ts; M8-5 stock check in docs/units/M8-5-checklist.md.",
  },
];

export const BUCKET_C_LACKING_TEST_GAPS: readonly BucketCLackingTestGap[] = [];

/** Builds the honest Bucket C evidence fragment for verified native rows only. */
export function buildBucketCEvidenceFragment(
  electronRows: readonly Capability[],
): Track3EvidenceBuildResult {
  const verifiedIds = BUCKET_C_VERIFIED_RECEIPTS.map((r) => r.id);
  const gapIds = BUCKET_C_LACKING_TEST_GAPS.map((g) => g.id);
  const implementedSet = new Set<string>(BUCKET_C_IMPLEMENTED_NATIVE);
  const overlap = verifiedIds.filter((id) => gapIds.includes(id));
  if (overlap.length > 0) {
    throw new Error(`Bucket C verified/gap overlap: ${overlap.join(", ")}`);
  }
  const combined = new Set([...verifiedIds, ...gapIds]);
  if (
    combined.size !== implementedSet.size ||
    [...combined].some((id) => !implementedSet.has(id))
  ) {
    throw new Error(
      "Bucket C verified + gap rows must match BUCKET_C_IMPLEMENTED_NATIVE.",
    );
  }

  const rowMap = new Map(electronRows.map((row) => [row.id, row]));
  const receipts: Track3RowReceipt[] = BUCKET_C_VERIFIED_RECEIPTS.map(
    (spec) => {
      const row = rowMap.get(spec.id);
      if (!row) {
        throw new Error(
          `Missing electron row for Bucket C receipt: ${spec.id}`,
        );
      }
      return {
        id: spec.id,
        candidateCitation: `d9a9ef9a:${row.source} (decision:L3-2026-11-25-surfaces-wave6-esc-batch1 / RW-2 source reference + M8-5 real-OS check)`,
        rewriteCitation: spec.rewriteCitation,
      };
    },
  );

  return buildTrack3EvidenceFragment({
    electronRows,
    receipts,
  });
}
