import { CredentialInfo } from "@todo/domain/credentials";
import { Schema } from "effect";
import { isExpired } from "../authority/model.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

/** How many credentials Diagnostics lists; the rest are counted, not listed. */
export const diagnosticCredentialLimit = 128;

const columns = "id,kind,name,profile,scope,created_at,expires_at,revoked_at";
const decodeCredentials = Schema.decodeUnknownSync(
  Schema.Array(CredentialInfo),
);

/**
 * From credentials already in the order Diagnostics lists them, the ones that
 * are in force at `now`: not revoked, and not expired by the one rule
 * (`isExpired`, so a credential is out at exactly its expiry and a fractional
 * Instant is ordered as a time). `total` counts all of them, so a caller can
 * say how many the `limit` left out.
 */
export function selectActiveCredentials(
  credentials: readonly CredentialInfo[],
  now: number,
  limit: number,
) {
  const active = credentials.filter(
    (credential) =>
      credential.revoked_at === null && !isExpired(credential, now),
  );
  return { credentials: active.slice(0, limit), total: active.length };
}

/**
 * The credentials in force, for Diagnostics: ordered by kind, name (a Session
 * has none, so it sorts first) and id, as candidate 15 `store/diagnostics.ts`
 * did, at most `limit` of them, with the total in force. Candidate 15 asked
 * SQLite for `julianday(expires_at) > julianday(now)`; the one rule is applied
 * here instead.
 */
export function readActiveCredentials(
  reader: ReadLease,
  now: number,
  limit = diagnosticCredentialLimit,
) {
  return selectActiveCredentials(
    decodeCredentials(
      reader.all(
        `SELECT ${columns} FROM credentials WHERE revoked_at IS NULL ORDER BY kind, name, id`,
      ),
    ),
    now,
    limit,
  );
}
