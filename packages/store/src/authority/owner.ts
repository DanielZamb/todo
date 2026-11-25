import { InstantInput, NonEmptyNameInput } from "@todo/domain";
import type { TokenOptions } from "@todo/domain/credentials";
import { Schema } from "effect";
import { readPublicPosition } from "../sqlite/generation.ts";
import { type Store, withWriter } from "../sqlite/store.ts";
import type { WriteLease } from "../sqlite/transactions.ts";
import { credentialActor } from "./actor.ts";
import { type AuthAttempt, authChanged, authRejected } from "./audit.ts";
import { insertCredential, tokenList } from "./credentials.ts";
import {
  type AuthObservation,
  type AuthRefusal,
  instant,
  isExpired,
  notifyCredentialIssued,
  refused,
} from "./model.ts";
import { classifyProfile } from "./profiles.ts";
import {
  auditReadRefusal,
  authorizationSpans,
  resolveAuthority,
} from "./resolve.ts";

const tokenDuration = 90 * 24 * 60 * 60 * 1000;
const validName = Schema.is(NonEmptyNameInput);
const validExpiry = Schema.is(InstantInput);
const access = { kind: "owner" } as const;

type OwnerAction = "signOut" | "issueToken" | "revokeToken";
type OwnerAttempt = Omit<AuthAttempt, "action"> & {
  readonly action: OwnerAction;
};

export function ownerOperations(
  store: Store,
  now: () => number,
  observe?: (sample: AuthObservation) => void,
  onCredentialIssued?: (expiresAtMs: number) => void,
) {
  function mutate<A>(
    action: OwnerAction,
    secret: string,
    operation: (writer: WriteLease, attempt: OwnerAttempt) => A,
  ): A | AuthRefusal {
    const spans = authorizationSpans(observe);
    try {
      return withWriter(store, (writer) => {
        const time = now();
        const result = resolveAuthority(
          writer,
          { kind: "secret", secret },
          access,
          time,
          spans.collect,
        );
        if (result.kind === "denied") {
          authRejected(
            writer,
            { action, actor: result.actor, profile: null, time },
            result.refusal.detail,
          );
          return result.refusal;
        }
        return operation(writer, {
          action,
          actor: credentialActor(result.credential),
          profile: null,
          time,
        });
      });
    } finally {
      spans.deliver();
    }
  }

  return {
    listTokens(secret: string) {
      const time = now();
      const spans = authorizationSpans(observe);
      try {
        const { value } = store.readCut((reader) => {
          const result = resolveAuthority(
            reader,
            { kind: "secret", secret },
            access,
            time,
            spans.collect,
          );
          return result.kind === "denied"
            ? result
            : ({ kind: "listed", tokens: tokenList(reader) } as const);
        });
        if (value.kind !== "denied") return value;
        auditReadRefusal(
          store,
          { action: "listTokens", actor: value.actor, profile: null, time },
          value.refusal,
        );
        return value.refusal;
      } finally {
        spans.deliver();
      }
    },
    whoami(secret: string) {
      const time = now();
      const spans = authorizationSpans(observe);
      try {
        const { value } = store.readCut((reader) => {
          const result = resolveAuthority(
            reader,
            { kind: "secret", secret },
            { kind: "discovery" },
            time,
            spans.collect,
          );
          return result.kind === "denied"
            ? result
            : ({ kind: "credential", credential: result.credential } as const);
        });
        if (value.kind !== "denied") return value;
        auditReadRefusal(
          store,
          { action: "authenticate", actor: value.actor, profile: null, time },
          value.refusal,
        );
        return value.refusal;
      } finally {
        spans.deliver();
      }
    },
    issueToken(secret: string, token: TokenOptions) {
      const result = mutate("issueToken", secret, (writer, attempt) => {
        const expires_at =
          token.expires_at ?? instant(attempt.time + tokenDuration);
        const [existing] = writer.all(
          "SELECT 1 FROM credentials WHERE name = ?",
          token.name,
        );
        if (
          !validName(token.name) ||
          !validExpiry(expires_at) ||
          isExpired({ expires_at }, attempt.time) ||
          existing !== undefined ||
          (token.profile !== null &&
            classifyProfile(writer, token.profile).kind !== "present")
        ) {
          authRejected(writer, attempt, "invalid_request");
          return refused("invalid_request");
        }
        const issued = insertCredential(writer, attempt.time, {
          ...token,
          kind: "token",
          expires_at,
        });
        const seq = authChanged(
          writer,
          { ...attempt, profile: token.profile },
          issued.id,
        );
        return {
          kind: "issued",
          issued,
          position: readPublicPosition(writer, seq),
        } as const;
      });
      if (result.kind === "issued")
        notifyCredentialIssued(onCredentialIssued, result.issued.expires_at);
      return result;
    },
    revokeToken(secret: string, name: string) {
      return mutate("revokeToken", secret, (writer, attempt) => {
        const [token] = writer.all(
          "SELECT id, revoked_at FROM credentials WHERE kind = 'token' AND name = ?",
          name,
        );
        if (token === undefined) {
          authRejected(writer, attempt, "invalid_request");
          return refused("invalid_request");
        }
        const { id, revoked_at } = Schema.decodeUnknownSync(
          Schema.Struct({
            id: Schema.NonEmptyString,
            revoked_at: Schema.NullOr(InstantInput),
          }),
        )(token);
        if (revoked_at === null) {
          writer.run(
            "UPDATE credentials SET revoked_at = ? WHERE id = ?",
            instant(attempt.time),
            id,
          );
          authChanged(writer, attempt, id);
        }
        return { kind: "revoked" } as const;
      });
    },
    signOut(secret: string) {
      return mutate("signOut", secret, (writer, attempt) => {
        writer.run(
          "UPDATE credentials SET revoked_at = ? WHERE id = ?",
          instant(attempt.time),
          attempt.actor.id,
        );
        authChanged(writer, attempt, attempt.actor.id);
        return { kind: "signed_out" } as const;
      });
    },
  };
}
