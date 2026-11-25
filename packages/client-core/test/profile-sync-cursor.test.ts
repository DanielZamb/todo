import { expect, it } from "@effect/vitest";
import { Version } from "@todo/domain";
import { profileSnapshotFromBootstrap } from "../src/index.ts";
import {
  delta,
  feed,
  frame,
  full,
  home,
  newCursor,
  oldCursor,
  openFeed,
  patchRequest,
  reset,
  setup,
  snapshotAt,
  task,
} from "./sync-fixture.ts";

it("resumes directly from a matching initialSnapshot cursor without requesting a Bootstrap", async () => {
  const initialBootstrap = full({
    tasks: [task("old")],
    cursor: oldCursor,
    seq: 7,
  });
  const initialSnapshot = profileSnapshotFromBootstrap(initialBootstrap);
  const updated = task("old", undefined, {
    title: "Updated via resumed patch",
    version: Version.make(2),
  });
  const patch = delta({
    predecessor: oldCursor,
    cursor: newCursor,
    through: { generation: "initial", seq: 8 },
    tasks: { upserted: [updated], removed: [] },
  });
  const live = openFeed(frame(patch));
  const { sync, requests, observations } = setup([live.respond], {
    initialSnapshot,
  });

  try {
    const settled = await snapshotAt(sync, newCursor);
    expect(requests).toEqual([patchRequest(oldCursor)]);
    expect(observations.map((view) => view?.cursor)).toEqual([
      oldCursor,
      newCursor,
    ]);
    expect(settled.tasks.get(updated.id)?.title).toBe(
      "Updated via resumed patch",
    );

    const queried = await sync.queryTasks({
      view: { kind: "list" },
    });
    expect(queried.kind).toBe("list");
    if (queried.kind === "list") {
      expect(queried.tasks.map((row) => row.title)).toEqual([
        "Updated via resumed patch",
      ]);
    }
  } finally {
    sync.stop();
    await sync.done;
  }
});

it("falls back to a fresh uncursored Bootstrap when initialSnapshot belongs to another Profile", async () => {
  const foreignSnapshot = profileSnapshotFromBootstrap(
    full({
      profile: home,
      tasks: [task("foreign", home.id)],
      cursor: "foreign-cursor",
      seq: 3,
    }),
  );
  const replacement = full({
    tasks: [task("work-task")],
    cursor: newCursor,
    seq: 8,
  });
  const live = openFeed(frame(replacement));
  const { sync, requests, observations } = setup([live.respond], {
    initialSnapshot: foreignSnapshot,
  });

  try {
    const bootstrapped = await snapshotAt(sync, newCursor);
    expect(requests).toEqual([patchRequest(null)]);
    expect(observations.map((view) => view?.cursor)).toEqual([newCursor]);
    expect([...bootstrapped.tasks.keys()]).toEqual(["work-task"]);
  } finally {
    sync.stop();
    await sync.done;
  }
});

it("recovers via fresh Bootstrap once when the server resets an expired resumed cursor", async () => {
  const initialSnapshot = profileSnapshotFromBootstrap(
    full({ tasks: [task("stale")], cursor: oldCursor, seq: 7 }),
  );
  const replacement = full({
    tasks: [task("fresh")],
    cursor: newCursor,
    seq: 11,
  });
  const { sync, requests, observations } = setup(
    [feed(reset("replay_expired")), openFeed(frame(replacement)).respond],
    { initialSnapshot },
  );

  try {
    const recovered = await snapshotAt(sync, newCursor);
    expect(requests).toEqual([patchRequest(oldCursor), patchRequest(null)]);
    expect(observations.map((view) => view?.cursor ?? null)).toEqual([
      oldCursor,
      null,
      newCursor,
    ]);
    expect([...recovered.tasks.keys()]).toEqual(["fresh"]);
  } finally {
    sync.stop();
    await sync.done;
  }
});

it("recovers from a gap patch after seeding initialSnapshot without duplicate operations", async () => {
  const initialSnapshot = profileSnapshotFromBootstrap(
    full({ tasks: [task("old")], cursor: oldCursor, seq: 7 }),
  );
  const gap = delta({
    cursor: "gap-cursor",
    predecessor: "missing-predecessor",
    tasks: { upserted: [task("wrong")], removed: [] },
  });
  const validPatch = delta({
    cursor: newCursor,
    predecessor: oldCursor,
    through: { generation: "initial", seq: 8 },
    tasks: {
      upserted: [
        task("old", undefined, {
          title: "Recovered after gap",
          version: Version.make(2),
        }),
      ],
      removed: [],
    },
  });
  const { sync, requests, observations } = setup(
    [feed(frame(gap)), openFeed(frame(validPatch)).respond],
    { initialSnapshot },
  );

  try {
    const reached = await snapshotAt(sync, newCursor);
    expect(requests).toEqual([
      patchRequest(oldCursor),
      patchRequest(oldCursor),
    ]);
    expect(observations.map((view) => view?.cursor)).toEqual([
      oldCursor,
      newCursor,
    ]);
    expect(reached.tasks.get(task("old").id)?.title).toBe(
      "Recovered after gap",
    );
  } finally {
    sync.stop();
    await sync.done;
  }
});

it("stops cleanly when aborted immediately while seeding initialSnapshot", async () => {
  const initialSnapshot = profileSnapshotFromBootstrap(
    full({ tasks: [task("old")], cursor: oldCursor, seq: 7 }),
  );
  const { sync } = setup([], { initialSnapshot });
  sync.stop();
  await expect(sync.done).resolves.toBeUndefined();
});
