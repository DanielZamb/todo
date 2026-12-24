import assert from "node:assert/strict";
import { FeedWake, type StorageObservation, type Store } from "@todo/store";
import { Effect, Exit, Option } from "effect";
import { untilNews } from "../../src/feed/connection.ts";
import {
  initialBatch,
  prepared,
  setupFeed,
  take,
  timestamp,
  work,
} from "./feed-store.ts";

function fallback() {
  const entered = Promise.withResolvers<() => void>();
  return {
    entered: entered.promise,
    effect: Effect.callback<void>((resume) => {
      entered.resolve(() => resume(Effect.void));
    }),
  };
}

/** An idle stream asks the store quietly, and goes on only when a read would find something. */
export async function idleCases(
  store: Store,
  samples: readonly StorageObservation[],
) {
  const fixture = await setupFeed(store);
  const { feed } = fixture.authority;
  const { grant } = fixture.open();
  const cut = take(feed.cut(grant));
  assert.equal(cut.kind, "cut");
  const range = {
    after: store.readCut(() => null).marker.seq,
    publicGeneration: cut.position.through.generation,
  };
  const { signal } = new AbortController();
  const subscription = { feed, grant, signal };
  const settles = async (wait: Promise<void>, message: string) =>
    assert.equal(
      await Promise.race([
        wait.then(() => "settled"),
        Bun.sleep(2000).then(() => "waiting"),
      ]),
      "settled",
      message,
    );

  assert.equal(feed.unchanged(grant, range), true);
  assert.equal(
    feed.unchanged(grant, { ...range, publicGeneration: "restored" }),
    false,
    "a restore ends the wait",
  );
  assert.equal(
    feed.unchanged(grant, { ...range, after: range.after - 1 }),
    false,
    "a row that was not read ends the wait",
  );

  const wake = new FeedWake(Effect.sleep("1 millis"));
  const recorded = samples.length;
  let asked = 0;
  await settles(
    untilNews(subscription, wake, wake.version, range, () => ++asked > 20),
    "whatever else changed ends the wait",
  );
  assert.equal(asked, 21, "an idle stream keeps waiting");
  assert.equal(samples.length, recorded, "and records nothing");

  let idle = true;
  const waiting = untilNews(subscription, wake, wake.version, range).then(
    () => {
      idle = false;
    },
  );
  await Bun.sleep(20);
  assert.equal(idle, true);
  const written = await fixture.create("news", "News without a wake");
  assert.equal(written.kind, "Committed");
  await settles(waiting, "a committed row ends the wait without a wake");
  assert.equal(feed.unchanged(grant, range), false);

  const expiring = fixture.token(
    "idle-expiring",
    work,
    timestamp(fixture.time() + 1),
  );
  const expired = fixture.open(work, expiring.credential).grant;
  const current = { ...range, after: store.readCut(() => null).marker.seq };
  assert.equal(feed.unchanged(expired, current), true);
  fixture.advance(1);
  assert.equal(
    feed.unchanged(expired, current),
    false,
    "a credential that no longer holds ends the wait",
  );

  const closing = new AbortController();
  const closed = untilNews(
    { feed, grant, signal: closing.signal },
    new FeedWake(Effect.never),
    0,
    current,
  );
  closing.abort();
  await assert.rejects(closed, "a closed stream stops waiting");
  return { case: "idle", rounds: asked };
}

