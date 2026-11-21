import assert from "node:assert/strict";
import { createSecretKey, randomBytes } from "node:crypto";
import { ViewClock } from "@todo/contract";
import { TaskId, Version } from "@todo/domain";
import type { FeedBatch, Store } from "@todo/store";
import { advanceProfile, buildBootstrap, deriveProfile } from "@todo/sync";
import { Schema } from "effect";
import { withWriter } from "../../../../packages/store/src/sqlite/store.ts";
import { createCursorCodec } from "../../src/feed/cursor.ts";
import {
  absent,
  assertPrivate,
  foreign,
  foreignSentinel,
  initialBatch,
  prepared,
  recordEvent,
  setupFeed,
  take,
  timestamp,
  work,
} from "./feed-store.ts";

export async function batchCases(store: Store) {
  const fixture = await setupFeed(store);
  const { authority, credential } = fixture;
  const { grant } = fixture.open();
  const untouched = fixture.open(absent);
  assert.deepEqual(take(authority.feed.cut(untouched.grant)), {
    kind: "profile_absent",
  });
  assert.deepEqual(take(initialBatch(fixture, untouched.grant, 0)), {
    kind: "profile_absent",
    scannedThrough: 2,
  });
  const warm = await fixture.create("warm", "Initial Task");
  assert.equal(warm.kind, "Committed");
  const earlier = take(authority.feed.cut(grant));
  assert.equal(earlier.kind, "cut");
  assert.deepEqual(earlier.position, {
    generation: 1,
    through: { generation: "initial", seq: 3 },
    legacy: { seq: 3, restore_seq: 3 },
  });
  assert.deepEqual(
    earlier.facts.tasks.map(({ id }) => id),
    ["warm"],
  );

  assert.equal(
    (await fixture.create("foreign-first", foreignSentinel, foreign)).kind,
    "Committed",
  );
  assert.equal(
    (
      await authority.append({
        credential,
        profile: work,
        generation: 1,
        occurredAt: timestamp(fixture.time()),
        command: {
          kind: "CreateTask",
          id: TaskId.make("scoped"),
          title: "Scoped changed Task",
          depends_on: [TaskId.make("warm")],
        },
      })
    ).kind,
    "Committed",
  );
  const refused = await authority.append({
    credential,
    profile: work,
    generation: 1,
    occurredAt: timestamp(fixture.time()),
    command: {
      kind: "EditTask",
      id: TaskId.make("scoped"),
      expectedVersion: Version.make(9),
      changes: { title: "rejected feed candidate" },
    },
  });
  assert.equal(refused.kind, "Conflict");
  const occurred_at = timestamp(fixture.time());
  assert.equal(
    recordEvent(store, work, {
      kind: "ReminderFired",
      entity_version: 1,
      occurred_at,
      task_id: TaskId.make("scoped"),
      due_at: occurred_at,
      task_version: Version.make(1),
      title: "Scoped changed Task",
    }),
    7,
  );
  assert.equal(
    (await fixture.create("foreign-last", foreignSentinel, foreign)).kind,
    "Committed",
  );
  const foreignView = take(authority.feed.cut(fixture.open(foreign).grant));
  assert.equal(foreignView.kind, "cut");
  assert.deepEqual(foreignView.facts.tasks.map(({ id }) => id).sort(), [
    "foreign-first",
    "foreign-last",
  ]);
  const foreignToken = fixture.token("foreign-reader", foreign);
  assert.deepEqual(
    authority.feed.open({ profile: work, credential: foreignToken.credential }),
    { kind: "auth_refused", detail: "profile_scope" },
  );

  const observed = prepared(initialBatch(fixture, grant, 3));
  let sameBatch: FeedBatch | undefined;
  const legacy = observed.deliver((batch) => {
    assert.equal(batch.kind, "batch");
    sameBatch = batch;
    assertPrivate(batch);
    assert.equal(Object.isFrozen(batch.entries), true);
    assert.equal(Object.isFrozen(batch.entries[0]?.event), true);
    assert.equal(batch.crossedGeneration, false);
    return {
      scanned: batch.scannedThrough,
      versions: batch.entries.map(
        ({ seq, event, from_version, to_version }) => [
          seq,
          event.kind,
          event.entity_version,
          event.kind === "TaskCreated" ? event.task.row_version : null,
          from_version,
          to_version,
        ],
      ),
    };
  });
  assert.deepEqual(legacy, {
    kind: "delivered",
    value: {
      scanned: 10,
      versions: [
        [5, "TaskCreated", 2, 1, null, 1],
        [7, "ReminderFired", 1, null, null, null],
      ],
    },
  });

  const codec = createCursorCodec(createSecretKey(randomBytes(32)));
  const clock = Schema.decodeUnknownSync(ViewClock)({
    now: occurred_at,
    day: occurred_at.slice(0, 10),
    time_zone: "Etc/UTC",
  });
  const cursor = (position: number) =>
    codec.issue({
      scope: work,
      generation: "1",
      view_schema: 1,
      position,
      day: clock.day,
      time_zone: clock.time_zone,
    });
  const patch = observed.deliver((batch) => {
    assert.equal(batch.kind, "batch");
    assert.strictEqual(
      batch,
      sameBatch,
      "both consumers receive the same batch",
    );
    let facts = earlier.facts;
    let position: Parameters<typeof advanceProfile>[0]["position"] =
      buildBootstrap(deriveProfile({ ...facts, view_clock: clock }), {
        cursor: cursor(3),
        through: earlier.position.through,
      });
    const committed = [];
    for (const entry of batch.entries) {
      const result = advanceProfile({
        cut: { ...facts, view_clock: clock },
        position,
        entry,
        generation: batch.position.through.generation,
        cursor: cursor(entry.seq),
      });
      assert.equal(result.kind, "patch");
      assert.equal(result.patch.predecessor, position.cursor);
      committed.push(result.patch.through.seq);
      if (entry.seq === 7) {
        assert.deepEqual(result.patch.tasks, { upserted: [], removed: [] });
        assert.equal(result.patch.catalog, undefined);
      }
      facts = result.facts;
      position = result.patch;
    }
    const fresh = take(authority.feed.cut(grant));
    assert.equal(fresh.kind, "cut");
    assert.deepEqual(
      deriveProfile({ ...facts, view_clock: clock }),
      deriveProfile({ ...fresh.facts, view_clock: clock }),
    );
    return {
      committed,
      scanned: batch.scannedThrough,
      emitted: position.through.seq,
    };
  });
  assert.deepEqual(patch, {
    kind: "delivered",
    value: { committed: [5, 7], scanned: 10, emitted: 7 },
  });
  const resume = take(initialBatch(fixture, grant, 7));
  assert.equal(resume.kind, "batch");
  assert.deepEqual(resume.entries, []);
  assert.equal(resume.scannedThrough, 10);
  assert.deepEqual(resume.position, {
    generation: 1,
    through: { generation: "initial", seq: 9 },
    legacy: { seq: 10, restore_seq: 10 },
  });

  withWriter(store, (writer) => {
    for (let index = 0; index < 128; index++)
      writer.run(
        "INSERT INTO op_log(actor,profile,entity_version,event,outcome) VALUES ('scratch',?,1,?,'committed')",
        foreign,
        JSON.stringify({
          kind: "ScratchInvalidForeign",
          private: foreignSentinel,
        }),
      );
  });
  assert.equal(
    (await fixture.create("past-page", "After one full page")).kind,
    "Committed",
  );
  const firstPage = take(initialBatch(fixture, grant, 10));
  assert.equal(firstPage.kind, "batch");
  assert.deepEqual(firstPage.entries, []);
  assert.equal(firstPage.scannedThrough, 138);
  const secondPage = take(initialBatch(fixture, grant, 138));
  assert.equal(secondPage.kind, "batch");
  assert.deepEqual(
    secondPage.entries.map(({ seq }) => seq),
    [139],
  );
  assert.equal(secondPage.scannedThrough, 139);
  assertPrivate(secondPage);
  return { case: "shared", scoped: [5, 7], scanned: 10, pages: [138, 139] };
}
