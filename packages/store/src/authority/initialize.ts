import { randomUUID } from "node:crypto";
import { inputLimits, ProfileId } from "@todo/domain";
import { Schema } from "effect";
import {
  type PublicPosition,
  readPublicPosition,
} from "../sqlite/generation.ts";
import { type Store, withWriter } from "../sqlite/store.ts";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";
import { anonymousActor, ownerActor } from "./actor.ts";
import { authChanged, authRejected } from "./audit.ts";
import { instant } from "./model.ts";
import { hashOwnerPassphrase, isOwnerPassphrase } from "./owner-passphrase.ts";
import { hasLiveProfile, hasProfileId } from "./profiles.ts";
import { ownerHash } from "./sign-in.ts";

export interface InitializeInput {
  readonly profile: string;
  readonly passphrase?: string;
}

export type InitializeResult =
  | {
      readonly kind: "initialized";
      readonly operation_position?: PublicPosition;
    }
  | {
      readonly kind: "refused";
      readonly code: "invalid_passphrase" | "owner_exists";
    }
  | {
      readonly kind: "refused";
      readonly code: "invalid_profile";
      readonly reason: "empty" | "too_long";
    };

const profileId = Schema.decodeUnknownSync(ProfileId);

/** Why a new Profile cannot have this name. An existing one keeps a name that is now too long. */
function nameRefusal(reader: ReadLease, profile: string) {
  if (hasLiveProfile(reader, profile)) return undefined;
  if (profile.length > 0 && profile.length <= inputLimits.name)
    return undefined;
  return {
    kind: "refused",
    code: "invalid_profile",
    reason: profile.length === 0 ? "empty" : "too_long",
  } as const;
}

function ensureProfile(writer: WriteLease, profile: string, time: number) {
  if (hasLiveProfile(writer, profile)) return;
  const id = profileId(profile);
  const at = instant(time);
  writer.run(
    "INSERT INTO profiles(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
    hasProfileId(writer, id) ? profileId(randomUUID()) : id,
    profile,
    at,
    at,
  );
}

/**
 * Sets the Owner's passphrase, when one is given, and creates the Profile if it is missing, in one transaction: a
 * refused Profile name leaves no Owner behind, whose `owner_exists` would then refuse the corrected retry.
 */
export async function initializeOwnerAndProfile(
  store: Store,
  { profile, passphrase }: InitializeInput,
  now: () => number = Date.now,
): Promise<InitializeResult> {
  if (passphrase === undefined)
    return withWriter(store, (writer): InitializeResult => {
      const refused = nameRefusal(writer, profile);
      if (refused) return refused;
      ensureProfile(writer, profile, now());
      return { kind: "initialized" };
    });

  const attempt = () =>
    ({
      action: "setupOwner",
      actor: anonymousActor,
      profile: null,
      time: now(),
    }) as const;
  if (!isOwnerPassphrase(passphrase)) {
    withWriter(store, (writer) =>
      authRejected(writer, attempt(), "invalid_request"),
    );
    return { kind: "refused", code: "invalid_passphrase" };
  }
  if (store.readCut(ownerHash).value !== null) {
    withWriter(store, (writer) =>
      authRejected(writer, attempt(), "owner_exists"),
    );
    return { kind: "refused", code: "owner_exists" };
  }
  const invalid = store.readCut((reader) => nameRefusal(reader, profile)).value;
  if (invalid) return invalid;
  const hash = await hashOwnerPassphrase(passphrase);
  return withWriter(store, (writer): InitializeResult => {
    const record = attempt();
    if (ownerHash(writer) !== null) {
      authRejected(writer, record, "owner_exists");
      return { kind: "refused", code: "owner_exists" };
    }
    // The Profile that had this name may have been deleted while the passphrase was hashed.
    const refused = nameRefusal(writer, profile);
    if (refused) return refused;
    writer.run("INSERT INTO owner VALUES (1, ?)", hash);
    const seq = authChanged(writer, { ...record, actor: ownerActor });
    ensureProfile(writer, profile, record.time);
    return {
      kind: "initialized",
      operation_position: readPublicPosition(writer, seq),
    };
  });
}
