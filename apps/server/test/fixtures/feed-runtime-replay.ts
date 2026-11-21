import assert from "node:assert/strict";
import { TaskId, Version } from "@todo/domain";
import type { Store } from "@todo/store";
import { buildBootstrap, deriveProfile } from "@todo/sync";
import { Effect } from "effect";
import { applyFeedPatch, projectionValues } from "./apply-feed-patch.ts";
import { feedHttp } from "./feed-runtime-http.ts";
import {
  foreign,
  recordEvent,
  setupFeed,
  take,
  timestamp,
  work,
} from "./feed-store.ts";
import { bootstrap, legacy, patch, reset } from "./feed-wire.ts";

export const replayCases = (store: Store) =>
  Effect.gen(function* () {
    const fixture = yield* Effect.promise(() => setupFeed(store));
    const http = yield* feedHttp(store, fixture);
    return yield* Effect.promise(async () => {
      const readerToken = fixture.token("other session scope", null);
      const stream = await http.open("patches");
      const { value: start } = await bootstrap(stream);
      const wrongScope = await http.open(
        "patches",
        fixture.credential,
        { "last-event-id": start.cursor },
        foreign,
      );
      assert.deepEqual(await reset(wrongScope), {
        kind: "reset",
        reason: "scope_changed",
      });
      const resume = await http.open("patches", readerToken.credential, {
        "last-event-id": start.cursor,
      });
      const raw = await http.open("events", fixture.credential, {
        "last-event-id": String(start.through.seq),
      });
      assert.equal((await raw.frame()).raw, "event: ready\ndata: null\n\n");
      const pending = [patch(stream), patch(resume), legacy(raw)] as const;
      const waitDeadline = Date.now() + 2000;
      while (http.wake.waiting !== 3 && Date.now() < waitDeadline)
        await Bun.sleep(1);
      assert.equal(
        http.wake.waiting,
        3,
        "All loopback readers reached the fallback wait",
      );
      const occurred_at = timestamp(fixture.time());
      const version = Version.make(1);
      const first = TaskId.make("blocker");
      const second = TaskId.make("dependent");
      const deleted = TaskId.make("deleted");
      const reminder = {
        kind: "ReminderFired",
        entity_version: 1,
        occurred_at,
        due_at: occurred_at,
        task_id: first,
        task_version: version,
        title: "scratch reminder",
      } as const;
      for (let index = 0; index < 128; index++)
        recordEvent(store, foreign, reminder);
      const operations = [
        await http.command({
          kind: "CreateTask",
          id: first,
          title: "Blocker",
          project_name: "Fixture Project",
          energy: 2,
        }),
        await http.command({
          kind: "CreateTask",
          id: second,
          title: "Dependent",
          tag_names: ["tag"],
          energy: 3,
        }),
        await http.command({
          kind: "AddDependency",
          dependent_id: second,
          blocker_id: first,
          expectedVersion: version,
        }),
        await http.command({
          kind: "TransitionTask",
          id: first,
          expectedVersion: version,
          action: "complete",
        }),
        await http.command({
          kind: "CreateTask",
          id: deleted,
          title: "Transient Task",
        }),
        await http.command({
          kind: "DeleteTask",
          id: deleted,
          expectedVersion: version,
        }),
      ];
      const reminderSeq = recordEvent(store, work, reminder);
      const authSeq = recordEvent(store, work, {
        kind: "AuthChanged",
        entity_version: 1,
        occurred_at,
        action: "read",
        credential_id: null,
      });
      const expected = [
        ...operations.map(({ position }) => position.seq),
        reminderSeq,
        authSeq,
      ];
      const [initial, initialResume, initialRaw] = await Promise.all(pending);
      assert.equal(
        http.wake.version,
        0,
        "Every committed operation deliberately dropped its wake",
      );
      assert.deepEqual(initialResume, initial);
      const scoped = [initial.through.seq];
      const rawIds = [
        initialRaw.event === "operation" ? Number(initialRaw.id) : -1,
      ];
      let state = applyFeedPatch(start, initial);
      for (let index = 1; index < expected.length; index++) {
        const [change, reconnect, rawEntry] = await Promise.all([
          patch(stream),
          patch(resume),
          legacy(raw),
        ]);
        scoped.push(change.through.seq);
        rawIds.push(rawEntry.event === "operation" ? Number(rawEntry.id) : -1);
        assert.deepEqual(reconnect, change);
        if (index >= operations.length) {
          assert.deepEqual(change.tasks, { upserted: [], removed: [] });
          assert.deepEqual(change.dependencies, { added: [], removed: [] });
          assert.deepEqual(change.graph, { upserted: [], removed: [] });
          assert.equal(change.catalog, undefined);
        }
        if (index === operations.length - 1)
          assert.deepEqual(change.tasks, { upserted: [], removed: [deleted] });
        state = applyFeedPatch(state, change);
      }
      assert.deepEqual(scoped, expected);
      assert.deepEqual(rawIds, expected);
      const grant = fixture.open();
      const cut = take(fixture.authority.feed.cut(grant.grant));
      grant.close();
      assert.equal(cut.kind, "cut");
      assert.deepEqual(
        projectionValues(state),
        projectionValues(
          buildBootstrap(
            deriveProfile({ ...cut.facts, view_clock: state.view_clock }),
            state,
          ),
        ),
      );
      assert.equal(
        state.tasks.some(({ id }) => id === deleted),
        false,
      );
      assert.deepEqual(
        state.graph.find((row) => row.task_id === second),
        {
          task_id: second,
          ready: true,
          blocked: false,
          open_blocker_count: 0,
          remaining_energy: { energy: 3, unweighted: 0 },
        },
      );
      http.changeZone("Etc/GMT+1");
      const afterZone = recordEvent(store, work, {
        kind: "AuthChanged",
        entity_version: 1,
        occurred_at,
        action: "read",
        credential_id: null,
      });
      http.wake.signal();
      const zone = await patch(stream);
      assert.deepEqual(
        {
          through: zone.through,
          predecessor: zone.predecessor,
          day: zone.view_clock.day,
          time_zone: zone.view_clock.time_zone,
          tasks: zone.tasks,
          graph: zone.graph,
          catalog: zone.catalog,
        },
        {
          through: state.through,
          predecessor: state.cursor,
          day: state.view_clock.day,
          time_zone: "Etc/GMT+1",
          tasks: { upserted: [], removed: [] },
          graph: { upserted: [], removed: [] },
          catalog: state.catalog,
        },
      );
      assert.notEqual(zone.cursor, state.cursor);
      const afterZonePatch = await patch(stream);
      assert.deepEqual(
        [afterZonePatch.through.seq, afterZonePatch.predecessor],
        [afterZone, zone.cursor],
      );
      fixture.advance(24 * 60 * 60 * 1000);
      http.wake.signal();
      const day = await patch(stream);
      assert.notEqual(day.view_clock.day, zone.view_clock.day);
      assert.deepEqual(
        [day.through, day.predecessor],
        [afterZonePatch.through, afterZonePatch.cursor],
      );
      await Promise.all([stream.cancel(), resume.cancel(), raw.cancel()]);
      return {
        case: "replay",
        scoped,
        raw: rawIds,
        lostWake: true,
        zone: zone.view_clock.time_zone,
        graph: "fresh-equal",
      };
    });
  });
