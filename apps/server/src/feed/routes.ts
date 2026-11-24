import { BadRequest, BearerCredential, TodoApi } from "@todo/contract";
import type { ProfileId } from "@todo/domain";
import type { Authority, FeedWake } from "@todo/store";
import { Effect } from "effect";
import { type HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import {
  type ClientKind,
  type ClientRegistry,
  clientKind,
} from "../diagnostics/clients.ts";
import { accessError, missingProfile, storage } from "../http/errors.ts";
import { currentTraceJoins } from "../http/tracing.ts";
import {
  feedResponse,
  inspect,
  type Publications,
  type Subscription,
} from "./connection.ts";
import type {
  StreamDeliveryHandle,
  StreamDeliveryTracker,
} from "./delivery.ts";
import { legacyPublications, legacySequence } from "./legacy.ts";
import { type PatchFeed, patchPublications } from "./patches.ts";

export type FeedRoutes = {
  readonly wake: FeedWake;
  readonly patch: PatchFeed;
  readonly signal: AbortSignal;
  /** Where Diagnostics lists the open streams; none when nobody lists them. */
  readonly clients?: ClientRegistry;
  readonly delivery?: StreamDeliveryTracker;
};

export function feedRoutes(
  authority: Authority,
  { wake, patch, signal, clients, delivery }: FeedRoutes,
) {
  const feed = authority.feed;
  function respond(
    { source }: HttpServerRequest.HttpServerRequest,
    profile: ProfileId,
    mode: "legacy" | "patch",
    client: { readonly kind: ClientKind; readonly lastEventId: string | null },
    read: (
      subscription: Subscription,
      delivered: (eventId: string) => void,
      streamDelivery?: StreamDeliveryHandle,
    ) => Publications,
  ) {
    return Effect.gen(function* () {
      const traceJoins = currentTraceJoins();
      const credential = yield* BearerCredential;
      const request =
        source instanceof Request
          ? AbortSignal.any([source.signal, signal])
          : signal;
      const lifetime = new AbortController();
      const open = yield* storage(() =>
        feed.open({ credential, profile }, request),
      );
      if (open.kind === "closed")
        return HttpServerResponse.empty({ status: 503 });
      if (open.kind === "profile_deleted")
        return yield* Effect.fail(missingProfile());
      if (open.kind === "auth_refused")
        return yield* Effect.fail(accessError(open));
      const { grant } = open;
      let streaming = false;
      let clientId: number | null = null;
      try {
        if (mode === "patch") {
          while (true) {
            const prepared = yield* storage(() => feed.position(grant));
            if (prepared.kind === "auth_refused")
              return yield* Effect.fail(accessError(prepared));
            const position = yield* storage(() => inspect(prepared));
            if (position.kind === "auth_refused")
              return yield* Effect.fail(accessError(position));
            if (position.kind === "stale") continue;
            if (position.value.scope !== "present")
              return yield* Effect.fail(missingProfile());
            break;
          }
        }
        // Listed from the moment its handshake is answered until it closes.
        clientId =
          clients?.connect(profile, client.kind, client.lastEventId) ?? null;
        const listed = clientId;
        const response = feedResponse({
          open,
          lifetime,
          request,
          mode,
          read: read(
            { feed, grant, signal: lifetime.signal },
            (eventId) => clients?.delivered(listed, eventId),
            delivery?.openStream(traceJoins),
          ),
        });
        if (lifetime.signal.aborted) clients?.disconnect(listed);
        else
          lifetime.signal.addEventListener(
            "abort",
            () => clients?.disconnect(listed),
            { once: true },
          );
        streaming = true;
        return response;
      } finally {
        if (!streaming) {
          open.close();
          clients?.disconnect(clientId);
        }
      }
    });
  }

  return [
    HttpApiBuilder.group(TodoApi, "changes", (handlers) =>
      handlers.handleRaw("stream", ({ params, headers, request }) => {
        const after = legacySequence(headers["last-event-id"]);
        if (after === undefined)
          return Effect.fail(
            new BadRequest({ message: "Invalid Last-Event-ID" }),
          );
        return respond(
          request,
          params.profile,
          "legacy",
          {
            kind: clientKind(headers["x-todo-client"]),
            lastEventId: headers["last-event-id"] ?? null,
          },
          (subscription, delivered, streamDelivery) =>
            legacyPublications(
              subscription,
              wake,
              after,
              headers["x-todo-generation"],
              delivered,
              streamDelivery,
            ),
        );
      }),
    ),
    HttpApiBuilder.group(TodoApi, "patches", (handlers) =>
      handlers.handleRaw("stream", ({ params, headers, request }) =>
        // A Patch client's Cursor is opaque, so its last event id is not shown.
        respond(
          request,
          params.profile,
          "patch",
          { kind: clientKind(headers["x-todo-client"]), lastEventId: null },
          (subscription, _delivered, streamDelivery) =>
            patchPublications(
              subscription,
              wake,
              patch,
              params.profile,
              headers["last-event-id"],
              streamDelivery,
            ),
        ),
      ),
    ),
  ] as const;
}
