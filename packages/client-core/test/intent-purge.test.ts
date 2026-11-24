import { expect, it } from "@effect/vitest";
import { Version } from "@todo/domain";
import { createIntents } from "../src/intents.ts";
import {
  afterDecode,
  generation,
  heldReply,
  original,
  position,
  target,
} from "./intent-fixture.ts";
import { latch } from "./latch.ts";
import {
  frame,
  full,
  now,
  oldCursor,
  openFeed,
  refuse,
  reset,
  setup,
  snapshotAt,
  work,
} from "./sync-fixture.ts";

it("settles a live PurgeReport across the post-purge generation change and carries across transfer", async () => {
  const purgedAt = { generation: "G2", seq: 11 };
  const write = heldReply();
  const decoded = latch<void>();
  const feed = openFeed(
    frame(full({ generation, seq: 10, tasks: [original] })),
  );
  const afterReset = openFeed(
    frame(
      full({
        generation: "G2",
        seq: 11,
        cursor: "post-purge-11",
        tasks: [],
      }),
    ),
  );
  const { sync } = setup(
    [feed.respond, write.serve, afterReset.respond],
    {},
    undefined,
    (sample) => {
      if (sample.stage === "decode") decoded.resolve();
    },
  );

  const purgeResponse = () =>
    refuse(200, {
      generated_at: now,
      status: "deleted",
      operation_position: purgedAt,
    })();

  try {
    await snapshotAt(sync, oldCursor);
    const scope = sync.getScope();
    if (!scope) throw new Error("Expected a synced Profile scope");

    const intent = scope.submitIntent(
      (api, profile) =>
        api.tasks.purge({
          params: { profile, task: target },
          payload: { from_version: Version.make(1), dry_run: false },
        }),
      { task: target },
    );
    await write.started;
    write.release(purgeResponse());
    await afterDecode(decoded.promise);

    expect(sync.getPendingIntents()).toEqual([{ id: 1, task: target }]);

    feed.send(reset("generation_changed"));
    await snapshotAt(sync, "post-purge-11");

    expect(await intent.result).toEqual({
      kind: "settled",
      operation_position: purgedAt,
    });
    expect(sync.getPendingIntents()).toEqual([]);
  } finally {
    write.release(purgeResponse());
    sync.stop();
    await sync.done;
  }
});

it("treats a PurgeReport without operation_position as unknown instead of hanging", async () => {
  const through = position(10);
  const intents = createIntents({
    getThrough: () => through,
    publish: () => {},
  });
  let aborted = false;
  const bound = intents.bind({
    profile: work.id,
    credential: "sess_1",
    commit: (fn: () => void) => {
      fn();
      return true;
    },
    request: async () =>
      ({
        generated_at: now,
        status: "deleted",
      }) as never,
    patches: async function* () {},
    get aborted() {
      return aborted;
    },
    close: () => {
      aborted = true;
    },
  } as never);

  const intent = bound.submitIntent(
    (api, profile) =>
      api.tasks.purge({
        params: { profile, task: target },
        payload: { from_version: Version.make(1) },
      }),
    { task: target },
  );

  expect(await intent.result).toMatchObject({
    kind: "unknown",
    code: "write_outcome_unknown",
    recovery: { kind: "history", task: target },
  });
});

it("carries a confirmed PurgeReport across transfer(true) until the new generation arrives", async () => {
  const purgedAt = { generation: "G2", seq: 12 };
  let currentThrough = { generation, seq: 10 };
  const intents = createIntents({
    getThrough: () => currentThrough,
    publish: () => {},
  });
  const bound = intents.bind({
    profile: work.id,
    credential: "sess_1",
    commit: (fn: () => void) => {
      fn();
      return true;
    },
    request: async () =>
      ({
        generated_at: now,
        status: "deleted",
        operation_position: purgedAt,
      }) as never,
    patches: async function* () {},
    aborted: false,
    close: () => {},
  } as never);

  const intent = bound.submitIntent(
    (api, profile) =>
      api.tasks.purge({
        params: { profile, task: target },
        payload: { from_version: Version.make(1), dry_run: false },
      }),
    { task: target },
  );

  await Promise.resolve();
  await Promise.resolve();
  const carried = await intents.transfer(true);
  expect(carried).toHaveLength(1);

  currentThrough = { generation: "G2", seq: 12 };
  const nextIntents = createIntents({
    getThrough: () => currentThrough,
    publish: () => {},
    confirmed: carried,
  });
  nextIntents.advance(currentThrough, true);

  expect(await intent.result).toEqual({
    kind: "settled",
    operation_position: purgedAt,
  });
});
