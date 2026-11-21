import assert from "node:assert/strict";
import type { SpanObserver } from "@todo/client-core";
import type { Bootstrap } from "@todo/contract";
import { CalendarDate } from "@todo/domain";
import type { AppendObserver, Store } from "@todo/store";
import { Effect } from "effect";
import { feedHttp } from "./feed-runtime-http.ts";
import { setupFeed, work } from "./feed-store.ts";
import { streamReader } from "./feed-wire.ts";
import {
  actualPatch,
  compareCut,
  frameResponse,
  fullCut,
  publicReader,
  routeRequest,
} from "./patch-property-client.ts";
import { generatedHistory } from "./patch-property-history.ts";
import {
  appendCommand,
  type FixtureHttp,
  type FullCut,
} from "./patch-property-scratch.ts";

function rulesAt(cut: Bootstrap) {
  assert(cut.series, "new Bootstrap supplies Series rules");
  return new Map(cut.series.map((rule) => [rule.id, rule]));
}

function replay(
  http: FixtureHttp,
  credential: string,
  cuts: readonly FullCut[],
  observe: SpanObserver,
  label: string,
) {
  const [start, ...later] = cuts;
  assert(start && later.length);
  const requests: (string | null)[] = [];
  const seen: string[] = [];
  const series = rulesAt(start.value);
  const seriesCuts = [new Map(series)];
  const encoded = new TextEncoder();
  const client = publicReader({
    credential,
    observe,
    async http(request) {
      const supplied = request.headers.get("last-event-id");
      requests.push(supplied);
      if (requests.length === 1) {
        assert.equal(supplied, null);
        return frameResponse(start.wire);
      }
      assert.deepEqual(requests, [null, start.value.cursor], label);
      const original = await routeRequest(http, request);
      const reader = streamReader(original);
      assert.equal(
        await reader.nextMessage(),
        ":\n\n",
        `${label} resume preamble`,
      );
      let predecessor = start.value.cursor;
      const body = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            const frame = await reader.next();
            if (!frame) {
              controller.close();
              return;
            }
            const patch = actualPatch(frame);
            assert.equal(
              patch.predecessor,
              predecessor,
              `${label} linked Patch`,
            );
            const expected = later[seen.length];
            assert(expected, `${label} unexpected Patch after last target`);
            assert.equal(
              patch.cursor,
              expected.value.cursor,
              `${label} Patch Cursor`,
            );
            for (const id of patch.series?.removed ?? []) series.delete(id);
            for (const rule of patch.series?.upserted ?? [])
              series.set(rule.id, rule);
            seriesCuts.push(new Map(series));
            predecessor = patch.cursor;
            seen.push(patch.cursor);
            controller.enqueue(encoded.encode(frame.raw));
          },
          cancel: () => reader.cancel(),
        },
        { highWaterMark: 0 },
      );
      return new Response(body, { headers: original.headers });
    },
  });
  return { ...client, requests, seen, seriesCuts };
}

const explicitDay = CalendarDate.make("2026-11-21");

export function generatedProperty(
  store: Store,
  seed: number,
  observe: SpanObserver,
  appendObserve: AppendObserver,
  serverObserve: Parameters<typeof feedHttp>[2],
) {
  return Effect.gen(function* () {
    const fixture = yield* Effect.promise(() => setupFeed(store));
    const http = yield* feedHttp(store, fixture, serverObserve);
    return yield* Effect.promise(async () => {
      const { credential } = fixture;
      const commands = generatedHistory(seed);
      const cuts = [await fullCut(http, credential)];
      assert.deepEqual(cuts[0]?.value.view_clock, {
        now: "2026-11-21T12:00:00.000Z",
        day: explicitDay,
        time_zone: "UTC",
      });
      for (const command of commands) {
        const result = await appendCommand(fixture, command, {
          observe: appendObserve,
        });
        assert.equal(
          result.kind,
          "Committed",
          `seed ${seed} step ${cuts.length} ${JSON.stringify(command)}`,
        );
        const target = await fullCut(http, credential);
        assert.deepEqual(target.value.through, result.position);
        assert.equal(
          target.value.tasks.some((task) => task.deleted_at !== null),
          false,
        );
        cuts.push(target);
      }
      const starts = cuts.length - 1;
      let pairs = 0;
      let shortest: { distance: number; error: Error } | undefined;
      for (let start = 0; start < starts; start++) {
        const first = cuts[start];
        assert(first);
        const label = `seed ${seed} start ${start} (seq ${first.value.through.seq})`;
        const client = replay(
          http,
          credential,
          cuts.slice(start),
          observe,
          label,
        );
        let distance = 0;
        try {
          for (; start + distance < cuts.length; distance++) {
            const target = cuts[start + distance];
            assert(target);
            const witness = `${label} target ${start + distance} (seq ${target.value.through.seq})`;
            await client.waitFor(
              () => client.publications.length > distance,
              witness,
            );
            compareCut(client.publications[distance], target.value, witness);
            assert.deepEqual(
              client.seriesCuts[distance],
              rulesAt(target.value),
              `${witness} Series rules`,
            );
            assert.equal(client.sync.getScope()?.profile, work);
            if (distance > 0) pairs++;
          }
          assert.equal(client.publications.length, cuts.length - start);
          assert.equal(client.seen.length, cuts.length - start - 1);
          assert.deepEqual(client.requests, [null, first.value.cursor]);
        } catch (cause) {
          const error = new Error(
            `${label}, distance ${distance}, steps ${JSON.stringify(commands.slice(start, start + distance))}`,
            { cause },
          );
          if (!shortest || distance < shortest.distance)
            shortest = { distance, error };
        } finally {
          await client.stop().catch((error: unknown) => {
            if (!shortest) throw error;
          });
        }
      }
      if (shortest) throw shortest.error;
      assert.equal(pairs, (starts * (starts + 1)) / 2);
      return {
        case: "generated",
        seed,
        starts,
        targets: starts,
        issued: cuts.length,
        pairs,
      };
    });
  });
}
