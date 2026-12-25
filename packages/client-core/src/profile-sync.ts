import type { ProfileId } from "@todo/domain";
import { untilAbort } from "./cancellation.ts";
import type { ProfileScope } from "./client.ts";
import { ClientFailure, HttpRefusal, invalidResponse } from "./failures.ts";
import {
  type ConfirmedIntent,
  createIntents,
  type PendingIntent,
  type SyncedProfileScope,
} from "./intents.ts";
import {
  type RequestTrace,
  type SpanObserver,
  startSpan,
} from "./observation.ts";
import {
  applyPatch,
  createProfileStore,
  fromBootstrap,
  type ProfileSnapshot,
} from "./profile-store.ts";
import { createTaskQueries } from "./query/task-query.ts";
import type {
  TaskQuery,
  TaskQueryOptions,
  TaskQueryResult,
} from "./query/types.ts";

export type SelectProfile = (input: {
  readonly previousProfile: ProfileId;
  readonly signal: AbortSignal;
}) => Promise<ProfileId | null>;

export type ProfileSyncOptions = {
  readonly databaseIdentity?: string;
  readonly selectProfile?: SelectProfile;
  readonly onCredentialRejected?: () => void;
  /** Trace for the request that opens the Profile and its first Bootstrap. */
  readonly trace?: RequestTrace;
  readonly reconnectDelayMs?: number;
  readonly initialSnapshot?: ProfileSnapshot;
  /**
   * For a caller that waits for the Profile once: it fails, instead of trying for ever, when the first Bootstrap does
   * not come or stops for this long.
   */
  readonly openingSilenceMs?: number;
};

export type ConnectionState = "connected" | "reconnecting" | "offline";

export type ProfileSync = {
  getSnapshot(): ProfileSnapshot | null;
  getPendingIntents(): readonly PendingIntent[];
  getScope(): SyncedProfileScope | null;
  getConnectionState(): ConnectionState;
  queryTasks(
    query: TaskQuery,
    options?: TaskQueryOptions,
  ): Promise<TaskQueryResult>;
  subscribe(listener: () => void): () => void;
  subscribeConnection(listener: () => void): () => void;
  stop(): void;
  readonly done: Promise<void>;
};

/** A stream that was open for this long was no failure, although nothing changed meanwhile. */
const lastingMs = 5_000;
/** The delay between two attempts doubles up to this many times the first one. */
const longestDelay = 20;

