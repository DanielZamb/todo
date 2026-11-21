import {
  BearerCredential,
  ProfileList,
  TodoApi,
  Unauthorized,
} from "@todo/contract";
import type { Authority } from "@todo/store";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { storage } from "./errors.ts";
import type { HttpSpans } from "./tracing.ts";

export function profileListHandler(authority: Authority, spans: HttpSpans) {
  return HttpApiBuilder.handler(TodoApi, "reads", "profiles", ({ query }) =>
    Effect.gen(function* () {
      const credential = yield* BearerCredential;
      const result = yield* storage(() =>
        authority.listProfiles(credential, query.include_projects === "true"),
      );
      if (result.kind === "auth_refused")
        return yield* Effect.fail(new Unauthorized({ message: result.detail }));
      return result.profiles;
    }).pipe(spans.encode(ProfileList)),
  );
}
