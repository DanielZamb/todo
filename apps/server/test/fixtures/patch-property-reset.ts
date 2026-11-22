import assert from "node:assert/strict";
import type { SpanObserver } from "@todo/client-core";
import { CalendarDate, TaskId, Version } from "@todo/domain";
import type { Store } from "@todo/store";
import { Effect } from "effect";
import { feedHttp } from "./feed-runtime-http.ts";
import { recordEvent, setupFeed, take, timestamp, work } from "./feed-store.ts";
import { reset } from "./feed-wire.ts";
import {
  compareCut,
  frameResponse,
  fullCut,
  publicReader,
  routeRequest,
} from "./patch-property-client.ts";
import { appendCommand } from "./patch-property-scratch.ts";

export function resetCases(store: Store, observe: SpanObserver) {
  return Effect.gen(function* () {
    const fixture = yield* Effect.promise(() => setupFeed(store));
    const http = yield* feedHttp(store, fixture);
    return yield* Effect.promise(async () => {
      const { credential, authority } = fixture;
      const id = TaskId.make("era");
      const created = await appendCommand(fixture, {
        kind: "CreateSeries",
        id,
        title: "Due on the recorded Planning day",
        due_at: { kind: "date", date: CalendarDate.make("2026-11-21") },
        recurrence: {
          dtstart: { kind: "date", date: CalendarDate.make("2026-11-21") },
          rrule: "FREQ=DAILY;COUNT=3",
          exdate: [],
        },
      });
      assert.equal(created.kind, "Committed");
      const start = await fullCut(http, credential);
      assert.equal(
        start.value.series?.[0]?.recurrence.rrule,
        "FREQ=DAILY;COUNT=3",
      );
      const priorRequests: (string | null)[] = [];
      let held: ReturnType<typeof Promise.withResolvers<void>> | undefined;
      const client = publicReader({
        credential,
        observe,
        async http(request) {
          const cursor = request.headers.get("last-event-id");
          priorRequests.push(cursor);
          if (cursor === null) await held?.promise;
          return routeRequest(http, request);
        },
      });
      const grant = fixture.open();
      try {
        await client.waitFor(
          () => client.publications.length === 1,
          "rollover Bootstrap",
        );
        compareCut(client.sync.getSnapshot(), start.value, "rollover initial");
        assert.deepEqual(start.value.catalog.counts, {
          all: 1,
          today: 1,
          overdue: 0,
          scheduled: 0,
          inbox: 0,
        });

        http.changeZone("Etc/GMT+1");
        http.wake.signal();
        const zoned = await fullCut(http, credential);
        assert.deepEqual(zoned.value.through, start.value.through);
        assert.notEqual(zoned.value.cursor, start.value.cursor);
        assert.deepEqual(zoned.value.view_clock, {
          ...start.value.view_clock,
          time_zone: "Etc/GMT+1",
        });
        await client.waitFor(
          () => client.publications.length >= 2,
          "zone rollover",
        );
        compareCut(
          client.publications[1],
          zoned.value,
          "same-date zone rollover",
        );

        fixture.advance(24 * 60 * 60 * 1000);
        http.wake.signal();
        const day = await fullCut(http, credential);
        assert.deepEqual(day.value.through, zoned.value.through);
        assert.notEqual(day.value.cursor, zoned.value.cursor);
        assert.deepEqual(day.value.view_clock, {
          now: "2026-11-22T12:00:00.000Z",
          day: "2026-11-22",
          time_zone: "Etc/GMT+1",
        });
        await client.waitFor(
          () => client.publications.length >= 3,
          "Planning day rollover",
        );
        compareCut(client.publications[2], day.value, "Planning day rollover");
        assert.equal(day.value.catalog.counts.overdue, 1);
        assert.deepEqual(day.value.catalog.views.today, [
          { name: "Overdue", task_ids: ["era"] },
          { name: "Due today", task_ids: [] },
          { name: "Scheduled today", task_ids: [] },
        ]);

        const deleted = await appendCommand(
          fixture,
          { kind: "DeleteTask", id, expectedVersion: Version.make(1) },
          { wake: http.wake.signal },
        );
        assert.equal(deleted.kind, "Committed");
        const beforePurge = await fullCut(http, credential);
        assert.deepEqual(beforePurge.value.series, []);
        await client.waitFor(
          () => client.publications.length >= 4,
          "Delete before seeded Purge",
        );
        compareCut(
          client.publications[3],
          beforePurge.value,
          "Delete before seeded Purge",
        );
        const history = authority.taskHistory(
          { profile: work, credential },
          id,
        );
        assert.equal(history.kind, "read");
        const creation = history.value[0]?.event;
        assert.equal(creation?.kind, "TaskCreated");
        // A real restore point for the real Restore below.
        const restorePoint = authority.createSnapshot(
          credential,
          "M3-7 restore point",
        );
        assert.equal(restorePoint.kind, "created");

        function privateGeneration() {
          return take(authority.feed.position(grant.grant)).position.generation;
        }
        assert.equal(privateGeneration(), 1);
        async function replacement(
          expectedGeneration: string,
          prior: string,
          publications: number,
        ) {
          http.wake.signal();
          await client.waitFor(
            () => client.publications.length === publications,
            "Reset invalidation",
          );
          assert.equal(client.sync.getSnapshot(), null);
          assert.equal(client.sync.getScope(), null);
          assert.deepEqual(
            await reset(
              await http.open("patches", credential, {
                "last-event-id": prior,
              }),
            ),
            {
              kind: "reset",
              reason: "generation_changed",
            },
          );
          const fresh = await fullCut(http, credential);
          assert.equal(fresh.value.through.generation, expectedGeneration);
          assert.notEqual(fresh.value.cursor, prior);
          held?.resolve();
          await client.waitFor(
            () => client.publications.length === publications + 1,
            "authorized replacement",
          );
          compareCut(
            client.sync.getSnapshot(),
            fresh.value,
            `replacement ${expectedGeneration}`,
          );
          return fresh;
        }

        held = Promise.withResolvers<void>();
        recordEvent(
          store,
          work,
          {
            kind: "TaskPurged",
            entity_version: 1,
            occurred_at: timestamp(fixture.time()),
            task_id: id,
            before: creation.task,
          },
          {},
        );
        assert.equal(privateGeneration(), 2);
        const purgedWrite = await appendCommand(
          fixture,
          {
            kind: "CreateTask",
            id: TaskId.make("after-purge"),
            title: "After seeded Purge",
          },
          { generation: 2 },
        );
        assert.equal(purgedWrite.kind, "Committed");
        const purged = await replacement(
          "initial",
          beforePurge.value.cursor,
          5,
        );
        assert.deepEqual(purged.value.through, purgedWrite.position);
        assert.deepEqual(purged.value.series, []);
        assert.deepEqual(
          purged.value.tasks.map(({ id }) => id),
          ["after-purge"],
        );

        held = Promise.withResolvers<void>();
        // The real authorized Restore command replaces the seeded DatabaseRestored.
        const restoredReply = authority.restoreSnapshot(
          credential,
          restorePoint.manifest.id,
          false,
          http.wake.signal,
        );
        assert.equal(restoredReply.kind, "restored");
        if (restoredReply.kind !== "restored")
          throw new Error("Restore refused");
        const identity = restoredReply.report.generation;
        assert.notEqual(identity, "initial");
        assert.equal(privateGeneration(), 3);
        const restoredWrite = await appendCommand(
          fixture,
          {
            kind: "CreateTask",
            id: TaskId.make("after-restore"),
            title: "After Restore",
          },
          { generation: 3 },
        );
        assert.equal(restoredWrite.kind, "Committed");
        const restored = await replacement(identity, purged.value.cursor, 7);
        assert.deepEqual(restored.value.through, restoredWrite.position);
        assert.deepEqual(restored.value.series, []);
        // The Snapshot's content, not the later write that Restore discarded.
        assert.deepEqual(
          restored.value.tasks.map(({ id }) => id),
          ["after-restore"],
        );
        assert.deepEqual(priorRequests, [null, null, null]);
        return {
          case: "reset",
          private: [1, 2, 3],
          public: ["initial", "initial", "restore identity"],
          seeded: ["Purge"],
          real: ["Restore"],
        };
      } finally {
        held?.resolve();
        grant.close();
        await client.stop();
      }
    });
  });
}

