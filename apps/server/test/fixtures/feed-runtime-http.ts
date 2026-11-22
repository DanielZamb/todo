import assert from "node:assert/strict";
import { createSecretKey } from "node:crypto";
import type { ProfileId } from "@todo/domain";
import type { SpanSample } from "@todo/profiler";
import { FeedWake, type Store, type TaskCommand } from "@todo/store";
import { Effect } from "effect";
import { replayCoverage } from "../../src/feed/coverage.ts";
import { createCursorCodec } from "../../src/feed/cursor.ts";
import { viewClock } from "../../src/feed/view-clock.ts";
import { webHandler } from "../../src/http/router.ts";
import { httpSpans } from "../../src/http/tracing.ts";
import { type ScratchFeed, timestamp, work } from "./feed-store.ts";
import { streamReader, streamRequest } from "./feed-wire.ts";

export function feedHttp(
  store: Store,
  fixture: ScratchFeed,
  observe?: (sample: SpanSample) => void,
) {
  return Effect.gen(function* () {
    const lifetime = new AbortController();
    yield* Effect.addFinalizer(() => Effect.sync(() => lifetime.abort()));
    const wake = new FeedWake();
    const spans = httpSpans(observe);
    const codec = createCursorCodec(createSecretKey(Buffer.alloc(32, 29)));
    let zone = "UTC";
    const started = fixture.time();
    const noon = Date.parse("2026-11-21T12:00:00Z");
    const clock = () =>
      viewClock(new Date(noon + fixture.time() - started), zone);
    const handle = yield* webHandler({
      store,
      authority: fixture.authority,
      spans,
      build: "dev",
      allowedHosts: new Set(),
      feeds: {
        signal: lifetime.signal,
        wake,
        patch: {
          codec,
          coverage: replayCoverage(spans.observe),
          clock,
          observe: spans.observe,
        },
      },
    });
    function response(
      kind: "events" | "patches",
      credential = fixture.credential,
      headers: Record<string, string> = {},
      profile = work,
      signal?: AbortSignal,
    ) {
      return handle(
        streamRequest(
          `http://127.0.0.1/profiles/${profile}/${kind}`,
          credential,
          { host: "127.0.0.1", ...headers },
          signal,
        ),
      );
    }
    return {
      handle,
      wake,
      clock,
      codec,
      response,
      close: () => lifetime.abort(),
      changeZone(value: string) {
        zone = value;
      },
      async open(...args: Parameters<typeof response>) {
        return streamReader(await response(...args));
      },
      async command(command: TaskCommand, profile: ProfileId = work) {
        const value = await fixture.authority.append({
          credential: fixture.credential,
          command,
          profile,
          generation: store.readCut(() => null).marker.generation,
          occurredAt: timestamp(fixture.time()),
        });
        assert.equal(value.kind, "Committed");
        return value;
      },
    };
  });
}
