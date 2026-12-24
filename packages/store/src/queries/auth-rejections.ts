import {
  AuthAttemptRejected,
  AuthRejection,
  type AuthRejectionPage,
  type AuthRejectionQuery,
  authRejectionLimits,
} from "@todo/domain/history";
import { Schema } from "effect";
import type { ReadLease } from "../sqlite/transactions.ts";

const decodeRow = Schema.decodeUnknownSync(
  Schema.StructWithRest(
    Schema.Struct({
      event: Schema.fromJsonString(AuthAttemptRejected),
      actor_label: Schema.NullOr(Schema.String),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
);
const decodeRejection = Schema.decodeUnknownSync(AuthRejection);

/** Refused sign-ins and access attempts, newest first, older than `before` when it is given. */
export function authRejectionPage(
  reader: ReadLease,
  { limit = authRejectionLimits.default, before }: AuthRejectionQuery,
): AuthRejectionPage {
  // One row past the page says whether there is an older one.
  const rows = reader.all(
    `SELECT seq, actor, actor_kind, actor_label, profile, event FROM op_log
      WHERE outcome = 'rejected' AND reason = 'auth'
        AND json_extract(event, '$.kind') = 'AuthAttemptRejected' AND seq < ?
      ORDER BY seq DESC LIMIT ?`,
    before ?? Number.MAX_SAFE_INTEGER,
    limit + 1,
  );
  const rejections = rows.slice(0, limit).map((row) => {
    const { event, actor_label, ...rest } = decodeRow(row);
    return decodeRejection({
      ...rest,
      occurred_at: event.occurred_at,
      action: event.action,
      detail: event.detail,
      ...(actor_label !== null && { actor_label }),
    });
  });
  return {
    rejections,
    next_before: rows.length > limit ? (rejections.at(-1)?.seq ?? null) : null,
  };
}
