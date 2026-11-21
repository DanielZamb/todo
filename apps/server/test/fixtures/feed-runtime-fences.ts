import assert from "node:assert/strict";
import { TaskId } from "@todo/domain";
import type { SpanSample } from "@todo/profiler";
import type { Store } from "@todo/store";
import { Effect } from "effect";
import { feedHttp } from "./feed-runtime-http.ts";
import { recordEvent, setupFeed, timestamp, work } from "./feed-store.ts";
import { bootstrap, legacy, patch, reset } from "./feed-wire.ts";

export const fenceCases = (store: Store) =>
  Effect.gen(function* () {
    const fixture = yield* Effect.promise(() => setupFeed(store));
    let duringEncoding: (() => void) | undefined;
    const http = yield* feedHttp(store, fixture, (sample: SpanSample) => {
      if (sample.stage !== "encoding") return;
      const callback = duringEncoding;
      duringEncoding = undefined;
      callback?.();
    });
    return yield* Effect.promise(async () => {
      const token = fixture.token(
        "short-lived",
        null,
        timestamp(fixture.time() + 5000),
      );
      const published = await http.open("patches", token.credential);
      const from = (await bootstrap(published)).value;
      const raw = await http.open("events", token.credential, {
        "last-event-id": String(from.through.seq),
      });
      assert.equal((await legacy(raw)).event, "ready");
      const commands = await Promise.all([
        http.command({
          kind: "CreateTask",
          id: TaskId.make("one"),
          title: "First buffered",
        }),
        http.command({
          kind: "CreateTask",
          id: TaskId.make("two"),
          title: "Second buffered",
        }),
      ]);
      assert.equal(
        (await patch(published)).through.seq,
        commands[0]?.position.seq,
      );
      assert.equal((await legacy(raw)).event, "operation");
      fixture.advance(5000);
      assert.equal(await published.next(), undefined);
      const expired = await raw.frame();
      assert.equal(expired.event, "effect/http-api/stream/failure");
      assert.deepEqual(JSON.parse(expired.data), [
        {
          _tag: "Fail",
          error: {
            _tag: "Unauthorized",
            message: "expired",
            exit_code: 3,
            exit_meaning: "not found or auth missing",
          },
        },
      ]);
      assert.equal(await raw.next(), undefined);

      const race = fixture.token("revoke at encode", null);
      const revoked = await http.open("patches", race.credential);
      await bootstrap(revoked);
      await http.command({
        kind: "CreateTask",
        id: TaskId.make("three"),
        title: "Encoded but not delivered",
      });
      let encoded = false;
      duringEncoding = () => {
        encoded = true;
        assert.equal(
          fixture.authority.revokeToken(fixture.credential, "revoke at encode")
            .kind,
          "revoked",
        );
      };
      assert.equal(await revoked.next(), undefined);
      assert.equal(encoded, true);

      const controller = new AbortController();
      const disconnected = await http.open(
        "patches",
        fixture.credential,
        {},
        work,
        controller.signal,
      );
      await bootstrap(disconnected);
      await http.command({
        kind: "CreateTask",
        id: TaskId.make("four"),
        title: "Disconnect after encode",
      });
      duringEncoding = () => controller.abort();
      assert.equal(await disconnected.next(), undefined);

      const fifo = await http.open("patches");
      let current = (await bootstrap(fifo)).value.cursor;
      const oldest = current;
      const occurring = timestamp(fixture.time());
      const issued = [];
      for (let index = 0; index < 65; index++) {
        const seq = recordEvent(store, work, {
          kind: "AuthChanged",
          entity_version: 1,
          occurred_at: occurring,
          action: "read",
          credential_id: null,
        });
        http.wake.signal();
        const next = await patch(fifo);
        assert.deepEqual([next.through.seq, next.predecessor], [seq, current]);
        current = next.cursor;
        issued.push(current);
      }
      assert.deepEqual(
        await reset(
          await http.open("patches", fixture.credential, {
            "last-event-id": oldest,
          }),
        ),
        { kind: "reset", reason: "replay_expired" },
      );
      const evicted = issued[0];
      assert(evicted);
      assert.deepEqual(
        await reset(
          await http.open("patches", fixture.credential, {
            "last-event-id": evicted,
          }),
        ),
        { kind: "reset", reason: "replay_expired" },
      );
      const oldestRetained = issued[1];
      assert(oldestRetained);
      const resumed = await http.open("patches", fixture.credential, {
        "last-event-id": oldestRetained,
      });
      assert.equal((await patch(resumed)).predecessor, oldestRetained);
      await Promise.all([fifo.cancel(), resumed.cancel()]);
      const idle = await http.open("patches");
      await bootstrap(idle);
      const ended = idle.next();
      const limit = Date.now() + 2000;
      while (http.wake.waiting === 0 && Date.now() < limit) await Bun.sleep(1);
      assert.equal(http.wake.waiting, 1);
      http.close();
      assert.equal(await ended, undefined);
      assert.equal(http.wake.waiting, 0);
      return {
        case: "fences",
        expired: "EOF",
        revokedAtEncoding: true,
        disconnected: true,
        fifo: 64,
        shutdownWaiters: 0,
      };
    });
  });
