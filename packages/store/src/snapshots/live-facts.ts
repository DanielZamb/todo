import type { TaskId } from "@todo/domain";
import { Schema } from "effect";
import { readPurgedTaskIds } from "../projection/purged-tasks.ts";
import { readPublicPosition } from "../sqlite/generation.ts";
import type { Store } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const decodeCounts = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({ profile: Schema.String, name: Schema.String, count }),
  ),
);
const decodeCleanup = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({ profile_key: Schema.String, task_key: Schema.String }),
  ),
);

export type CleanupRow = ReturnType<typeof decodeCleanup>[number];

/** Task rows per Profile, deleted Tasks included, empty Profiles too. */
export function readTaskCounts(lease: ReadLease) {
  return decodeCounts(
    lease.all(
      `SELECT p.id AS profile, p.name, count(t.id) AS count
       FROM profiles p LEFT JOIN tasks t ON t.profile_id = p.id
       GROUP BY p.id ORDER BY p.id`,
    ),
  );
}

/** What a Restore must know about the live database, from one Read cut. */
export function readLiveFacts(store: Store) {
  const { value, marker } = store.readCut((lease) => ({
    counts: readTaskCounts(lease),
    purged: readPurgedTaskIds(lease) as readonly TaskId[],
    cleanup: decodeCleanup(
      lease.all("SELECT profile_key, task_key FROM attachment_cleanup"),
    ),
    generation: readPublicPosition(lease).generation,
  }));
  return { ...value, seq: marker.seq };
}