export async function waitCases(
  store: Store,
  samples: readonly StorageObservation[],
) {
  const fixture = await setupFeed(store);
  const { authority } = fixture;
  const { grant } = fixture.open();
  const initial = take(initialBatch(fixture, grant, 2));
  assert.equal(initial.kind, "batch");
  assert.deepEqual(initial.entries, []);
  assert.equal(initial.scannedThrough, 2);
  const timer = fallback();
  const wake = new FeedWake(timer.effect);
  const wait = Effect.runPromise(wake.wait(wake.version));
  const tick = await timer.entered;
  assert.equal(wake.waiting, 1, "subscriber pinned at wake wait");

  let dropped = 0;
  const committed = await fixture.create(
    "lost",
    "Committed without wake",
    work,
    1,
    () => {
      dropped++;
    },
  );
  assert.equal(committed.kind, "Committed");
  assert.equal(committed.wake, "delivered");
  assert.equal(committed.seq, 3);
  assert.equal(dropped, 1, "Append attempted the dropped wake");
  assert.equal(wake.version, 0);
  assert.equal(
    wake.waiting,
    1,
    "Append and independent reads leave subscriber pinned",
  );
  const checkpoint = store.checkpoint("PASSIVE");
  assert.equal(checkpoint.result, "ok");
  assert.equal(
    checkpoint.oldest_read_lease_ms,
    null,
    "no oldest read lease while waiting",
  );
  assert.equal(checkpoint.backlog_frames, 0);
  assert.ok(
    (checkpoint.checkpointed_frames ?? 0) > 0,
    "actual WAL frames checkpointed",
  );
  const wal = samples.find((sample) => sample.stage === "wal.checkpoint");
  assert.equal(wal?.stage, "wal.checkpoint");
  assert.equal(wal.metadata.oldest_read_lease_ms, null);
  const independent = take(authority.feed.cut(grant));
  assert.equal(independent.kind, "cut");
  assert.deepEqual(
    independent.facts.tasks.map(({ id }) => id),
    ["lost"],
  );
  assert.equal(independent.position.through.seq, 3);

  tick();
  await wait;
  assert.equal(wake.waiting, 0, "timer releases the wake listener");
  const delivered = take(initialBatch(fixture, grant, initial.scannedThrough));
  assert.equal(delivered.kind, "batch");
  assert.deepEqual(
    delivered.entries.map(({ seq }) => seq),
    [3],
    "lost wake caught by log scan",
  );
  const caughtUp = take(initialBatch(fixture, grant, delivered.scannedThrough));
  assert.equal(caughtUp.kind, "batch");
  assert.deepEqual(
    caughtUp.entries,
    [],
    "same subscriber resumes without redelivery",
  );
  const reconnected = take(initialBatch(fixture, fixture.open().grant, 3));
  assert.equal(reconnected.kind, "batch");
  assert.deepEqual(
    reconnected.entries,
    [],
    "reconnect does not redeliver the committed position",
  );

  const signalled = fallback();
  const immediate = new FeedWake(signalled.effect);
  const seen = immediate.version;
  immediate.signal();
  await Effect.runPromise(immediate.wait(seen));
  assert.equal(
    immediate.waiting,
    0,
    "wake before registration never parks the reader",
  );
  const announced = fallback();
  const notification = new FeedWake(announced.effect);
  const notificationWait = Effect.runPromise(
    notification.wait(notification.version),
  );
  await announced.entered;
  assert.equal(notification.waiting, 1);
  notification.signal();
  await notificationWait;
  assert.equal(notification.waiting, 0);
  const defaultWake = new FeedWake();
  const defaultTimer = await Effect.runPromise(
    defaultWake.wait(0).pipe(Effect.timeoutOption("2 seconds")),
  );
  assert.equal(
    Option.isSome(defaultTimer),
    true,
    "production timer bounds the lost-wake wait",
  );
  assert.equal(defaultWake.waiting, 0);

  const expiring = fixture.token(
    "expiring",
    work,
    timestamp(fixture.time() + 1),
  );
  const expiringGrant = fixture.open(work, expiring.credential).grant;
  const held = prepared(initialBatch(fixture, expiringGrant, 2));
  fixture.advance(1);
  assert.deepEqual(
    held.deliver(() => assert.fail("expired batch delivered")),
    {
      kind: "auth_refused",
      detail: "expired",
    },
  );
  assert.deepEqual(initialBatch(fixture, expiringGrant, 2), {
    kind: "auth_refused",
    detail: "expired",
  });

  const cancel = new AbortController();
  const closing = fixture.open(work, fixture.credential, cancel.signal);
  const pending = prepared(initialBatch(fixture, closing.grant, 2));
  const cancelled = fallback();
  const cancellationWake = new FeedWake(cancelled.effect);
  const closingWait = Effect.runPromiseExit(cancellationWake.wait(0), {
    signal: cancel.signal,
  });
  await cancelled.entered;
  assert.equal(cancellationWake.waiting, 1);
  cancel.abort();
  assert.equal(Exit.isFailure(await closingWait), true);
  assert.equal(cancellationWake.waiting, 0, "cancel removes the listener");
  assert.deepEqual(
    pending.deliver(() => assert.fail("cancelled batch delivered")),
    {
      kind: "auth_refused",
      detail: "invalid_credential",
    },
  );
  assert.equal(
    authority.feed.open(
      { profile: work, credential: fixture.credential },
      cancel.signal,
    ).kind,
    "closed",
  );
  return {
    case: "wait",
    delivered: [3],
    resumed: [],
    checkpointed: checkpoint.checkpointed_frames,
    backlog: wal.metadata.backlog_frames,
    oldestReadLease: wal.metadata.oldest_read_lease_ms,
  };
}