export function startProfileSync({
  profile,
  openScope,
  closeScope,
  signal,
  stop,
  observe,
  options,
  confirmed,
}: {
  readonly profile: ProfileId;
  readonly openScope: (profile: ProfileId) => ProfileScope;
  readonly closeScope: () => void;
  readonly signal: AbortSignal;
  readonly stop: (afterStop?: () => void) => void;
  readonly observe: SpanObserver | undefined;
  readonly options: ProfileSyncOptions;
  readonly confirmed?: readonly ConfirmedIntent[];
}) {
  const store = createProfileStore();
  const queries = createTaskQueries(observe);
  const intents = createIntents({
    ...(confirmed === undefined ? {} : { confirmed }),
    getThrough: () => store.getSnapshot()?.through,
    publish: () => publish(store.getSnapshot()),
  });
  const open = (profile: ProfileId) => intents.bind(openScope(profile));
  let scope = open(profile);
  signal.addEventListener(
    "abort",
    () => {
      intents.clear("stale_scope");
      queries.suspend();
      queries.clear();
      publish(null);
    },
    { once: true },
  );

  let connectionState: ConnectionState = "connected";
  const connectionListeners = new Set<() => void>();
  function setConnectionState(next: ConnectionState) {
    if (next === connectionState) return;
    connectionState = next;
    for (const listener of connectionListeners) listener();
  }

  const done = run().catch((error: unknown) => {
    setConnectionState("offline");
    closeScope();
    queries.suspend();
    queries.clear();
    intents.clear("unknown");
    publish(store.getSnapshot());
    throw error;
  });
  void done.catch(() => {});

  const sync: ProfileSync = {
    getSnapshot: store.getSnapshot,
    getPendingIntents: store.getPendingIntents,
    queryTasks: queries.queryTasks,
    getScope: () =>
      store.getSnapshot() === null || !scope.commit(() => {}) ? null : scope,
    getConnectionState: () => connectionState,
    subscribe: store.subscribe,
    subscribeConnection(listener) {
      connectionListeners.add(listener);
      return () => {
        connectionListeners.delete(listener);
      };
    },
    stop: () => stop(),
    done,
  };
  return {
    sync,
    transfer: intents.transfer,
    currentProfile: () => scope.profile,
  };

  function publish(snapshot: ProfileSnapshot | null) {
    store.publish(snapshot, snapshot === null ? [] : intents.getPending());
  }

  async function run() {
    let openingTrace = options.trace;
    let reconnect = false;
    let scopeChanged = false;
    let failures = 0;

    const initial = options.initialSnapshot;
    if (!signal.aborted && initial && initial.profile_id === profile) {
      queries.suspend();
      queries.clear();
      try {
        await queries.prepare([...initial.tasks.values()], [], {
          signal,
          ...(openingTrace === undefined ? {} : { trace: openingTrace }),
        });
      } catch (error) {
        if (signal.aborted) return;
        throw error;
      }
      if (signal.aborted) return;
      intents.advance(initial.through, true);
      queries.setCut(initial);
      publish(initial);
    }

    while (!signal.aborted) {
      const isReconnect = reconnect;
      reconnect = true;
      let probing = scopeChanged;
      const cursor = store.getSnapshot()?.cursor;
      const { openingSilenceMs } = options;
      const once = openingSilenceMs !== undefined && cursor === undefined;
      let resumed = false;
      let answered = false;
      const openedAt = performance.now();
      try {
        stream: for await (const envelope of scope.patches({
          // A resumed stream says nothing until the next Patch, so the connection is back before one comes.
          ...(cursor === undefined
            ? {}
            : {
                cursor,
                onIdle: () => {
                  resumed = true;
                  if (!signal.aborted) setConnectionState("connected");
                },
              }),
          ...(openingTrace === undefined ? {} : { trace: openingTrace }),
          ...(once && { silenceMs: openingSilenceMs }),
        })) {
          if (signal.aborted) return;
          answered = true;
          switch (envelope.kind) {
            case "bootstrap": {
              const trace = openingTrace;
              const finish = startSpan(
                observe,
                openingTrace,
                "sync_bootstrap",
                signal,
              );
              openingTrace = undefined;
              queries.suspend();
              queries.clear();
              await queries.prepare(envelope.tasks, [], { signal, trace });
              if (signal.aborted) {
                finish("failed");
                return;
              }
              const next = fromBootstrap(envelope);
              intents.advance(envelope.through, true);
              queries.setCut(next);
              setConnectionState("connected");
              publish(next);
              finish("completed");
              probing = false;
              scopeChanged = false;
              break;
            }
            case "patch": {
              openingTrace = undefined;
              const before = store.getSnapshot();
              if (before === null)
                throw invalidResponse("A Todo Patch requires a Bootstrap.");
              const trace =
                envelope.predecessor === before.cursor
                  ? intents.traceForPatch(before.through, envelope.through)
                  : undefined;
              const finish = startSpan(observe, trace, "sync_patch", signal);
              const next = applyPatch(before, envelope);
              if (next === null) {
                finish("failed");
                break stream;
              }
              queries.suspend();
              await queries.prepare(
                envelope.tasks.upserted,
                envelope.tasks.removed,
                { signal, trace },
              );
              if (signal.aborted) {
                finish("failed");
                return;
              }
              intents.advance(next.through, false);
              queries.setCut(next);
              setConnectionState("connected");
              publish(next);
              finish("completed");
              break;
            }
            case "reset": {
              const finish = startSpan(
                observe,
                undefined,
                "sync_reset",
                signal,
              );
              queries.suspend();
              queries.clear();
              scope = open(scope.profile);
              if (envelope.reason === "scope_changed")
                intents.clear("stale_scope");
              publish(null);
              finish("completed", { reset_reason: envelope.reason });
              scopeChanged = envelope.reason === "scope_changed";
              probing = false;
              break stream;
            }
          }
        }
        if (probing)
          throw invalidResponse(
            "The Todo Profile Bootstrap ended before a response was established.",
          );
        if (
          !signal.aborted &&
          store.getSnapshot() !== null &&
          (resumed || answered || failures === 0)
        )
          setConnectionState("reconnecting");
      } catch (error) {
        if (signal.aborted) return;
        if (
          isReconnect &&
          error instanceof ClientFailure &&
          error.code === "auth_required"
        ) {
          try {
            stop(options.onCredentialRejected);
          } catch {
            // The host callback cannot replace the authentication failure.
          }
          throw error;
        }
        if (probing) {
          if (!(error instanceof HttpRefusal) || error.status !== 404)
            throw error;
          const previousProfile = scope.profile;
          closeScope();
          if (!options.selectProfile) throw error;
          const next = await untilAbort(
            options.selectProfile({ previousProfile, signal }),
            signal,
          ).catch((failure: unknown) => {
            if (signal.aborted) return null;
            throw failure;
          });
          if (signal.aborted) return;
          if (next === null || next === previousProfile) throw error;
          scope = open(next);
          scopeChanged = false;
          continue;
        }
        if (
          once ||
          !(error instanceof ClientFailure) ||
          error.code !== "server_required"
        )
          throw error;
        if (store.getSnapshot() !== null) setConnectionState("offline");
      }

      // Only time counts here. A server can send a Bootstrap and a Reset hundreds of times a second.
      if (performance.now() - openedAt >= lastingMs) failures = 0;
      if (failures > 0 && !signal.aborted)
        await waitToReconnect(
          (options.reconnectDelayMs ?? 250) *
            Math.min(2 ** (failures - 1), longestDelay),
          signal,
        );
      failures += 1;
    }
  }
}

function waitToReconnect(delay: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(finish, delay);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    signal.addEventListener("abort", finish, { once: true });
  });
}
