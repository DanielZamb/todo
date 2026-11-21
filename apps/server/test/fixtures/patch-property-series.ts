import assert from "node:assert/strict";
import { Cursor, type ViewClock } from "@todo/contract";
import {
  CalendarDate,
  OccurrenceId,
  SeriesId,
  type Task,
  TaskDetails,
  TaskId,
  Version,
} from "@todo/domain";
import type { Store } from "@todo/store";
import type { ProfileFacts } from "@todo/sync";
import { Effect, Schema } from "effect";
import { projectSeries } from "../../../../packages/store/src/projection/series.ts";
import {
  insertTask,
  updateTask,
} from "../../../../packages/store/src/projection/tasks.ts";
import { withWriter } from "../../../../packages/store/src/sqlite/store.ts";
import { maxReplayBytes, replayCoverage } from "../../src/feed/coverage.ts";
import { feedHttp } from "./feed-runtime-http.ts";
import { foreign, setupFeed, take, work } from "./feed-store.ts";
import { patch, reset } from "./feed-wire.ts";
import { fullCut } from "./patch-property-client.ts";

const version = Version.make(1);
const day = CalendarDate.make("2026-11-21");
const recurrence = {
  dtstart: { kind: "date", date: day } as const,
  rrule: "FREQ=DAILY;COUNT=3",
  exdate: [],
};
const detailsOf = Schema.decodeUnknownSync(TaskDetails);

