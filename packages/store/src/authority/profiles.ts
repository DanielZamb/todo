import { Profile, type ProfileId } from "@todo/domain";
import { Schema } from "effect";
import { committedProfileDeletion } from "../migrations/0007.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

const decodeProfile = Schema.decodeUnknownSync(Profile);
const decodeDeletion = Schema.decodeUnknownSync(
  Schema.Struct({ deletion_seq: Schema.NullOr(Schema.Int) }),
);
/** A Profile with no committed ProfileDeleted row: SQL over a `profiles` row. */
export const liveProfile = `NOT EXISTS (SELECT 1 FROM op_log WHERE profile = profiles.id AND ${committedProfileDeletion})`;
/** The complement of `liveProfile`: its tombstone is committed. */
export const deletedProfile = `EXISTS (SELECT 1 FROM op_log WHERE profile = profiles.id AND ${committedProfileDeletion})`;

export function classifyProfile(reader: ReadLease, id: ProfileId) {
  const [row] = reader.all(
    `SELECT id, name, created_at, updated_at,
      (SELECT seq FROM op_log WHERE profile = profiles.id AND ${committedProfileDeletion}
       ORDER BY seq DESC LIMIT 1) AS deletion_seq
     FROM profiles WHERE id = ?`,
    id,
  );
  if (row === undefined) return { kind: "absent" } as const;
  const seq = decodeDeletion(row).deletion_seq;
  return seq === null
    ? ({ kind: "present", profile: decodeProfile(row) } as const)
    : ({ kind: "deleted", seq } as const);
}

export function hasProfileId(reader: ReadLease, id: ProfileId) {
  return reader.all("SELECT 1 FROM profiles WHERE id = ?", id).length > 0;
}

export function hasLiveProfile(reader: ReadLease, name: string) {
  return (
    reader.all(
      `SELECT 1 FROM profiles WHERE (id = ? OR name = ?)
       AND ${liveProfile}
       LIMIT 1`,
      name,
      name,
    ).length > 0
  );
}

export function liveProfiles(reader: ReadLease, scope: ProfileId | null) {
  const select = `SELECT id, name, created_at, updated_at FROM profiles WHERE ${liveProfile}`;
  const rows =
    scope === null
      ? reader.all(select)
      : reader.all(`${select} AND id = ?`, scope);
  return rows.map((row) => decodeProfile(row));
}
