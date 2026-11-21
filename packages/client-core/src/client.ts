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
import { type ProfileSyncOptions, startProfileSync } from "./profile-sync.ts";

export type ProfileScope = ReturnType<typeof scoped<ProfileId>>;

export function createClient(options: ClientOptions) {
  const http = createHttp(options);
  let active: AbortController | undefined;

  function activate() {
    const previous = active;
    const epoch = new AbortController();
    active = epoch;
    previous?.abort();
    return epoch;
  }

  function signOut() {
    const previous = active;
    active = undefined;
    previous?.abort();
  }

  return {
    signOut,
    setScope<P extends ProfileId | null>(identity: ScopeIdentity<P>) {
      return scoped(http, identity, activate().signal);
    },
    syncProfile(
      identity: ScopeIdentity<ProfileId>,
      syncOptions: ProfileSyncOptions = {},
    ) {
      const epoch = activate();
      let current: ReturnType<typeof operationLifetime> | undefined;
      function closeScope() {
        current?.close();
        current = undefined;
      }
      epoch.signal.addEventListener("abort", closeScope, { once: true });
      return startProfileSync({
        profile: identity.profile,
        openScope(profile) {
          closeScope();
          current = operationLifetime(epoch.signal, undefined);
          return scoped(
            http,
            { credential: identity.credential, profile },
            current.signal,
          );
        },
        closeScope,
        signal: epoch.signal,
        stop(afterStop) {
          if (active !== epoch) return;
          signOut();
          if (active === undefined) afterStop?.();
        },
        observe: options.observe,
        options: syncOptions,
      });
    },
  };
}

function scoped<P extends ProfileId | null>(
  http: ReturnType<typeof createHttp>,
  { credential, profile }: ScopeIdentity<P>,
  epoch: AbortSignal,
) {
  const identity = { credential, profile };
  return {
    profile,
    async request<A, E>(
      call: (api: TodoHttpApi, profile: P) => Effect.Effect<A, E>,
      options: RequestOptions = {},
    ): Promise<A> {
      const lifetime = operationLifetime(epoch, options.signal);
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
        if (epoch.aborted) lifetime.assertCurrent();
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
      return readPatchFeed(http, { credential, profile }, epoch, options);
    },
    commit(publish: () => void): boolean {
      if (epoch.aborted) return false;
      publish();
      return true;
    },
  };
}