export function seriesCutCases(store: Store) {
  return Effect.gen(function* () {
    const fixture = yield* Effect.promise(() => setupFeed(store));
    const http = yield* feedHttp(store, fixture);
    return yield* Effect.promise(async () => {
      const { authority } = fixture;
      const origin = (
        await http.command({
          kind: "CreateTask",
          id: TaskId.make("anchor"),
          title: "Legacy origin",
        })
      ).task;
      const detached = (
        await http.command({
          kind: "CreateTask",
          id: TaskId.make("detached"),
          title: "Detached legacy origin",
        })
      ).task;
      await http.command({
        kind: "CreateTask",
        id: TaskId.make("foreign-link"),
        title: "Same Profile Task without a rule",
      });
      const definition = {
        id: SeriesId.make("legacy-series:anchor"),
        profile_id: work,
        entity_version: 1 as const,
        row_version: version,
        recurrence,
        task: detailsOf({ ...origin, title: "Private Series task" }),
        created_at: origin.created_at,
        updated_at: origin.updated_at,
        deleted_at: null,
      };
      const publicRule = { id: definition.id, recurrence };
      const detachedRule = {
        ...publicRule,
        id: SeriesId.make("legacy-series:detached"),
      };
      withWriter(store, (writer) => {
        updateTask(writer, detached, {
          ...detached,
          legacy_series_detached: true,
        });
        assert(
          projectSeries(writer, work, { before: null, after: definition }),
        );
        assert(
          projectSeries(writer, work, {
            before: null,
            after: { ...definition, ...detachedRule },
          }),
        );
        const id = "legacy-series:foreign-link";
        writer.run(
          "INSERT INTO series(id, profile_id, payload) VALUES (?, ?, ?)",
          id,
          foreign,
          JSON.stringify({
            ...definition,
            id,
            profile_id: foreign,
            recurrence: "Invalid foreign fact",
          }),
        );
      });

      const grant = fixture.open();
      const scoped = fixture.token("legacy-reader", work);
      const live = await http.open("patches", scoped.credential);
      try {
        const first = await fullCut(http, scoped.credential);
        const liveStart = await live.frame();
        assert.equal(liveStart.id, first.value.cursor);
        assert.deepEqual(JSON.parse(liveStart.data).series, [publicRule]);
        const cut = take(authority.feed.cut(grant.grant));
        assert.equal(cut.kind, "cut");
        assert.deepEqual(
          new Map(cut.facts.series.map((rule) => [rule.id, rule])),
          new Map([
            [publicRule.id, publicRule],
            [detachedRule.id, detachedRule],
          ]),
        );

        const binding = {
          scope: "profile:work",
          generation: String(cut.position.generation),
          position: cut.position.through.seq,
          day: first.value.view_clock.day,
          time_zone: first.value.view_clock.time_zone,
        };
        const stale = http.codec.issue({ ...binding, view_schema: 1 });
        assert.deepEqual(
          await reset(
            await http.open("patches", scoped.credential, {
              "last-event-id": stale,
            }),
          ),
          { kind: "reset", reason: "cursor_invalid" },
        );
        assert.equal(
          first.value.cursor,
          http.codec.issue({ ...binding, view_schema: 2 }),
        );

        await http.command({
          kind: "DeleteTask",
          id: origin.id,
          expectedVersion: version,
        });
        http.wake.signal();
        const removed = await patch(live);
        assert.deepEqual(removed.series, {
          upserted: [],
          removed: [definition.id],
        });
        const orphan = await fullCut(http, scoped.credential);
        assert.deepEqual(orphan.value.series, []);
        const orphanFacts = take(authority.feed.cut(grant.grant));
        assert.equal(orphanFacts.kind, "cut");
        assert(orphanFacts.facts.series.some(({ id }) => id === definition.id));

        // Resolved History for a new link to an existing definition. There is
        // no definition change in this operation.
        const task: Task = {
          ...origin,
          id: TaskId.make("new-link"),
          occurrence: {
            id: OccurrenceId.make("new-origin"),
            date: day,
            series_id: definition.id,
          },
        };
        withWriter(store, (writer) => {
          assert(insertTask(writer, task));
          const { version: row_version, ...fields } = task;
          writer.run(
            "INSERT INTO op_log(actor, profile, entity_version, event, outcome) VALUES ('scratch', ?, 1, ?, 'committed')",
            work,
            JSON.stringify({
              kind: "TaskCreated",
              entity_version: 1,
              occurred_at: task.updated_at,
              task: { ...fields, row_version, entity_version: 1 },
              project: null,
              tags: [],
              series: null,
            }),
          );
        });
        http.wake.signal();
        const reappeared = await patch(live);
        assert.deepEqual(reappeared.series, {
          upserted: [publicRule],
          removed: [],
        });
        const resumed = await http.open("patches", scoped.credential, {
          "last-event-id": orphan.value.cursor,
        });
        try {
          assert.equal(await resumed.nextMessage(), ":\n\n");
          assert.deepEqual(await patch(resumed), reappeared);
        } finally {
          await resumed.cancel();
        }
        assert.deepEqual(
          (await fullCut(http, scoped.credential)).value.series,
          [publicRule],
        );
        checkCoverage(cut.facts, first.value.view_clock);
        return {
          case: "series-cuts",
          viewSchema: 2,
          scopedRules: 2,
          reappeared: "legacy-series:anchor",
          cuts: 64,
          bytes: maxReplayBytes,
        };
      } finally {
        await live.cancel();
        grant.close();
      }
    });
  });
}

function checkCoverage(facts: ProfileFacts, view_clock: ViewClock) {
  const coverage = replayCoverage(() => undefined);
  const cutAt = (seq: number) => ({
    cursor: Cursor.make(String(seq)),
    generation: 1,
    through: { generation: "initial", seq },
    view_clock,
    facts,
  });
  for (let seq = 0; seq <= 64; seq++) coverage.retain(cutAt(seq))();
  assert.equal(coverage.get(work, "0"), undefined, "65th cut evicts the first");
  assert.equal(coverage.get(work, "1")?.through.seq, 1);
  assert.equal(coverage.get(work, "64")?.through.seq, 64);
  const oversized = {
    ...cutAt(65),
    facts: {
      ...facts,
      series: [
        {
          id: SeriesId.make("unlinked"),
          recurrence: {
            ...recurrence,
            rrule: "é".repeat(maxReplayBytes / 2),
          },
        },
      ],
    },
  };
  coverage.retain(oversized)();
  assert.equal(
    coverage.get(work, "65")?.through.seq,
    undefined,
    "UTF-8 bytes of an unlinked rule alone exceed coverage",
  );
  assert.equal(
    coverage.get(work, "1")?.through.seq,
    1,
    "rejected oversized cut evicts nothing",
  );
}
