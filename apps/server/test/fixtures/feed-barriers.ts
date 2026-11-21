import assert from "node:assert/strict";
import { createSecretKey, randomBytes } from "node:crypto";
import { CalendarDate, TaskId, TimeZoneId, Version } from "@todo/domain";
import { createAuthority, type Store } from "@todo/store";
import { withWriter } from "../../../../packages/store/src/sqlite/store.ts";
import { createCursorCodec } from "../../src/feed/cursor.ts";
import {
  assertPrivate,
  erasedSentinel,
  foreign,
  initialBatch,
  prepared,
  recordEvent,
  setupFeed,
  take,
  timestamp,
  work,
} from "./feed-store.ts";
import { recordProfileDeletion } from "./profile-deletion-record.ts";

export async function barrierCases(store: Store) {
  const fixture = await setupFeed(store);
  const { authority, credential } = fixture;
  const scoped = fixture.token("scoped", work);
  const survivor = fixture.token("unscoped", null);
  const owner = fixture.open();
  const token = fixture.open(work, scoped.credential);
  const surviving = fixture.open(work, survivor.credential);
  assert.equal(
    (await fixture.create("before", "Before Restore")).kind,
    "Committed",
  );
  assert.deepEqual(createAuthority(store).feed.cut(owner.grant), {
    kind: "auth_refused",
    detail: "invalid_credential",
  });
  const unready = prepared(initialBatch(fixture, owner.grant, 4));
  const historical = take(unready);
  if (historical.kind !== "batch") throw new Error("Expected initial batch");
  const create = historical.entries[0];
  if (create?.event.kind !== "TaskCreated")
    throw new Error("Expected initial Task");

  const occurred_at = timestamp(fixture.time());
  const generation = "scratch-restore";
  assert.equal(
    recordEvent(
      store,
      null,
      {
        kind: "DatabaseRestored",
        entity_version: 1,
        occurred_at,
        generation,
        snapshot_id: "scratch-snapshot",
      },
      { publicGeneration: generation },
    ),
    6,
  );
  assert.equal(
    (await fixture.create("after", "After Restore", work, 2)).kind,
    "Committed",
  );
  assert.deepEqual(
    unready.deliver(() => assert.fail("pre-Restore batch delivered")),
    { kind: "stale" },
  );
  const reload = take(initialBatch(fixture, owner.grant, 5));
  assert.deepEqual(reload, {
    kind: "reload",
    scope: "present",
    position: {
      generation: 2,
      through: { generation, seq: 7 },
      legacy: { seq: 7, restore_seq: 6 },
    },
  });
  const afterRestore = take(authority.feed.position(owner.grant));
  assert.equal(afterRestore.position.legacy.restore_seq, 6);
  const batches = (after: number) =>
    authority.feed.batch(owner.grant, { after, publicGeneration: generation });
  const resumed = take(batches(6));
  assert.equal(resumed.kind, "batch");
  assert.deepEqual(
    resumed.entries.map(({ seq }) => seq),
    [7],
  );
  const crossingRestore = take(batches(5));
  assert.equal(crossingRestore.kind, "batch");
  assert.equal(
    crossingRestore.crossedGeneration,
    true,
    "Restore is a global barrier",
  );

  const codec = createCursorCodec(createSecretKey(randomBytes(32)));
  const binding = {
    scope: work,
    day: CalendarDate.make(occurred_at.slice(0, 10)),
    time_zone: TimeZoneId.make("Etc/UTC"),
    view_schema: 1,
  };
  const oldCursor = codec.issue({
    ...binding,
    generation: String(afterRestore.position.generation),
    position: 7,
  });
  const beforePurge = prepared(batches(6));
  const redacted = {
    kind: "TaskHistoryRedacted",
    original_kind: "TaskPurged",
    entity_version: 1,
    occurred_at,
    attempted_kind: null,
    task_ids: [TaskId.make("erased")],
    replay: {
      tasks: [],
      series: [],
      projects: [],
      tags: [],
      versions: [],
      series_versions: [],
    },
  } as const;
  assert.equal(recordEvent(store, foreign, redacted, {}), 8);
  assert.deepEqual(
    beforePurge.deliver(() => assert.fail("pre-Purge batch delivered")),
    { kind: "stale" },
  );
  const afterForeignPurge = take(batches(7));
  assert.equal(afterForeignPurge.kind, "batch");
  assert.equal(
    afterForeignPurge.crossedGeneration,
    true,
    "foreign redacted Purge is a global barrier",
  );
  assert.deepEqual(afterForeignPurge.entries, []);
  assert.deepEqual(afterForeignPurge.position, {
    generation: 3,
    through: { generation, seq: 8 },
    legacy: { seq: 8, restore_seq: 6 },
  });
  assert.deepEqual(
    codec.decide(oldCursor, {
      ...binding,
      kind: "authorized",
      generation: String(afterForeignPurge.position.generation),
      covers: () => true,
    }),
    { kind: "reset", reason: "generation_changed" },
  );
  assert.equal(recordEvent(store, work, redacted, {}), 9);
  const visibleRedaction = take(batches(8));
  assert.equal(visibleRedaction.kind, "batch");
  assert.equal(visibleRedaction.crossedGeneration, true);
  assert.deepEqual(
    visibleRedaction.entries.map(({ event, seq }) => [seq, event.kind]),
    [[9, "TaskHistoryRedacted"]],
  );
  assertPrivate(visibleRedaction);
  assert.equal(
    recordEvent(
      store,
      work,
      {
        kind: "TaskPurged",
        entity_version: 1,
        occurred_at,
        task_id: create.event.task.id,
        before: { ...create.event.task, title: erasedSentinel },
      },
      {},
    ),
    10,
  );
  const syntheticRaw = take(batches(9));
  assert.equal(syntheticRaw.kind, "batch");
  assertPrivate(syntheticRaw);
  assert.equal(
    syntheticRaw.crossedGeneration,
    true,
    "raw Purge is a global barrier",
  );
  assert.deepEqual(syntheticRaw.entries, []);
  assert.equal(syntheticRaw.scannedThrough, 10);

  assert.equal(
    (await fixture.create("last", "Last scoped Task", work, 5)).kind,
    "Committed",
  );
  const pendingOwner = prepared(batches(10));
  const pendingToken = prepared(
    authority.feed.batch(token.grant, {
      after: 10,
      publicGeneration: generation,
    }),
  );
  const beforeDeletion = take(authority.feed.cut(owner.grant));
  assert.equal(beforeDeletion.kind, "cut");
  assert.equal(
    recordProfileDeletion(store, beforeDeletion.facts.profile, occurred_at, [
      scoped.id,
    ]),
    12,
  );
  assert.equal(
    recordEvent(store, work, {
      kind: "ReminderFired",
      entity_version: 1,
      occurred_at,
      due_at: occurred_at,
      task_id: TaskId.make("last"),
      task_version: Version.make(1),
      title: "Outside terminal range",
    }),
    13,
  );
  assert.deepEqual(
    pendingOwner.deliver(() => assert.fail("pre-deletion batch delivered")),
    { kind: "stale" },
  );
  assert.deepEqual(
    pendingToken.deliver(() => assert.fail("revoked batch delivered")),
    { kind: "auth_refused", detail: "revoked" },
  );
  assert.deepEqual(
    authority.feed.batch(token.grant, {
      after: 10,
      publicGeneration: generation,
    }),
    { kind: "auth_refused", detail: "revoked" },
  );
  assert.deepEqual(take(authority.feed.cut(surviving.grant)), {
    kind: "scope_gone",
  });
  const terminal = take(batches(10));
  assert.equal(terminal.kind, "scope_gone");
  assert.equal(terminal.legacy.kind, "terminal");
  assert.equal(terminal.legacy.through, 12);
  assert.equal(terminal.legacy.scannedThrough, 12);
  assert.deepEqual(
    terminal.legacy.entries.map(({ seq, event }) => [seq, event.kind]),
    [
      [11, "TaskCreated"],
      [12, "ProfileDeleted"],
    ],
  );
  assert.deepEqual(take(batches(12)), {
    kind: "scope_gone",
    legacy: { kind: "end" },
  });
  assert.deepEqual(authority.feed.open({ profile: work, credential }), {
    kind: "profile_deleted",
  });
  assert.deepEqual(
    authority.feed.open({ profile: work, credential: scoped.credential }),
    { kind: "auth_refused", detail: "revoked" },
  );

  return {
    case: "barriers",
    restore: 6,
    later: 7,
    generations: [1, 2, 3, 4, 5],
    terminal: [11, 12],
  };
}

export async function invalidRecordCase(store: Store) {
  const fixture = await setupFeed(store);
  const { grant } = fixture.open();
  withWriter(store, (writer) =>
    writer.run(
      "INSERT INTO op_log(actor,profile,entity_version,event,outcome) VALUES ('scratch',?,1,?,'committed')",
      work,
      JSON.stringify({ kind: "ScratchInvalid", private: erasedSentinel }),
    ),
  );
  assert.throws(
    () => initialBatch(fixture, grant, 2),
    (error) => {
      assert.ok(error instanceof Error);
      assertPrivate(error.message);
      assert.equal(error.message, "Invalid committed feed record");
      return true;
    },
  );
  return { case: "invalid", message: "Invalid committed feed record" };
}
