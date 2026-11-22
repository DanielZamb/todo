import {
  type PublicPosition,
  readPublicPosition,
} from "../sqlite/generation.ts";
import { type Store, withWriter } from "../sqlite/store.ts";
import { anonymousActor, ownerActor } from "./actor.ts";
import { authChanged, authRejected } from "./audit.ts";
import { instant } from "./model.ts";
import { hashOwnerPassphrase, isOwnerPassphrase } from "./owner-passphrase.ts";
import { ownerHash } from "./sign-in.ts";

export type ResetResult =
  | {
      readonly kind: "reset";
      readonly sessions_revoked: number;
      readonly operation_position: PublicPosition;
    }
  | {
      readonly kind: "refused";
      readonly code: "invalid_passphrase" | "owner_missing";
    };

/**
 * Replaces the Owner's passphrase, ends any sign-in lock and revokes every
 * Session that is not already revoked, counting them. Access Tokens are kept.
 * Only code that already holds the socket calls it; the CLI proves the macOS
 * account password first. Candidate 15 `auth.resetPassphrase` (auth.ts:875-905).
 *
 * A passphrase outside 12 to 1,024 characters, or no Owner yet, is refused with
 * one rejected `resetPassphrase` row and nothing else changed. The hash is
 * computed before the Writer is taken; the Owner is checked again inside it.
 */
export async function resetOwnerPassphrase(
  store: Store,
  { passphrase }: { readonly passphrase: string },
  now: () => number = Date.now,
): Promise<ResetResult> {
  const attempt = () =>
    ({
      action: "resetPassphrase",
      actor: anonymousActor,
      profile: null,
      time: now(),
    }) as const;
  const refuse = (code: "invalid_passphrase" | "owner_missing") => {
    withWriter(store, (writer) =>
      authRejected(writer, attempt(), "invalid_request"),
    );
    return { kind: "refused", code } as const;
  };
  if (!isOwnerPassphrase(passphrase)) return refuse("invalid_passphrase");
  if (store.readCut(ownerHash).value === null) return refuse("owner_missing");
  const hash = await hashOwnerPassphrase(passphrase);
  return withWriter(store, (writer): ResetResult => {
    if (ownerHash(writer) === null) {
      authRejected(writer, attempt(), "invalid_request");
      return { kind: "refused", code: "owner_missing" };
    }
    const record = attempt();
    writer.run(
      "UPDATE owner SET passphrase_hash = ? WHERE singleton = 1",
      hash,
    );
    const { changes } = writer.run(
      "UPDATE credentials SET revoked_at = ? WHERE kind = 'session' AND revoked_at IS NULL",
      instant(record.time),
    );
    const seq = authChanged(writer, { ...record, actor: ownerActor });
    return {
      kind: "reset",
      sessions_revoked: changes,
      operation_position: readPublicPosition(writer, seq),
    };
  });
}
