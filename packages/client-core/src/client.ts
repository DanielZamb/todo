import type { ProfileId } from "@todo/domain";
import type { Effect } from "effect";
import { operationLifetime } from "./cancellation.ts";
import { invalidArgs } from "./failures.ts";
import {
  type ClientOptions,
  createHttp,
  runRequest,
  type ScopeIdentity,
  type TodoHttpApi,
} from "./http.ts";
import type { RequestOptions } from "./observation.ts";
import { type PatchFeedOptions, readPatchFeed } from "./patch-feed.ts";

export function createClient(options: ClientOptions) {
  const http = createHttp(options);
  let active: AbortController | undefined;

  function signOut() {
    const previous = active;
    active = undefined;
    previous?.abort();
  }

  return {
    signOut,
    setScope<P extends ProfileId | null>({
      credential,
      profile,
    }: ScopeIdentity<P>) {
      const previous = active;
      const epoch = new AbortController();
      active = epoch;
      previous?.abort();
      const identity = { credential, profile };
      return {
        profile,
        async request<A, E>(
          call: (api: TodoHttpApi, profile: P) => Effect.Effect<A, E>,
          options: RequestOptions = {},
        ): Promise<A> {
          const lifetime = operationLifetime(epoch.signal, options.signal);
          try {
            const result = await runRequest(
              http,
              identity,
              lifetime,
              options,
              call,
            );
            lifetime.assertCurrent();
            return result;
          } catch (error) {
            if (epoch.signal.aborted) lifetime.assertCurrent();
            throw error;
          } finally {
            lifetime.close();
          }
        },
        patches(
          this: { readonly profile: ProfileId },
          options: PatchFeedOptions = {},
        ) {
          if (profile === null)
            throw invalidArgs("A Todo Patch feed requires a Profile.");
          return readPatchFeed(
            http,
            { credential, profile },
            epoch.signal,
            options,
          );
        },
        commit(publish: () => void): boolean {
          if (epoch.signal.aborted) return false;
          publish();
          return true;
        },
      };
    },
  };
}
