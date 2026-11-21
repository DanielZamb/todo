import assert from "node:assert/strict";
import { Instant, ProfileId, TaskId } from "@todo/domain";
import type { CommittedOperation } from "@todo/domain/history";
import {
  type AuthRefusal,
  createAuthority,
  type FeedDelivery,
  initializeOwnerAndProfile,
  type ProfileGrant,
  type Store,
} from "@todo/store";
import { Schema } from "effect";
import { withWriter } from "../../../../packages/store/src/sqlite/store.ts";

export const work = ProfileId.make("work");
export const foreign = ProfileId.make("foreign");
export const absent = ProfileId.make("never-present");
export const foreignSentinel = "foreign-feed-sentinel";
export const erasedSentinel = "erased-feed-sentinel";

const decodeInstant = Schema.decodeUnknownSync(Instant);
export const timestamp = (time: number) =>
  decodeInstant(new Date(time).toISOString());

export async function setupFeed(
  store: Store,
  observe?: Parameters<typeof createAuthority>[1],
) {
  const passphrase = "scratch feed passphrase";
  assert.equal(
    (await initializeOwnerAndProfile(store, { profile: work, passphrase }))
      .kind,
    "initialized",
  );
  assert.equal(
    (await initializeOwnerAndProfile(store, { profile: foreign })).kind,
    "initialized",
  );
  let time = Date.now();
  const authority = createAuthority(store, { ...observe, now: () => time });
  const signedIn = await authority.signIn(passphrase);
  if (signedIn.kind !== "issued") throw new Error("Scratch Session refused");
  const credential = signedIn.issued.credential;
  return {
    authority,
    credential,
    time: () => time,
    advance(milliseconds: number) {
      time += milliseconds;
    },
    open(profile = work, secret = credential, signal?: AbortSignal) {
      const result = authority.feed.open(
        { profile, credential: secret },
        signal,
      );
      if (result.kind !== "opened") throw new Error("Scratch feed refused");
      return result;
    },
    token(name: string, profile: ProfileId | null, expires_at?: Instant) {
      const result = authority.issueToken(credential, {
        name,
        profile,
        scope: "read-only",
        ...(expires_at === undefined ? {} : { expires_at }),
      });
      if (result.kind !== "issued")
        throw new Error("Scratch Access Token refused");
      return result.issued;
    },
    create(
      id: string,
      title: string,
      profile = work,
      generation = 1,
      wake?: () => void,
    ) {
      return authority.append(
        {
          credential,
          profile,
          generation,
          occurredAt: timestamp(time),
          command: {
            kind: "CreateTask",
            id: TaskId.make(id),
            title,
            project_name: "Scratch Project",
            tag_names: ["scratch-tag"],
          },
        },
        wake,
      );
    },
  };
}

export type ScratchFeed = Awaited<ReturnType<typeof setupFeed>>;

export function prepared<A>(value: FeedDelivery<A> | AuthRefusal) {
  if (value.kind !== "prepared")
    throw new Error("Expected authorized delivery");
  return value;
}

export function take<A>(value: FeedDelivery<A> | AuthRefusal) {
  const result = prepared(value).deliver((data) => ({ data }));
  if (result.kind !== "delivered") throw new Error("Expected current delivery");
  return result.value.data;
}

export function initialBatch(
  { authority }: ScratchFeed,
  grant: ProfileGrant,
  after: number,
) {
  return authority.feed.batch(grant, { after, publicGeneration: "initial" });
}

// M6 owns these commands. The fixture records their persisted forms on the
// real Writer and changes private/public Generation in the same transaction.
export function recordEvent(
  store: Store,
  profile: ProfileId | null,
  event: (typeof CommittedOperation.Type)["event"],
  change?: { readonly publicGeneration?: string },
) {
  return withWriter(store, (writer) => {
    if (change) {
      writer.run(
        `UPDATE store_state SET generation = generation + 1,
         public_generation = coalesce(?, public_generation) WHERE singleton = 1`,
        change.publicGeneration ?? null,
      );
    }
    return Number(
      writer.run(
        `INSERT INTO op_log(actor, profile, entity_version, event, outcome)
       VALUES (?, ?, ?, ?, 'committed')`,
        event.kind === "DatabaseRestored"
          ? "snapshot-restore"
          : "scratch-owner",
        profile,
        event.entity_version,
        JSON.stringify(event),
      ).lastInsertRowid,
    );
  });
}

export function assertPrivate(value: unknown) {
  const text = JSON.stringify(value);
  assert.equal(
    text.includes(foreignSentinel),
    false,
    "foreign content omitted",
  );
  assert.equal(text.includes(erasedSentinel), false, "erased content omitted");
}
