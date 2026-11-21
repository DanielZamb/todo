import { BadRequest, BearerCredential, TodoApi } from "@todo/contract";
import type { ProfileId } from "@todo/domain";
import type { Authority, FeedWake } from "@todo/store";
import { Effect } from "effect";
import { type HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { accessError, missingProfile, storage } from "../http/errors.ts";
import {
  feedResponse,
  inspect,
  type Publications,
  type Subscription,
} from "./connection.ts";
import { legacyPublications, legacySequence } from "./legacy.ts";
import { type PatchFeed, patchPublications } from "./patches.ts";

export type FeedRoutes = {
  readonly wake: FeedWake;
  readonly patch: PatchFeed;
  readonly signal: AbortSignal;
};

export function feedRoutes(
  authority: Authority,
  { wake, patch, signal }: FeedRoutes,
) {
  const feed = authority.feed;
  function respond(
    { source }: HttpServerRequest.HttpServerRequest,
    profile: ProfileId,
    mode: "legacy" | "patch",
    read: (subscription: Subscription) => Publications,
  ) {
    return Effect.gen(function* () {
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
        const response = feedResponse({
          open,
          lifetime,
          request,
          mode,
          read: read({ feed, grant, signal: lifetime.signal }),
        });
        streaming = true;
        return response;
      } finally {
        if (!streaming) open.close();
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
        return respond(request, params.profile, "legacy", (subscription) =>
          legacyPublications(
            subscription,
            wake,
            after,
            headers["x-todo-generation"],
          ),
        );
      }),
    ),
    HttpApiBuilder.group(TodoApi, "patches", (handlers) =>
      handlers.handleRaw("stream", ({ params, headers, request }) =>
        respond(request, params.profile, "patch", (subscription) =>
          patchPublications(
            subscription,
            wake,
            patch,
            params.profile,
            headers["last-event-id"],
          ),
        ),
      ),
    ),
  ] as const;
}
