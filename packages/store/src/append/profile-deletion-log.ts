import type {
  Instant,
  Profile,
  ProfileDeletionRefusalCode,
  ProfileId,
} from "@todo/domain";
import type {
  ProfileDeleted,
  ProfileDeletionRejected,
} from "@todo/domain/history";
import type { WriteLease } from "../sqlite/transactions.ts";

type Deleted = typeof ProfileDeleted.Type;
type Rejected = typeof ProfileDeletionRejected.Type;

function insertedSequence(inserted: { lastInsertRowid: number | bigint }) {
  const seq = Number(inserted.lastInsertRowid);
  if (!Number.isSafeInteger(seq) || seq <= 0)
    throw new Error("Invalid Operation log sequence");
  return seq;
}

/** The tombstone: a committed ProfileDeleted row hides the Profile from every read. */
export function recordProfileDeleted(
  writer: WriteLease,
  actor: string,
  occurred_at: Instant,
  profile: Profile,
  access_token_ids: readonly string[],
) {
  const event: Deleted = {
    kind: "ProfileDeleted",
    entity_version: 1,
    occurred_at,
    profile,
    access_token_ids,
  };
  return insertedSequence(
    writer.run(
      `INSERT INTO op_log(actor, profile, entity_version, event, outcome)
       VALUES (?, ?, 1, ?, 'committed')`,
      actor,
      profile.id,
      JSON.stringify(event),
    ),
  );
}

/** A refused deletion of an existing Profile, kept in History with its reason. */
export function recordProfileDeletionRejected(
  writer: WriteLease,
  actor: string,
  profile: ProfileId,
  occurred_at: Instant,
  code: ProfileDeletionRefusalCode,
  visible_task_count: number,
) {
  const event: Rejected = {
    kind: "ProfileDeletionRejected",
    entity_version: 1,
    occurred_at,
    code,
    visible_task_count,
  };
  return insertedSequence(
    writer.run(
      `INSERT INTO op_log(actor, profile, entity_version, event, outcome, reason)
       VALUES (?, ?, 1, ?, 'rejected', ?)`,
      actor,
      profile,
      JSON.stringify(event),
      code,
    ),
  );
}
