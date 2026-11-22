import {
  BearerCredential,
  LookupMatches,
  TodoApi,
  Unauthorized,
} from "@todo/contract";
import type { Authority } from "@todo/store";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { storage } from "./errors.ts";
import { type HttpSpans, noteTaskOperation } from "./tracing.ts";

/** GET /tasks/lookup: the Store reads every Profile this credential may see. */
export function taskLookupHandler(authority: Authority, spans: HttpSpans) {
  return HttpApiBuilder.handler(TodoApi, "reads", "lookup", ({ query }) =>
    Effect.gen(function* () {
      noteTaskOperation("profiles.lookup");
      const credential = yield* BearerCredential;
      const result = yield* storage(() =>
        authority.lookupTasks(credential, query.prefix),
      );
      if (result.kind === "auth_refused")
        return yield* Effect.fail(new Unauthorized({ message: result.detail }));
      return result.matches;
    }).pipe(spans.encode(LookupMatches)),
  );
}
