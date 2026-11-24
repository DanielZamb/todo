import type { ProfileId } from "@todo/domain";
import type { AuthAttemptRejected, AuthChanged } from "@todo/domain/history";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";
import type { Actor } from "./actor.ts";
import { instant } from "./model.ts";

type Changed = typeof AuthChanged.Type;
type Rejected = AuthAttemptRejected;

export interface AuthAttempt {
  readonly action: Changed["action"];
  readonly actor: Actor;
  readonly profile: ProfileId | null;
  readonly time: number;
}

export function authChanged(
  writer: WriteLease,
  attempt: AuthAttempt,
  credentialId: string | null = null,
): number {
  const event: Changed = {
    kind: "AuthChanged",
    entity_version: 1,
    action: attempt.action,
    credential_id: credentialId,
    occurred_at: instant(attempt.time),
  };
  const { lastInsertRowid } = writer.run(
    `INSERT INTO op_log(actor, actor_kind, actor_label, profile, entity_version, event, outcome)
     VALUES (?, ?, ?, ?, 1, ?, 'committed')`,
    attempt.actor.id,
    attempt.actor.kind,
    attempt.actor.label ?? null,
    attempt.profile,
    JSON.stringify(event),
  );
  const seq = Number(lastInsertRowid);
  if (!Number.isSafeInteger(seq) || seq <= 0)
    throw new Error("Invalid auth Operation log sequence");
  return seq;
}

export function repeatedAuthRejection(
  reader: ReadLease,
  attempt: AuthAttempt,
  detail: Rejected["detail"],
) {
  if (detail === "invalid_passphrase") return false;
  const minute = Math.floor(attempt.time / 60000) * 60000;
  const [repeat] = reader.all(
    `SELECT 1 FROM op_log WHERE profile IS ? AND actor = ?
       AND outcome = 'rejected' AND reason = 'auth'
       AND json_extract(event, '$.kind') = 'AuthAttemptRejected'
       AND json_extract(event, '$.action') = ?
       AND json_extract(event, '$.detail') = ?
       AND json_extract(event, '$.occurred_at') >= ?
       AND json_extract(event, '$.occurred_at') < ?
     LIMIT 1`,
    attempt.profile,
    attempt.actor.id,
    attempt.action,
    detail,
    instant(minute),
    instant(minute + 60000),
  );
  return repeat !== undefined;
}

export function authRejected(
  writer: WriteLease,
  attempt: AuthAttempt,
  detail: Rejected["detail"],
) {
  if (repeatedAuthRejection(writer, attempt, detail)) return;
  const event: Rejected = {
    kind: "AuthAttemptRejected",
    entity_version: 1,
    action: attempt.action,
    code: "auth",
    detail,
    occurred_at: instant(attempt.time),
  };
  writer.run(
    `INSERT INTO op_log(actor, actor_kind, actor_label, profile, entity_version, event, outcome, reason)
     VALUES (?, ?, ?, ?, 1, ?, 'rejected', 'auth')`,
    attempt.actor.id,
    attempt.actor.kind,
    attempt.actor.label ?? null,
    attempt.profile,
    JSON.stringify(event),
  );
}