export function expiredCase(store: Store, observe: SpanObserver) {
  return Effect.gen(function* () {
    const fixture = yield* Effect.promise(() => setupFeed(store));
    const old = yield* feedHttp(store, fixture);
    const reopened = yield* feedHttp(store, fixture);
    return yield* Effect.promise(async () => {
      const { credential } = fixture;
      const starting = await fullCut(old, credential);
      assert.equal(
        (
          await appendCommand(fixture, {
            kind: "CreateTask",
            id: TaskId.make("after-expiry"),
            title: "After coverage expired",
          })
        ).kind,
        "Committed",
      );
      assert.deepEqual(
        await reset(
          await reopened.open("patches", credential, {
            "last-event-id": starting.value.cursor,
          }),
        ),
        {
          kind: "reset",
          reason: "replay_expired",
        },
      );
      const expected = await fullCut(reopened, credential);
      const requests: (string | null)[] = [];
      const client = publicReader({
        credential,
        observe,
        async http(request) {
          const cursor = request.headers.get("last-event-id");
          requests.push(cursor);
          return requests.length === 1
            ? frameResponse(starting.wire)
            : routeRequest(reopened, request);
        },
      });
      try {
        await client.waitFor(
          () => client.publications.length >= 3,
          "fresh Bootstrap after expiry",
        );
        assert.deepEqual(requests, [null, starting.value.cursor, null]);
        assert.equal(client.publications.length, 3);
        compareCut(client.publications[0], starting.value, "expired start");
        assert.equal(client.publications[1], null);
        compareCut(
          client.publications[2],
          expected.value,
          "expiry replacement",
        );
        return {
          case: "expired",
          publications: ["Bootstrap", null, "Bootstrap"],
        };
      } finally {
        await client.stop();
      }
    });
  });
}
