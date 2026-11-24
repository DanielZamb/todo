import { ProfileId } from "@todo/domain";
import { Schema } from "effect";
import { deletedProfile, liveProfile } from "../authority/profiles.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

/** How many Profile names Diagnostics lists in each list. */
export const diagnosticProfileLimit = 128;

const Named = Schema.Struct({ id: ProfileId, name: Schema.String });
export type NamedProfile = typeof Named.Type;
const decodeNamed = Schema.decodeUnknownSync(Schema.Array(Named));
const decodeCount = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    }),
  ),
);

/**
 * The Profiles by name, in two lists, each at most `limit` and ordered by name:
 * the ones in use, and the ones deleted (a tombstone is a committed
 * ProfileDeleted row; the Profile row stays, so its name can still label old
 * operations). Each list says how many names it left out. Candidate 15
 * `store/diagnostics.ts:241-250, 370-371`.
 */
export function readProfileNames(
  reader: ReadLease,
  limit = diagnosticProfileLimit,
) {
  const total = (predicate: string) =>
    decodeCount(
      reader.all(`SELECT count(*) AS count FROM profiles WHERE ${predicate}`),
    )[0]?.count ?? 0;
  const list = (predicate: string) =>
    decodeNamed(
      reader.all(
        `SELECT id, name FROM profiles WHERE ${predicate} ORDER BY name LIMIT ?`,
        limit,
      ),
    );
  const active = list(liveProfile);
  const deleted = list(deletedProfile);
  return {
    active,
    omittedActive: Math.max(0, total(liveProfile) - active.length),
    deleted,
    omittedDeleted: Math.max(0, total(deletedProfile) - deleted.length),
  };
}
