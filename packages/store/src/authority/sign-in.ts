import { inputLimits } from "@todo/domain";
import type { Store } from "../sqlite/store.ts";
import { withWriter } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { anonymousActor, ownerActor } from "./actor.ts";
import { authChanged, authRejected } from "./audit.ts";
import { insertCredential } from "./credentials.ts";
import { instant, notifyCredentialIssued, refused } from "./model.ts";

const maxAdmissions = 4;
const failureLimit = 10;
const lockDuration = 60 * 60 * 1000;
const sessionDuration = 7 * 24 * 60 * 60 * 1000;

export function ownerHash(reader: ReadLease): string | null {
  const [row] = reader.all(
    "SELECT passphrase_hash FROM owner WHERE singleton = 1",
  );
  if (row === undefined) return null;
  if (
    typeof row === "object" &&
    row !== null &&
    "passphrase_hash" in row &&
    typeof row.passphrase_hash === "string"
  )
    return row.passphrase_hash;
  throw new Error("Invalid stored owner passphrase hash");
}

function lockedUntil(reader: ReadLease, time: number): number | null {
  const failures = reader.all(
    `SELECT json_extract(event, '$.occurred_at') AS occurred_at
      FROM op_log WHERE profile IS NULL AND outcome = 'rejected' AND reason = 'auth'
        AND json_extract(event, '$.kind') = 'AuthAttemptRejected'
        AND json_extract(event, '$.action') = 'signIn'
        AND json_extract(event, '$.detail') = 'invalid_passphrase'
        AND seq > coalesce((
          SELECT max(seq) FROM op_log WHERE profile IS NULL AND outcome = 'committed'
            AND json_extract(event, '$.kind') = 'AuthChanged'
            AND json_extract(event, '$.action') IN ('setupOwner', 'signIn', 'resetPassphrase')
        ), 0)
      ORDER BY seq`,
  );
  let count = 0;
  let until: number | null = null;
  for (const failure of failures) {
    if (
      typeof failure !== "object" ||
      failure === null ||
      !("occurred_at" in failure) ||
      typeof failure.occurred_at !== "string"
    )
      throw new Error("Invalid sign-in refusal timestamp");
    const recorded = Date.parse(failure.occurred_at);
    if (!Number.isFinite(recorded))
      throw new Error("Invalid sign-in refusal timestamp");
    if (until !== null && recorded >= until) {
      count = 0;
      until = null;
    }
    count++;
    if (count === failureLimit) until = recorded + lockDuration;
  }
  return until !== null && time < until ? until : null;
}

export function signInFor(
  store: Store,
  now: () => number,
  onCredentialIssued?: (expiresAtMs: number) => void,
) {
  let queue: Promise<unknown> = Promise.resolve();
  let admitted = 0;

  return async (passphrase: string) => {
    const time = now();
    const attempt = {
      action: "signIn",
      actor: anonymousActor,
      profile: null,
      time,
    } as const;
    const reject = (detail: "sign_in_busy" | "invalid_request") => {
      withWriter(store, (writer) => authRejected(writer, attempt, detail));
      return refused(detail);
    };
    if (!passphrase || passphrase.length > inputLimits.passphrase)
      return reject("invalid_request");
    if (admitted >= maxAdmissions) return reject("sign_in_busy");
    admitted++;
    const verification = queue.then(async () => {
      const { value: current } = store.readCut((reader) => ({
        until: lockedUntil(reader, time),
        hash: ownerHash(reader),
      }));
      const verified =
        current.until === null &&
        current.hash !== null &&
        (await Bun.password.verify(passphrase, current.hash));
      const result = withWriter(store, (writer) => {
        const until = lockedUntil(writer, time);
        if (until !== null) {
          authRejected(writer, attempt, "sign_in_locked");
          return {
            kind: "auth_refused",
            detail: "sign_in_locked",
            lockedUntil: instant(until),
          } as const;
        }
        if (!verified || ownerHash(writer) !== current.hash) {
          authRejected(writer, attempt, "invalid_passphrase");
          return refused("invalid_passphrase");
        }
        const issued = insertCredential(writer, time, {
          kind: "session",
          name: null,
          profile: null,
          scope: "read-write",
          expires_at: instant(time + sessionDuration),
        });
        authChanged(writer, { ...attempt, actor: ownerActor }, issued.id);
        return { kind: "issued", issued } as const;
      });
      if (result.kind === "issued")
        notifyCredentialIssued(onCredentialIssued, result.issued.expires_at);
      return result;
    });
    queue = verification.catch(() => undefined);
    try {
      return await verification;
    } finally {
      admitted--;
    }
  };
}
