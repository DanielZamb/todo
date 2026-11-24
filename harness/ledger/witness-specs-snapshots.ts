import { matchesM63Step } from "../src/oracle-m63-steps.ts";
import type { WitnessSpec } from "./witness-specs.ts";
import { attachmentsKey } from "./witness-specs-attachments.ts";

const value = (literal: string | number) =>
  ({ kind: "value", value: literal }) as const;

/**
 * Since P1 7fd79a4f the rewrite also writes `snapshots/purged.json` at Purge, where
 * candidate 15 writes it only at Restore (decisions.md, 2026-11-22 01:26: an approved
 * erasure guarantee beyond parity). The Snapshot folder holds that file, so its entry
 * count is one more on the rewrite in the one listing that follows the Purge. The file
 * is not a manifest (a manifest is a lowercase UUID and `.json`), so no other leaf shows it.
 */
export const purgeJournalFilesPath = ["snap-files-purged", "/files"] as const;

export const snapshotPurgeJournal: WitnessSpec = {
  appliesTo: (step) =>
    step.id === purgeJournalFilesPath[0] && matchesM63Step(step),
  locations: [
    {
      path: purgeJournalFilesPath[1],
      candidate: value(8),
      rewrite: value(9),
    },
  ],
};

/** The Ledger rows of the M6-3 CLI Scenarios that carry a witness spec of their own. */
export const m63CliSpecs: readonly (readonly [string, WitnessSpec])[] = [
  ["cli.json.empty-attachments-key", attachmentsKey],
  ["http.snapshots.purged-journal-at-purge", snapshotPurgeJournal],
];
