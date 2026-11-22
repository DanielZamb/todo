import { expect, it } from "@effect/vitest";
import { SeriesRule, Task } from "@todo/contract";
import { Schema } from "effect";
import {
  profileSnapshotFromBootstrap,
  seriesRuleForTask,
} from "../src/index.ts";
import { applyPatch } from "../src/profile-store.ts";
import {
  delta,
  frame,
  full,
  home,
  newCursor,
  nextClock,
  oldCursor,
  openFeed,
  reset,
  setup,
  snapshotAt,
  task,
  work,
} from "./sync-fixture.ts";

const day = "2026-11-22";
const rule = (id: string, count: number) =>
  Schema.decodeUnknownSync(SeriesRule)({
    id,
    recurrence: {
      dtstart: { kind: "date", date: day },
      rrule: `FREQ=DAILY;COUNT=${count}`,
      exdate: [],
    },
  });
const occurrence = (series: SeriesRule) =>
  Schema.decodeUnknownSync(Task.fields.occurrence)({
    id: "next-occurrence",
    series_id: series.id,
    date: day,
  });

it("updates the live rule on an unchanged Occurrence and replaces the map on Reset", async () => {
  const original = rule("shared-series", 3);
  const successor = task("successor", work.id, {
    occurrence: occurrence(original),
  });
  const before = openFeed(
    frame(full({ tasks: [successor], series: [original] })),
  );
  const restored = openFeed(
    frame(
      full({
        tasks: [successor],
        series: [],
        generation: "restored",
        cursor: "restored-cut",
      }),
    ),
  );
  const { sync, observations } = setup([before.respond, restored.respond]);
  try {
    const initial = await snapshotAt(sync, oldCursor);
    expect(seriesRuleForTask(successor, initial)?.recurrence.rrule).toBe(
      "FREQ=DAILY;COUNT=3",
    );
    before.send(
      frame(
        delta({
          series: { upserted: [rule("shared-series", 5)], removed: [] },
          view_clock: nextClock,
        }),
      ),
    );
    const updated = await snapshotAt(sync, newCursor);
    expect(updated.tasks.get(successor.id)?.version).toBe(1);
    expect(updated.tasks.get(successor.id)?.occurrence).toEqual(
      successor.occurrence,
    );
    expect(updated.view_clock.day).toBe("2026-11-22");
    expect(seriesRuleForTask(successor, updated)?.recurrence.rrule).toBe(
      "FREQ=DAILY;COUNT=5",
    );

    before.send(
      frame(
        delta({
          cursor: "without-rule",
          predecessor: newCursor,
          through: { generation: "initial", seq: 9 },
          series: { upserted: [], removed: [original.id] },
        }),
      ),
    );
    const removed = await snapshotAt(sync, "without-rule");
    expect(removed.tasks.get(successor.id)?.version).toBe(1);
    expect(seriesRuleForTask(successor, removed)).toBeUndefined();
    before.send(
      frame(
        delta({
          cursor: "rule-returned",
          predecessor: "without-rule",
          through: { generation: "initial", seq: 10 },
          series: { upserted: [original], removed: [] },
        }),
      ),
    );
    expect(
      seriesRuleForTask(successor, await snapshotAt(sync, "rule-returned"))?.id,
    ).toBe("shared-series");
    before.send(reset("generation_changed"));
    const afterReset = await snapshotAt(sync, "restored-cut");
    expect(observations.slice(-2).map((cut) => cut?.cursor ?? null)).toEqual([
      null,
      "restored-cut",
    ]);
    expect(afterReset.series.size).toBe(0);
    expect(seriesRuleForTask(successor, afterReset)).toBeUndefined();
  } finally {
    sync.stop();
    await sync.done;
  }
});

it("selects explicit and live legacy keys within the active Profile", async () => {
  const legacy = rule("legacy-series:legacy", 3);
  const explicit = rule("legacy-series:detached", 5);
  const renamed = task("legacy");
  const detached = task("detached", work.id, { legacy_series_detached: true });
  const origin = task("origin", work.id, {
    occurrence: occurrence(explicit),
    legacy_series_detached: true,
  });
  const foreign = task("origin", home.id, { occurrence: occurrence(explicit) });
  const before = openFeed(
    frame(
      full({ tasks: [renamed, detached, origin], series: [legacy, explicit] }),
    ),
  );
  const after = openFeed(
    frame(
      full({
        profile: home,
        tasks: [foreign],
        series: [rule("legacy-series:detached", 7)],
        cursor: newCursor,
      }),
    ),
  );
  const { client, sync } = setup([before.respond, after.respond]);
  try {
    const active = await snapshotAt(sync, oldCursor);
    expect(seriesRuleForTask(renamed, active)?.id).toBe("legacy-series:legacy");
    expect(seriesRuleForTask(detached, active)).toBeUndefined();
    expect(seriesRuleForTask(origin, active)?.id).toBe(
      "legacy-series:detached",
    );
    expect(seriesRuleForTask(foreign, active)).toBeUndefined();
    const next = client.syncProfile({
      profile: home.id,
      credential: "new-session",
    });
    const switched = await snapshotAt(next, newCursor);
    expect(sync.getSnapshot()).toBeNull();
    expect(before.cancelled).toBe(true);
    expect(seriesRuleForTask(origin, switched)).toBeUndefined();
    expect(seriesRuleForTask(foreign, switched)?.recurrence.rrule).toBe(
      "FREQ=DAILY;COUNT=7",
    );
    next.stop();
    await next.done;
  } finally {
    client.signOut();
    await sync.done;
  }
});

it("refuses a foreign Profile or Generation at the same predecessor Cursor", () => {
  const cut = profileSnapshotFromBootstrap(full());
  const changes = { upserted: [rule("foreign", 3)], removed: [] };
  expect(
    applyPatch(cut, delta({ profile_id: home.id, series: changes })),
  ).toBeNull();
  expect(
    applyPatch(
      cut,
      delta({ through: { generation: "retired", seq: 8 }, series: changes }),
    ),
  ).toBeNull();
});
