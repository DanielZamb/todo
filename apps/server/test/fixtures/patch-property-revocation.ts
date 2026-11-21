import assert from "node:assert/strict";
import { ClientFailure } from "@todo/client-core";
import { CalendarDate, TaskId } from "@todo/domain";
import type { Store } from "@todo/store";
import { Effect } from "effect";
import { feedHttp } from "./feed-runtime-http.ts";
import { setupFeed, work } from "./feed-store.ts";
import {
  compareCut,
  fullCut,
  publicReader,
  routeRequest,
} from "./patch-property-client.ts";
import { appendCommand } from "./patch-property-scratch.ts";

export function revokedBuffer(store: Store) {
  return Effect.gen(function* () {
    const fixture = yield* Effect.promise(() => setupFeed(store));
    let afterEncoding: (() => void) | undefined;
    let encoded = 0;
    const http = yield* feedHttp(store, fixture, (sample) => {
      if (sample.stage !== "encoding" || !afterEncoding) return;
      const revoke = afterEncoding;
      afterEncoding = undefined;
      encoded++;
      revoke();
    });
    return yield* Effect.promise(async () => {
      const name = "scoped reader";
      const token = fixture.token(name, work);
      const { credential } = token;
      const visible = TaskId.make("visible");
      assert.equal(
        (
          await appendCommand(fixture, {
            kind: "CreateTask",
            id: visible,
            title: "Authorized before revocation",
          })
        ).kind,
        "Committed",
      );
      const start = await fullCut(http, credential);
      const requests: (string | null)[] = [];
      const responses: number[] = [];
      let rejected = 0;
      const client = publicReader({
        credential,
        onCredentialRejected: () => {
          rejected++;
        },
        async http(request) {
          requests.push(request.headers.get("last-event-id"));
          const response = await routeRequest(http, request);
          responses.push(response.status);
          return response;
        },
      });
      try {
        await client.waitFor(
          () => client.publications.length === 1,
          "scoped Bootstrap",
        );
        compareCut(client.publications[0], start.value, "scoped Token start");
        assert.equal(
          client.sync.getSnapshot()?.tasks.get(visible)?.title,
          "Authorized before revocation",
        );
        let revocation: string | undefined;
        afterEncoding = () => {
          revocation = fixture.authority.revokeToken(
            fixture.credential,
            name,
          ).kind;
        };
        const buffered = TaskId.make("buffered");
        assert.equal(
          (
            await appendCommand(
              fixture,
              {
                kind: "CreateSeries",
                id: buffered,
                title: "Buffered and revoked",
                recurrence: {
                  dtstart: {
                    kind: "date",
                    date: CalendarDate.make("2026-11-21"),
                  },
                  rrule: "FREQ=DAILY;COUNT=3",
                  exdate: [],
                },
              },
              { wake: http.wake.signal },
            )
          ).kind,
          "Committed",
        );
        await assert.rejects(
          client.sync.done,
          (failure) =>
            failure instanceof ClientFailure &&
            failure.code === "auth_required",
        );
        assert.equal(revocation, "revoked");
        assert.equal(encoded, 1);
        assert.deepEqual(requests, [null, start.value.cursor]);
        assert.deepEqual(responses, [200, 401]);
        assert.equal(rejected, 1);
        assert.equal(client.publications.length, 2);
        assert.equal(client.publications[1], null);
        assert.equal(client.sync.getSnapshot(), null);
        assert.equal(client.sync.getScope(), null);
        assert.equal(
          client.publications.some((publication) =>
            publication?.tasks.has(buffered),
          ),
          false,
        );
        const ownerRead = await fullCut(http, fixture.credential);
        assert.equal(
          ownerRead.value.series?.[0]?.recurrence.rrule,
          "FREQ=DAILY;COUNT=3",
        );
        assert.equal(
          ownerRead.value.tasks.find(({ id }) => id === buffered)?.title,
          "Buffered and revoked",
        );
        return {
          case: "revoked",
          encoded,
          responses,
          publications: ["Bootstrap", null],
        };
      } finally {
        await client.stop().catch((failure: unknown) => {
          if (
            !(
              failure instanceof ClientFailure &&
              failure.code === "auth_required"
            )
          )
            throw failure;
        });
      }
    });
  });
}
