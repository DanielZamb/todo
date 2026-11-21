import type {
  IntentOutcome,
  ProfileSnapshot,
  ProfileSync,
  RequestOptions,
  SyncedProfileScope,
} from "@todo/client-core";
import type { InteractionCategory } from "@todo/profiler";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { ShellInteraction, ShellProfiler } from "../shell/interaction.ts";
import {
  connectDesktop,
  endDesktopSession,
  profilesCall,
  rejectedCredential,
  sessionError,
} from "./connection.ts";

type ProfileId = ProfileSnapshot["profile_id"];
type Profile = Pick<ProfileSnapshot["catalog"]["profile"], "id" | "name">;
export type SignInMethod = "passphrase" | "token";
export type CredentialProgress = "Signing in…" | "Signing out…";
type Recovery = Extract<IntentOutcome, { kind: "unknown" }>;
type HistoryTask = NonNullable<Recovery["recovery"]["task"]>;
function readHistory(
  scope: SyncedProfileScope,
  task: HistoryTask,
  options?: RequestOptions,
) {
  return scope.request(
    (api, profile) => api.reads.history({ params: { profile, task } }),
    options,
  );
}
type HistoryStatus =
  | { kind: "loading" }
  | { kind: "loaded"; entries: Awaited<ReturnType<typeof readHistory>> }
  | { kind: "failed" };
type History = HistoryStatus & { task: HistoryTask };
type View = (
  | { kind: "starting" }
  | {
      kind: "signedOut";
      error?: string;
      busy?: CredentialProgress;
      clearRequired?: boolean;
    }
  | { kind: "unavailable"; error: string; canSignOut: boolean }
  | {
      kind: "choosing";
      profiles: readonly Profile[];
      loading?: boolean;
      error?: string;
    }
  | {
      kind: "profile";
      snapshot: ProfileSnapshot;
      profiles: readonly Profile[];
      recovery?: Recovery;
      history?: History;
      reconnecting: boolean;
      connectionError?: string;
      pending: ReturnType<ProfileSync["getPendingIntents"]>;
      canWrite: boolean;
    }
) & { signingOut?: boolean; signOutError?: string };

type Receipt = { interaction: ShellInteraction; failed: boolean };

