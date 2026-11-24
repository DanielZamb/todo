import { Instant } from "@todo/domain";
import { readPublicPosition } from "../sqlite/generation.ts";
import type { Store } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { readStorageBytes } from "./bytes.ts";
import {
  readAttachmentFacts,
  readEntityCounts,
  readTableCounts,
} from "./counts.ts";
import { readActiveCredentials } from "./credentials.ts";
import {
  type RecentOperation,
  readNewestSeq,
  readOperationCounts,
  readOperationsSince,
  readRecentOperations,
} from "./operations.ts";
import { readProfileNames } from "./profiles.ts";
import {
  type LastReminderFired,
  readLastReminderFired,
  readPendingReminders,
} from "./reminders.ts";
import { readSnapshotFacts, type SnapshotFacts } from "./snapshots.ts";

/** Everything one Diagnostics read takes from the store, in one cut. */
export interface DiagnosticFacts {
  readonly profiles: ReturnType<typeof readProfileNames>;
  readonly bytes: ReturnType<typeof readStorageBytes>;
  readonly attachments: ReturnType<typeof readAttachmentFacts>;
  readonly tables: ReturnType<typeof readTableCounts>;
  readonly entities: ReturnType<typeof readEntityCounts>;
  readonly counts: ReturnType<typeof readOperationCounts>;
  /** How many operations happened in the last minute. */
  readonly lastMinute: number;
  readonly recent: readonly RecentOperation[];
  readonly credentials: ReturnType<typeof readActiveCredentials>;
  readonly pendingReminders: number;
  readonly lastReminderFired: LastReminderFired | null;
  /** The Snapshots, newest first. */
  readonly snapshots: readonly SnapshotFacts[];
  /** The public generation, which a restore changes. */
  readonly generation: string;
  readonly journalPending: boolean;
}

const minute = 60_000;
// A poll once a second is not an observation of the store.
const quiet = () => undefined;

/**
 * All the store reads of Diagnostics over one read lease, so a count and the
 * recent operations agree, plus the sizes of the files beside the database and
 * the Snapshots' manifests, which are files and not rows. `now` is the time of
 * the request, in milliseconds.
 */
export function readDiagnosticFacts(
  store: Store,
  reader: ReadLease,
  now: number,
): DiagnosticFacts {
  return {
    profiles: readProfileNames(reader),
    bytes: readStorageBytes(store),
    attachments: readAttachmentFacts(reader),
    tables: readTableCounts(reader),
    entities: readEntityCounts(reader),
    counts: readOperationCounts(reader),
    lastMinute: readOperationsSince(
      reader,
      Instant.make(new Date(now - minute).toISOString()),
    ),
    recent: readRecentOperations(reader),
    credentials: readActiveCredentials(reader, now),
    pendingReminders: readPendingReminders(reader),
    lastReminderFired: readLastReminderFired(reader),
    snapshots: readSnapshotFacts(store.databasePath),
    generation: readPublicPosition(reader).generation,
    journalPending: store.journalPending(),
  };
}

/**
 * What the once-a-second throughput sampler needs: the Operation log's newest
 * `seq` and the public generation, in one quiet cut. It asks no credential: it
 * is the server reading its own store.
 */
export function readDiagnosticSample(store: Store) {
  return store.readCut(
    (reader) => ({
      seq: readNewestSeq(reader),
      generation: readPublicPosition(reader).generation,
    }),
    quiet,
  ).value;
}
