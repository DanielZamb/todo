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

function expiries(reader: ReadLease) {
  return decodeExpiries(reader.all("SELECT id, expires_at FROM credentials"));
}

// A poll once a second is not an observation of the store.
const quiet = () => undefined;

/**
 * When the first credential, of any kind and revoked or not, expires, or null
 * when there are none. Candidate 15 `auth.nextExpiry`.
 */
export function nextCredentialExpiry(store: Store): number | null {
  const { value } = store.readCut(expiries, quiet);
  // Times, not text: see `isExpired`.
  return value.reduce<number | null>((next, { expires_at }) => {
    const at = Date.parse(expires_at);
    return next === null ? at : Math.min(next, at);
  }, null);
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
  const time = now();
  const due = store
    .readCut(expiries, quiet)
    .value.some((credential) => isExpired(credential, time));
  if (!due) return 0;
  return withWriter(store, (writer) => {
    const expired = expiries(writer).filter((credential) =>
      isExpired(credential, time),
    );
    for (const { id } of expired)
      writer.run("DELETE FROM credentials WHERE id = ?", id);
    if (expired.length > 0)
      authChanged(writer, {
        action: "cleanupExpired",
        actor: schedulerActor,
        profile: null,
        time,
      });
    return expired.length;
  });
}
