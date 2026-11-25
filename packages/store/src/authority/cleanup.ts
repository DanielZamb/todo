import { Instant } from "@todo/domain";
import { Schema } from "effect";
import { type Store, withWriter } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { schedulerActor } from "./actor.ts";
import { authChanged } from "./audit.ts";
import { isExpired } from "./model.ts";

const decodeExpiries = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({ id: Schema.NonEmptyString, expires_at: Instant }),
  ),
);

type ExpiryRow = { readonly id: string; readonly expires_at: Instant };

export interface CredentialCleanupPass {
  readonly deleted: number;
  readonly nextExpiry: number | null;
}

function expiries(reader: ReadLease): readonly ExpiryRow[] {
  return decodeExpiries(reader.all("SELECT id, expires_at FROM credentials"));
}

// A wake-on-issue pass or poll is not a user-facing storage observation.
const quiet = () => undefined;

function earliestExpiry(rows: readonly ExpiryRow[]): number | null {
  // Times, not text: see `isExpired`.
  return rows.reduce<number | null>((next, { expires_at }) => {
    const at = Date.parse(expires_at);
    return next === null ? at : Math.min(next, at);
  }, null);
}

function partitionExpiries(rows: readonly ExpiryRow[], time: number) {
  const expired: ExpiryRow[] = [];
  let nextExpiry: number | null = null;
  for (const row of rows) {
    if (isExpired(row, time)) {
      expired.push(row);
    } else {
      const at = Date.parse(row.expires_at);
      if (nextExpiry === null || at < nextExpiry) nextExpiry = at;
    }
  }
  return { expired, nextExpiry };
}

/**
 * When the first credential, of any kind and revoked or not, expires, or null
 * when there are none. Candidate 15 `auth.nextExpiry`.
 */
export function nextCredentialExpiry(store: Store): number | null {
  return earliestExpiry(store.readCut(expiries, quiet).value);
}

/**
 * Deletes every credential whose expiry is at or before now and returns both
 * how many it deleted and the earliest remaining expiry (or null when empty),
 * in one quiet `readCut` when idle and one `Writer` pass when due.
 */
export function runCredentialCleanup(
  store: Store,
  now: () => number,
): CredentialCleanupPass {
  const time = now();
  const initial = partitionExpiries(store.readCut(expiries, quiet).value, time);
  if (initial.expired.length === 0) {
    return { deleted: 0, nextExpiry: initial.nextExpiry };
  }
  return withWriter(store, (writer) => {
    const { expired, nextExpiry } = partitionExpiries(expiries(writer), time);
    for (const { id } of expired)
      writer.run("DELETE FROM credentials WHERE id = ?", id);
    if (expired.length > 0)
      authChanged(writer, {
        action: "cleanupExpired",
        actor: schedulerActor,
        profile: null,
        time,
      });
    return { deleted: expired.length, nextExpiry };
  });
}

/**
 * Deletes every credential whose expiry is at or before now and returns how
 * many it deleted. A pass that deleted any records one `cleanupExpired`
 * AuthChanged row for the scheduler; a pass that deleted none writes nothing,
 * and takes the Writer only when something is due. From then on a bearer for
 * a deleted credential is `invalid_credential`, not `expired`. Candidate 15
 * `auth.cleanupExpired`.
 */
export function pruneExpiredCredentials(
  store: Store,
  now: () => number,
): number {
  return runCredentialCleanup(store, now).deleted;
}
