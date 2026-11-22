import { randomUUID } from "node:crypto";
import { inputLimits, ProfileId } from "@todo/domain";
import { Schema } from "effect";
import {
  type PublicPosition,
  readPublicPosition,
} from "../sqlite/generation.ts";
import { type Store, withWriter } from "../sqlite/store.ts";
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

export async function initializeOwnerAndProfile(
  store: Store,
  { profile, passphrase }: InitializeInput,
  now: () => number = Date.now,
): Promise<InitializeResult> {
  let initialized: InitializeResult = { kind: "initialized" };
  if (passphrase !== undefined) {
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
    const hash = await hashOwnerPassphrase(passphrase);
    const position = withWriter(store, (writer) => {
      const record = attempt();
      if (ownerHash(writer) !== null) {
        authRejected(writer, record, "owner_exists");
        return null;
      }
      writer.run("INSERT INTO owner VALUES (1, ?)", hash);
      const seq = authChanged(writer, { ...record, actor: ownerActor });
      return readPublicPosition(writer, seq);
    });
    if (position === null) return { kind: "refused", code: "owner_exists" };
    initialized = { kind: "initialized", operation_position: position };
  }

  return withWriter(store, (writer): InitializeResult => {
    if (hasLiveProfile(writer, profile)) return initialized;
    if (profile.length === 0 || profile.length > inputLimits.name)
      return {
        kind: "refused",
        code: "invalid_profile",
        reason: profile.length === 0 ? "empty" : "too_long",
      };
    const time = instant(now());
    const id = profileId(profile);
    writer.run(
      "INSERT INTO profiles(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
      hasProfileId(writer, id) ? profileId(randomUUID()) : id,
      profile,
      time,
      time,
    );
    return initialized;
  });
}
