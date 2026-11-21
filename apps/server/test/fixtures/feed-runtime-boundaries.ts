import assert from "node:assert/strict";
import { TaskId, Version } from "@todo/domain";
import type { Store } from "@todo/store";
import { Effect } from "effect";
import { feedHttp } from "./feed-runtime-http.ts";
import {
  erasedSentinel,
  foreign,
  recordEvent,
  setupFeed,
  take,
  timestamp,
  work,
} from "./feed-store.ts";
import { bootstrap, legacy, reset } from "./feed-wire.ts";
import { recordProfileDeletion } from "./profile-deletion-record.ts";

export const boundaryCases = (store: Store) =>
  Effect.gen(function* () {
    const fixture = yield* Effect.promise(() => setupFeed(store));
    const http = yield* feedHttp(store, fixture);
    return yield* Effect.promise(async () => {
      const { authority, credential } = fixture;
      const scoped = fixture.token("scoped", work);
      const unscoped = fixture.token("surviving", null);
      const owner = fixture.open();
      const start = take(authority.feed.position(owner.grant)).position;
      const scope = take(authority.feed.cut(owner.grant));
      assert.equal(scope.kind, "cut");
      const raw = await http.open("events", credential, {
        "last-event-id": String(start.legacy.seq),
      });
      const first = await http.open("patches");
      const revoked = await http.open("patches", scoped.credential);
      assert.deepEqual(await legacy(raw), { event: "ready", data: null });
      const { value: before } = await bootstrap(first);
      await bootstrap(revoked);
      const created = await http.command({
        kind: "CreateTask",
        id: TaskId.make("proof"),
        title: "Before Barrier",
      });
      const rawEntry = await legacy(raw);
      assert.equal(rawEntry.event, "operation");
      assert.equal(rawEntry.data.event.kind, "TaskCreated");
      const occurred_at = timestamp(fixture.time());
      recordEvent(
        store,
        work,
        {
          kind: "TaskPurged",
          entity_version: 1,
          occurred_at,
          task_id: created.task.id,
          before: { ...rawEntry.data.event.task, title: erasedSentinel },
        },
        {},
      );
      await http.command({
        kind: "CreateTask",
        id: TaskId.make("after-purge"),
        title: "After Purge",
      });
      assert.deepEqual(await reset(first), {
        kind: "reset",
        reason: "generation_changed",
      });
      assert.deepEqual(await reset(revoked), {
        kind: "reset",
        reason: "generation_changed",
      });
      const safeRaw = await raw.frame();
      assert.equal(safeRaw.raw.includes(erasedSentinel), false);
      assert.equal(JSON.parse(safeRaw.data).event.task.title, "After Purge");
      const current = await http.open("patches");
      const { value: afterPurge } = await bootstrap(current);
      assert.equal(afterPurge.through.generation, "initial");
      assert.deepEqual(
        await reset(
          await http.open("patches", credential, {
            "last-event-id": before.cursor,
          }),
        ),
        { kind: "reset", reason: "generation_changed" },
      );
      const redacted = recordEvent(
        store,
        foreign,
        {
          kind: "TaskHistoryRedacted",
          entity_version: 1,
          occurred_at,
          original_kind: "TaskPurged",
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
        },
        {},
      );
      assert.deepEqual(await reset(current), {
        kind: "reset",
        reason: "generation_changed",
      });

      const living = await http.open("patches", unscoped.credential);
      const dying = await http.open("patches", scoped.credential);
      await bootstrap(living);
      await bootstrap(dying);
      const generation = "scratch-restore";
      const restore = recordEvent(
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
      );
      const later = await http.command({
        kind: "CreateTask",
        id: TaskId.make("after-restore"),
        title: "After Restore",
      });
      const missingGeneration = await http.open("events");
      const wrongGeneration = await http.open("events", credential, {
        "last-event-id": String(later.position.seq),
        "x-todo-generation": "wrong",
      });
      for (const reader of [missingGeneration, wrongGeneration]) {
        assert.deepEqual(await legacy(reader), { event: "ready", data: null });
        assert.deepEqual(await legacy(reader), {
          event: "reload",
          data: { generation, seq: restore },
        });
        const event = await legacy(reader);
        assert.equal(
          event.event === "operation" && Number(event.id),
          later.position.seq,
        );
        await reader.cancel();
      }
      const ahead = await http.open("events", credential, {
        "last-event-id": "9007199254740991",
        "x-todo-generation": generation,
      });
      assert.deepEqual(await legacy(ahead), { event: "ready", data: null });
      assert.deepEqual(await legacy(ahead), {
        event: "reload",
        data: { generation, seq: restore },
      });
      await ahead.cancel();
      const tokenTail = await http.open("events", unscoped.credential, {
        "last-event-id": String(later.position.seq),
        "x-todo-generation": generation,
      });
      assert.deepEqual(await legacy(tokenTail), { event: "ready", data: null });
      for (let index = 0; index < 130; index++)
        recordEvent(store, foreign, {
          kind: "AuthChanged",
          entity_version: 1,
          occurred_at,
          action: "read",
          credential_id: null,
        });
      const lastTask = await http.command({
        kind: "CreateTask",
        id: TaskId.make("last"),
        title: "Before Deletion",
      });
      const deleted = recordProfileDeletion(
        store,
        scope.facts.profile,
        occurred_at,
        [scoped.id],
      );
      recordEvent(store, work, {
        kind: "ReminderFired",
        entity_version: 1,
        occurred_at,
        due_at: occurred_at,
        task_id: TaskId.make("last"),
        task_version: Version.make(1),
        title: "Out of terminal range",
      });
      assert.deepEqual(await legacy(raw), {
        event: "reload",
        data: { generation, seq: restore },
      });
      const terminal: number[] = [];
      for (const kind of ["TaskCreated", "TaskCreated", "ProfileDeleted"]) {
        const event = await legacy(raw);
        assert.equal(event.event, "operation");
        assert.equal(event.data.event.kind, kind);
        terminal.push(Number(event.id));
      }
      assert.deepEqual(terminal, [
        later.position.seq,
        lastTask.position.seq,
        deleted,
      ]);
      const failure = await raw.frame();
      const tokenOperations = [
        await legacy(tokenTail),
        await legacy(tokenTail),
      ];
      assert.deepEqual(
        tokenOperations.map(
          (entry) => entry.event === "operation" && Number(entry.id),
        ),
        [lastTask.position.seq, deleted],
      );
      assert.equal(
        (await tokenTail.frame()).event,
        "effect/http-api/stream/failure",
      );
      assert.equal(await tokenTail.next(), undefined);
      assert.equal(failure.event, "effect/http-api/stream/failure");
      assert.equal(failure.id, undefined);
      assert.match(failure.raw, /"generated_at":"\d{4}-\d{2}-\d{2}T[\d:.]+Z"/u);
      assert.equal(
        failure.raw.replace(
          /"generated_at":"[^"]+"/u,
          '"generated_at":"<time>"',
        ),
        'event: effect/http-api/stream/failure\ndata: [{"_tag":"Fail","error":{"exit_code":3,"exit_meaning":"not found or auth missing","generated_at":"<time>","code":"not_found","message":"Profile not found; choose a Profile from GET /profiles"}}]\n\n',
      );
      assert.deepEqual(JSON.parse(failure.data), [
        {
          _tag: "Fail",
          error: {
            exit_code: 3,
            exit_meaning: "not found or auth missing",
            code: "not_found",
            message: "Profile not found; choose a Profile from GET /profiles",
            generated_at: JSON.parse(failure.data)[0]?.error?.generated_at,
          },
        },
      ]);
      assert.equal(await raw.next(), undefined);
      assert.deepEqual(await reset(living), {
        kind: "reset",
        reason: "scope_changed",
      });
      assert.equal(await dying.next(), undefined);
      for (const kind of ["patches", "events"] as const) {
        for (const headers of [{}, { "last-event-id": "0" }] satisfies Record<
          string,
          string
        >[]) {
          const denied = await http.response(kind, credential, headers);
          assert.equal(denied.status, 404);
          assert.equal((await denied.json()).code, "not_found");
        }
      }
      assert.equal(
        (
          await http.response("patches", scoped.credential, {
            "last-event-id": "bad",
          })
        ).status,
        401,
      );
      owner.close();
      return {
        case: "boundaries",
        redacted,
        restore,
        terminal,
        gone: "scope_changed",
        revoked: "EOF",
      };
    });
  });
