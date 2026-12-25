import type { ProfileId } from "@todo/domain";
import type { Effect } from "effect";
import { operationLifetime } from "./cancellation.ts";
import {
  invalidArgs,
  runtimeFailure,
  unknownWriteOutcome,
} from "./failures.ts";
import {
  type ClientOptions,
  createHttp,
  runRequest,
  type ScopeIdentity,
  type TodoHttpApi,
} from "./http.ts";
import { type ConfirmedIntent, retireConfirmation } from "./intents.ts";
import type { RequestOptions } from "./observation.ts";
import { type OperationReadOptions, readOperation } from "./operation-read.ts";
import { type PatchFeedOptions, readPatchFeed } from "./patch-feed.ts";
import {
  type ProfileSync,
  type ProfileSyncOptions,
  startProfileSync,
} from "./profile-sync.ts";

export type ProfileScope = ReturnType<typeof scoped<ProfileId>>;

type Transfer = (
  identity: ScopeIdentity<ProfileId>,
  databaseIdentity: string | undefined,
) => Promise<readonly ConfirmedIntent[]>;
const transfers = new WeakMap<
  ProfileSync,
  {
    readonly epoch: AbortController;
    readonly transfer: Transfer;
  }
>();

export function createClient(options: ClientOptions) {
  const http = createHttp(options);
  let active: AbortController | undefined;
  let pendingReconnect: symbol | undefined;

  function activate() {
    pendingReconnect = undefined;
    const previous = active;
    const epoch = new AbortController();
    active = epoch;
    previous?.abort();
    return epoch;
  }

  function signOut() {
    pendingReconnect = undefined;
    clearActive();
  }

  function clearActive() {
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
      return syncProfile(identity, syncOptions);
    },
    async reconnectProfile(
      previous: ProfileSync,
      identity: ScopeIdentity<ProfileId>,
      {
        signal,
        ...syncOptions
      }: ProfileSyncOptions & { readonly signal?: AbortSignal } = {},
    ) {
      signal?.throwIfAborted();
      const source = transfers.get(previous);
      const opening = Symbol();
      pendingReconnect = opening;
      if (source?.epoch !== active) clearActive();
      try {
        const confirmed = await source?.transfer(
          identity,
          syncOptions.databaseIdentity,
        );
        if (pendingReconnect !== opening || signal?.aborted) {
          for (const intent of confirmed ?? []) retireConfirmation(intent);
          signal?.throwIfAborted();
          throw runtimeFailure(
            "cancelled",
            "The Todo reconnect was superseded.",
          );
        }
        return syncProfile(identity, syncOptions, confirmed);
      } finally {
        if (pendingReconnect === opening) pendingReconnect = undefined;
      }
    },
  };

  function syncProfile(
    identity: ScopeIdentity<ProfileId>,
    syncOptions: ProfileSyncOptions,
    confirmed?: readonly ConfirmedIntent[],
  ) {
    const epoch = activate();
    let current: ReturnType<typeof operationLifetime> | undefined;
    function closeScope() {
      current?.close();
      current = undefined;
    }
    epoch.signal.addEventListener("abort", closeScope, { once: true });
    const { sync, transfer, currentProfile } = startProfileSync({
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
      ...(confirmed === undefined ? {} : { confirmed }),
    });
    transfers.set(sync, {
      epoch,
      async transfer(replacement, databaseIdentity) {
        transfers.delete(sync);
        const carried = await transfer(
          databaseIdentity !== undefined &&
            databaseIdentity === syncOptions.databaseIdentity &&
            replacement.credential === identity.credential &&
            replacement.profile === currentProfile(),
        );
        if (active === epoch) clearActive();
        return carried;
      },
    });
    epoch.signal.addEventListener("abort", () => transfers.delete(sync), {
      once: true,
    });
    return sync;
  }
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
      const sent = { write: false };
      try {
        const result = await runRequest(
          http,
          identity,
          lifetime,
          options,
          call,
          sent,
        );
        lifetime.assertCurrent();
        return result;
      } catch (error) {
        // "The scope has changed" would sound as if nothing had been sent.
        if (epoch.aborted && sent.write) throw unknownWriteOutcome();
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
    operation(
      this: { readonly profile: ProfileId },
      seq: number,
      options: OperationReadOptions,
    ) {
      if (profile === null)
        throw invalidArgs("A Todo operation read requires a Profile.");
      return readOperation(http, { credential, profile }, epoch, seq, options);
    },
    commit(publish: () => void): boolean {
      if (epoch.aborted) return false;
      publish();
      return true;
    },
  };
}
