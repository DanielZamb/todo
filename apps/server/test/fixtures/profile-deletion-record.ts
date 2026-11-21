import type { Instant, Profile } from "@todo/domain";
import type { CommittedOperation } from "@todo/domain/history";
import type { Store } from "@todo/store";
import { withWriter } from "../../../../packages/store/src/sqlite/store.ts";

export const profileDeletionEvent = (
  profile: Profile,
  time: Instant,
  tokenIds: readonly string[],
) =>
  ({
    kind: "ProfileDeleted",
    entity_version: 1,
    occurred_at: time,
    profile,
    access_token_ids: tokenIds,
  }) satisfies Extract<
    (typeof CommittedOperation.Type)["event"],
    { kind: "ProfileDeleted" }
  >;

// M6 owns Profile deletion. Retain the Profile row and write only the committed
// tombstone and credential revocation to exercise the real Store read boundary.
export function recordProfileDeletion(
  store: Store,
  profile: Profile,
  time: Instant,
  tokenIds: readonly string[],
) {
  return withWriter(store, (writer) => {
    const event = profileDeletionEvent(profile, time, tokenIds);
    const { lastInsertRowid } = writer.run(
      `INSERT INTO op_log(actor, profile, entity_version, event, outcome)
       VALUES ('scratch-owner', ?, 1, ?, 'committed')`,
      profile.id,
      JSON.stringify(event),
    );
    writer.run(
      "UPDATE credentials SET revoked_at = ? WHERE profile = ? AND revoked_at IS NULL",
      time,
      profile.id,
    );
    return Number(lastInsertRowid);
  });
}
