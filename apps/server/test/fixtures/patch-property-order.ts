import assert from "node:assert/strict";
import type { SpanObserver } from "@todo/client-core";
import { TaskId } from "@todo/domain";
import type { Store } from "@todo/store";
import { Effect } from "effect";
import { feedHttp } from "./feed-runtime-http.ts";
import { setupFeed } from "./feed-store.ts";
import { bootstrap } from "./feed-wire.ts";
import {
  actualPatch,
  compareCut,
  frameResponse,
  fullCut,
  publicReader,
  routeRequest,
} from "./patch-property-client.ts";
import { appendCommand } from "./patch-property-scratch.ts";

export async function waitUntil(check: () => boolean, label: string) {
  const deadline = performance.now() + 3000;
  while (!check() && performance.now() < deadline) await Bun.sleep(1);
  assert(check(), label);
}

export function orderedDelivery(store: Store, observe: SpanObserver) {
  return Effect.gen(function* () {
    const fixture = yield* Effect.promise(() => setupFeed(store));
    const http = yield* feedHttp(store, fixture);
    return yield* Effect.promise(async () => {
      const { credential } = fixture;
      const start = await fullCut(http, credential);
      const capture = await http.open("patches");
      const targets = [];
      let lostWake = 0;
      try {
        assert.deepEqual((await bootstrap(capture)).value, start.value);
        const waiting = capture.frame();
        void waiting.catch(() => {});
        await waitUntil(
          () => http.wake.waiting === 1,
          "feed went idle before Append",
        );
        for (const id of ["First", "Second", "Third"]) {
          const result = await appendCommand(
            fixture,
            {
              kind: "CreateTask",
              id: TaskId.make(id),
              title: id,
            },
            {
              wake: () => {
                lostWake++;
              },
            },
          );
          assert.equal(result.kind, "Committed");
          assert.equal(result.wake, "delivered");
          targets.push(await fullCut(http, credential));
        }
        const [one, two, three] = targets;
        assert(one && two && three);
        const first = await waiting;
        const second = await capture.frame();
        const third = await capture.frame();
        assert.equal(http.wake.version, 0);
        assert.equal(lostWake, 3);
        assert.deepEqual(
          [first, second, third].map((frame) => actualPatch(frame).predecessor),
          [start.value.cursor, one.value.cursor, two.value.cursor],
        );

        const requests: (string | null)[] = [];
        const visibleAtReconnect: (string | undefined)[] = [];
        const client = publicReader({
          credential,
          observe,
          async http(request) {
            const cursor = request.headers.get("last-event-id");
            requests.push(cursor);
            if (requests.length === 1)
              return frameResponse(
                start.wire,
                first.raw,
                first.raw,
                second.raw,
              );
            visibleAtReconnect.push(client.sync.getSnapshot()?.cursor);
            assert.equal(
              cursor,
              one.value.cursor,
              "resume only from last applied Cursor",
            );
            if (requests.length === 2)
              return frameResponse(third.raw, second.raw);
            assert.equal(requests.length, 3);
            return routeRequest(http, request);
          },
        });
        try {
          await client.waitFor(
            () => client.publications.length >= 4,
            "catch up after duplicate and Gap",
          );
          assert.deepEqual(requests, [
            null,
            one.value.cursor,
            one.value.cursor,
          ]);
          assert.deepEqual(visibleAtReconnect, [
            one.value.cursor,
            one.value.cursor,
          ]);
          assert.equal(client.publications.length, 4);
          for (const [index, cut] of [start, one, two, three].entries())
            compareCut(
              client.publications[index],
              cut.value,
              `schedule publication ${index}`,
            );
        } finally {
          await client.stop();
        }
        return {
          case: "order",
          lostWake,
          requests: requests.length,
          publications: 4,
        };
      } finally {
        await capture.cancel();
      }
    });
  });
}