export function createDesktopSession(
  bridge: DesktopBridge,
  profiler?: ShellProfiler,
) {
  let view: View = { kind: "starting" };
  const listeners = new Set<() => void>();
  let receipt: Receipt | undefined;
  let observation: ShellInteraction | undefined;
  let action = new AbortController();
  let connection: ReturnType<typeof connectDesktop> | undefined;
  let session: { value: string; stored: boolean } | undefined;
  let profiles: readonly Profile[] = [];
  let selection: ProfileId | undefined;
  let active: ProfileSync | undefined;
  let unsubscribe: (() => void) | undefined;
  let accessVersion = 0;
  let recovery:
    | {
        result: Recovery;
        profile: ProfileId;
        databaseIdentity: string | undefined;
      }
    | undefined;

  function publish(next: View, outcome?: "completed" | "failed") {
    view = next;
    if (outcome !== undefined && observation) {
      receipt = { interaction: observation, failed: outcome === "failed" };
      observation = undefined;
    }
    for (const listener of listeners) listener();
  }

  function begin(
    category?: InteractionCategory,
    event?: { input: "keyboard" | "pointer" | "unknown"; compact: boolean },
  ) {
    action.abort();
    action = new AbortController();
    observation?.end("superseded");
    observation =
      category &&
      profiler?.startInteraction(category, {
        ...(event
          ? {
              input_kind: event.input,
              mode: event.compact ? "compact" : "full",
            }
          : {}),
      });
    return action.signal;
  }

  function stopProfile() {
    accessVersion++;
    recovery = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    const previous = active;
    active = undefined;
    previous?.stop();
  }

  function visibleRecovery(snapshot: ProfileSnapshot) {
    if (!recovery) return;
    return recovery.profile === snapshot.profile_id &&
      recovery.databaseIdentity !== undefined &&
      recovery.databaseIdentity === connection?.endpoint.databaseIdentity
      ? recovery.result
      : ({
          ...recovery.result,
          recovery: { kind: "history" },
        } satisfies Recovery);
  }

  function retireConnection() {
    stopProfile();
    connection?.close();
    connection = undefined;
  }

  function watch(sync: ProfileSync) {
    active = sync;
    const update = () => {
      if (active !== sync) return;
      const snapshot = sync.getSnapshot();
      if (!snapshot) {
        publish({ kind: "choosing", profiles, loading: true });
        return;
      }
      const previous =
        view.kind === "profile" &&
        view.snapshot.profile_id === snapshot.profile_id
          ? view
          : undefined;
      if (selection !== snapshot.profile_id) {
        accessVersion++;
        recovery = undefined;
      }
      const unknown = visibleRecovery(snapshot);
      selection = snapshot.profile_id;
      publish(
        {
          kind: "profile",
          snapshot,
          profiles,
          pending: sync.getPendingIntents(),
          canWrite: sync.getScope() !== null,
          reconnecting: previous?.reconnecting ?? false,
          ...(unknown && { recovery: unknown }),
          ...(previous?.history && { history: previous.history }),
          ...(previous?.signOutError && {
            signOutError: previous.signOutError,
          }),
          ...(previous?.connectionError && {
            connectionError: previous.connectionError,
          }),
        },
        previous?.reconnecting ? undefined : "completed",
      );
    };
    unsubscribe = sync.subscribe(update);
    if (sync.getSnapshot()) update();
    void sync.done.catch(async (error: unknown) => {
      if (active !== sync) return;
      if (rejectedCredential(error)) {
        begin({ inventory_id: "I02", subtype: "sessionExpiry" });
        await clearRejected();
      } else if (view.kind === "profile") {
        publish(
          {
            ...view,
            reconnecting: false,
            canWrite: false,
            connectionError: sessionError(error),
          },
          "failed",
        );
      } else {
        publish(
          { kind: "choosing", profiles, error: sessionError(error) },
          "failed",
        );
      }
    });
  }

  function syncOptions(current: NonNullable<typeof connection>, value: string) {
    return {
      ...observation?.request(),
      ...(current.endpoint.databaseIdentity === undefined
        ? {}
        : { databaseIdentity: current.endpoint.databaseIdentity }),
      async selectProfile({
        previousProfile,
        signal,
      }: {
        previousProfile: ProfileId;
        signal: AbortSignal;
      }) {
        const directory = current.authority.setScope({
          credential: value,
          profile: null,
        });
        const updated = await directory.request(profilesCall, { signal });
        signal.throwIfAborted();
        const replacement = updated.find(({ id }) => id !== previousProfile);
        directory.commit(() => {
          profiles = updated;
          if (!replacement) publish({ kind: "choosing", profiles });
        });
        return replacement?.id ?? null;
      },
    };
  }

  function select(id: ProfileId) {
    if (!connection || !session) return;
    stopProfile();
    selection = id;
    publish({ kind: "choosing", profiles, loading: true });
    const credential = session.value;
    watch(
      connection.data.syncProfile(
        { profile: id, credential },
        syncOptions(connection, credential),
      ),
    );
  }

  async function clearLocal(error?: string) {
    profiles = [];
    selection = undefined;
    session = undefined;
    retireConnection();
    publish({ kind: "signedOut", busy: "Signing out…" });
    try {
      await bridge.credential.clear();
    } catch {
      publish(
        {
          kind: "signedOut",
          error: "Could not remove the saved credential. Retry sign-out.",
          clearRequired: true,
        },
        "failed",
      );
      return false;
    }
    publish(
      { kind: "signedOut", ...(error === undefined ? {} : { error }) },
      error ? "failed" : "completed",
    );
    return true;
  }

  async function clearRejected() {
    await clearLocal("The credential was rejected. Sign in again.");
  }

  async function authorize(
    signal: AbortSignal,
    input?: { method: SignInMethod; value: string },
  ) {
    const hadSaved = session !== undefined;
    try {
      if (!input && !session) {
        const saved = await bridge.credential.read();
        signal.throwIfAborted();
        if (saved === null) {
          observation?.end("superseded");
          observation = undefined;
          publish({ kind: "signedOut" });
          return;
        }
        session = { value: saved, stored: true };
      }
      const endpoint = await bridge.endpoint();
      signal.throwIfAborted();
      retireConnection();
      const current = connectDesktop(bridge, endpoint, profiler?.observeSpan);
      connection = current;
      let value = input?.value ?? session?.value;
      if (input?.method === "passphrase") {
        const publicScope = current.authority.setScope({
          credential: null,
          profile: null,
        });
        const issued = await publicScope.request(
          (api) => api.signIn.signIn({ payload: { passphrase: input.value } }),
          observation?.request(signal) ?? { signal },
        );
        value = issued.credential;
      }
      if (value === undefined) return;
      const directory = current.authority.setScope({
        credential: value,
        profile: null,
      });
      const list = await directory.request(
        profilesCall,
        observation?.request(signal) ?? { signal },
      );
      signal.throwIfAborted();
      if (!session?.stored) {
        await bridge.credential.store(value);
        signal.throwIfAborted();
        session = { value, stored: true };
      }
      directory.commit(() => {
        profiles = list;
        const only = list.length === 1 ? list[0] : undefined;
        if (only) select(only.id);
        else publish({ kind: "choosing", profiles }, "completed");
      });
    } catch (error) {
      if (signal.aborted) return;
      retireConnection();
      if (rejectedCredential(error) && !input) {
        await clearRejected();
      } else if (input) {
        publish({ kind: "signedOut", error: sessionError(error) }, "failed");
      } else {
        publish(
          {
            kind: "unavailable",
            error: sessionError(error),
            canSignOut: hadSaved || session !== undefined,
          },
          "failed",
        );
      }
    }
  }

  type Input = Parameters<typeof begin>[1];
  type Submission = Parameters<SyncedProfileScope["submitIntent"]>;

  function submitIntent(...args: Submission) {
    if (view.kind !== "profile" || !view.canWrite || view.reconnecting) return;
    const scope = active?.getScope();
    if (!scope || scope.profile !== view.snapshot.profile_id) return;
    const version = accessVersion;
    const databaseIdentity = connection?.endpoint.databaseIdentity;
    const intent = scope.submitIntent(...args);
    void intent.result.then((result) => {
      if (result.kind !== "unknown" || version !== accessVersion) return;
      recovery = { result, profile: scope.profile, databaseIdentity };
      if (view.kind === "profile" && !view.reconnecting) {
        const unknown = visibleRecovery(view.snapshot);
        if (unknown) publish({ ...view, recovery: unknown });
      }
    });
    return intent;
  }

  return {
    getView: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    takeReceipt(rendered: View) {
      if (view !== rendered) return;
      const result = receipt;
      receipt = undefined;
      return result;
    },
    restore() {
      return authorize(
        begin({ inventory_id: "I01", subtype: "restoreSession" }),
      );
    },
    close() {
      begin();
      retireConnection();
    },
    signIn(method: SignInMethod, value: string, input: Input) {
      if (view.kind !== "signedOut" || view.busy || view.clearRequired) return;
      const signal = begin({ inventory_id: "I01", subtype: "signIn" }, input);
      publish({ kind: "signedOut", busy: "Signing in…" });
      return authorize(signal, { method, value });
    },
    retry(input: Input) {
      if (view.kind !== "unavailable" || view.signingOut) return;
      const signal = begin(
        { inventory_id: "I01", subtype: "retrySession" },
        input,
      );
      publish({ kind: "starting" });
      return authorize(signal);
    },
    choose(id: ProfileId, input: Input) {
      if (
        !profiles.some((profile) => profile.id === id) ||
        (view.kind === "profile" && view.snapshot.profile_id === id)
      )
        return;
      begin({ inventory_id: "I03", subtype: "profileSwitch" }, input);
      select(id);
    },
    async signOut(input: Input) {
      if (view.signingOut || (view.kind === "signedOut" && !view.clearRequired))
        return;
      const saved = session;
      const signal = begin({ inventory_id: "I02", subtype: "signOut" }, input);
      if (!saved || saved.value.startsWith("tok_")) {
        await clearLocal();
        return;
      }

      const before = view;
      const endpoint = connection?.endpoint;
      const retainedRecovery = recovery;
      stopProfile();
      recovery = retainedRecovery;
      const version = accessVersion;
      const profileView =
        before.kind === "profile"
          ? {
              ...before,
              canWrite: false,
              pending: [],
              reconnecting: false,
            }
          : before;
      if (profileView.kind === "profile") delete profileView.history;
      publish({ ...profileView, signingOut: true });
      const stillCurrent = () =>
        !signal.aborted && session === saved && accessVersion === version;
      try {
        const requestSignal = AbortSignal.any([
          signal,
          AbortSignal.timeout(5000),
        ]);
        await endDesktopSession(
          bridge,
          endpoint,
          saved.value,
          { ...observation?.request(requestSignal), signal: requestSignal },
          profiler?.observeSpan,
        );
      } catch (error) {
        if (!stillCurrent()) return;
        if (rejectedCredential(error)) {
          await clearRejected();
          return;
        }
        publish(
          { ...profileView, signOutError: "Could not sign out. Try again." },
          "failed",
        );
        if (connection && selection) {
          watch(
            connection.data.syncProfile(
              { profile: selection, credential: saved.value },
              syncOptions(connection, saved.value),
            ),
          );
        }
        return;
      }
      if (stillCurrent()) await clearLocal();
    },
    async reconnect(input: Input) {
      if (
        view.kind !== "profile" ||
        view.reconnecting ||
        !session ||
        !connection ||
        !active ||
        !selection
      )
        return;
      const signal = begin(
        { inventory_id: "I30", subtype: "reconnect" },
        input,
      );
      const old = connection;
      const previous = active;
      const profile = selection;
      const credential = session.value;
      publish({ ...view, reconnecting: true });
      try {
        const endpoint = await bridge.endpoint();
        signal.throwIfAborted();
        const next = connectDesktop(bridge, endpoint, profiler?.observeSpan);
        const directory = next.authority.setScope({
          credential,
          profile: null,
        });
        unsubscribe?.();
        unsubscribe = undefined;
        publish({ kind: "choosing", profiles: [], loading: true });
        try {
          const list = await directory.request(
            profilesCall,
            observation?.request(signal) ?? { signal },
          );
          signal.throwIfAborted();
          profiles = list;
          const id =
            list.find((entry) => entry.id === profile)?.id ?? list[0]?.id;
          if (!id) {
            stopProfile();
            old.close();
            connection = next;
            publish({ kind: "choosing", profiles }, "completed");
            return;
          }
          const sync = await next.data.reconnectProfile(
            previous,
            { profile: id, credential },
            { ...syncOptions(next, credential), signal },
          );
          signal.throwIfAborted();
          old.close();
          connection = next;
          selection = id;
          watch(sync);
        } catch (error) {
          next.close();
          throw error;
        }
      } catch (error) {
        if (signal.aborted) return;
        if (rejectedCredential(error)) await clearRejected();
        else {
          retireConnection();
          publish(
            {
              kind: "unavailable",
              error: sessionError(error),
              canSignOut: true,
            },
            "failed",
          );
        }
      }
    },
    submitIntent,
    submitTaskIntent(profile: ProfileId, ...args: Submission) {
      if (
        view.kind !== "profile" ||
        view.snapshot.profile_id !== profile ||
        (args[1]?.task && !view.snapshot.tasks.has(args[1].task))
      )
        return;
      return submitIntent(...args);
    },
    queryTasks(
      snapshot: ProfileSnapshot,
      ...args: Parameters<ProfileSync["queryTasks"]>
    ) {
      if (active?.getSnapshot() === snapshot) return active.queryTasks(...args);
    },
    clearHistory(task: HistoryTask) {
      if (view.kind !== "profile" || view.history?.task !== task) return;
      const next = { ...view };
      delete next.history;
      publish(next);
    },
    async openHistory(selected?: HistoryTask, options?: RequestOptions) {
      if (view.kind !== "profile" || view.reconnecting || view.signingOut)
        return;
      const task = selected ?? view.recovery?.recovery.task;
      const scope = active?.getScope();
      if (!task || !scope || scope.profile !== view.snapshot.profile_id) return;
      const request: History = { task, kind: "loading" };
      publish({ ...view, history: request });
      const settle = (result: HistoryStatus) => {
        scope.commit(() => {
          if (
            view.kind === "profile" &&
            view.history === request &&
            !view.reconnecting &&
            !options?.signal?.aborted
          )
            publish({ ...view, history: { task, ...result } });
        });
      };
      try {
        const entries = await readHistory(scope, task, options);
        settle({ kind: "loaded", entries });
      } catch {
        settle({ kind: "failed" });
      }
    },
  };
}
