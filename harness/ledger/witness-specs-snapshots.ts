import { matchesM63Step } from "../src/oracle-m63-steps.ts";
import type { WitnessSpec } from "./witness-specs.ts";
import { attachmentsKey } from "./witness-specs-attachments.ts";

const value = (literal: string | number) =>
  ({ kind: "value", value: literal }) as const;

/** The step whose refusal the rewrite words differently, and nowhere else. */
export const snapshotFaultStep = "snap-force-fault";

/**
 * TEMPORARY. Candidate 15 refuses the Purge when an older Snapshot's checksum
 * fails with `invalid_snapshot` and a message naming the Snapshot (shown here as
 * the token the Driver puts in its place, see `m63.snapshot`). The rewrite
 * answers HTTP 500, so its CLI exits 1. PLATFORM P2
 * fc31e89c-a6a5-4f5b-ba48-2d11447f73b9 retires this row: the server refuses with
 * a typed 4xx and the CLI maps it to exit 2 with candidate 15's text.
 */
export const snapshotFaultPaths = [
  ["/exitCode", 2, 1],
  ["/output/value/code", "invalid_snapshot", "runtime_error"],
  [
    "/output/value/message",
    "Snapshot <snapshot> checksum mismatch; Purge stopped",
    "The Todo command failed.",
  ],
  ["/output/value/exit_code", 2, 1],
  ["/output/value/exit_meaning", "validation or usage", "runtime failure"],
] as const;

export const snapshotFault: WitnessSpec = {
  appliesTo: (step) => step.id === snapshotFaultStep && matchesM63Step(step),
  locations: snapshotFaultPaths.map(([path, candidate, rewrite]) => ({
    path,
    candidate: value(candidate),
    rewrite: value(rewrite),
  })),
};

/**
 * The daily Snapshot's position, at its place in each listing of the files step
 * (newest first, so after every Snapshot the Scenario made; `dr-files` of
 * http-m65-delete-rules lists the daily one alone, and the `dl-files-*` listings of http-m65-delete place it
 * at the index each shows). Candidate 15 takes
 * its daily Snapshot when its server starts, which is before the session's first
 * `init` (seq 0); the rewrite takes it right after the first `init` commits
 * (seq 1): M6-4.md, "The first daily Snapshot follows the first `init`", L2 and L3,
 * 2026-11-22. Every other position of every listing is compared literally.
 */
export const dailySeqPaths = [
  ["snap-files-existing", "/snapshots/1/seq"],
  ["snap-files-newer", "/snapshots/2/seq"],
  ["snap-files-fault", "/snapshots/2/seq"],
  ["snap-files-purged", "/snapshots/3/seq"],
  ["dr-files", "/snapshots/0/seq"],
  ["dl-files-before", "/snapshots/0/seq"],
  ["dl-files-dry", "/snapshots/0/seq"],
  ["dl-files-after", "/snapshots/1/seq"],
  ["dl-files-restored", "/snapshots/2/seq"],
  ["dl-files-second", "/snapshots/3/seq"],
  ["dl-files-end", "/snapshots/3/seq"],
  ["dl-files-matrix", "/snapshots/3/seq"],
] as const;

export const snapshotDailySeq: WitnessSpec = {
  appliesTo: (step) =>
    dailySeqPaths.some(([id]) => id === step.id) && matchesM63Step(step),
  locations: dailySeqPaths.map(([id, path]) => ({
    path,
    appliesTo: (step) => step.id === id,
    candidate: value(0),
    rewrite: value(1),
  })),
};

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
  ["cli.error.rm-force.snapshot-checksum", snapshotFault],
  ["http.snapshots.daily-after-init", snapshotDailySeq],
  ["http.snapshots.purged-journal-at-purge", snapshotPurgeJournal],
];
