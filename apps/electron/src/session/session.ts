import type {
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
  issueCredential,
  profilesCall,
  readHistory,
  rejectedCredential,
  sessionError,
} from "./connection.ts";
import { createDraftKeeper } from "./kept-drafts.ts";
import * as recoveryUi from "./recovery-interactions.ts";
import {
  buildSyncOptions,
  createSessionBridges,
  fetchReconnectedProfileList,
} from "./session-bridges.ts";
import { createAdminScopeStore } from "./session-diagnostics.ts";
import { resolveInitialProfileId } from "./session-profile-selection.ts";
import { createSessionStatePersistence } from "./session-state-persistence.ts";
import {
  type History,
  type HistoryStatus,
  type HistoryTask,
  type Profile,
  type ProfileId,
  type Receipt,
  type RetainedRecovery,
  type SignInMethod,
  startSessionInteraction,
  type View,
} from "./session-types.ts";

export type { ProfileRequestResult } from "./session-requests.ts";
export type { TokenOpResult } from "./session-tokens.ts";
export type { CredentialProgress, SignInMethod } from "./session-types.ts";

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
  const adminScope = createAdminScopeStore();
  let recovery: RetainedRecovery | undefined;
  let selectSeq = 0;
  const persistence = createSessionStatePersistence(bridge);
  const drafts = createDraftKeeper(bridge);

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
    observation = startSessionInteraction(
      profiler,
      observation,
      category,
      event,
    );
    return action.signal;
  }

  function stopProfile() {
    selectSeq++;
    persistence.cancelPending();
    accessVersion++;
    recovery = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    const previous = active;
    active = undefined;
    previous?.stop();
  }

  function retireConnection() {
    stopProfile();
    adminScope.clear();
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
      if (selection !== snapshot.profile_id) {
        accessVersion++;
        recovery = undefined;
      }
      const conn = sync.getConnectionState?.() ?? "connected";
      const canWrite = sync.getScope() !== null && conn === "connected";
      const carried = recoveryUi.carryProfileState(
        view,
        snapshot,
        recovery,
        connection?.endpoint.databaseIdentity,
        conn,
      );
      selection = snapshot.profile_id;
      persistence.scheduleSave(snapshot);
      publish(
        {
          kind: "profile",
          snapshot,
          profiles,
          pending: sync.getPendingIntents(),
          canWrite,
          reconnecting: conn === "reconnecting",
          ...carried.fields,
        },
        carried.outcome,
      );
    };
    unsubscribe = recoveryUi.attachSyncLifecycle(
      sync,
      update,
      () => active === sync,
      expireSession,
      (error) =>
        publish(recoveryUi.syncFailureView(view, profiles, error), "failed"),
    );
  }

  function syncOptions(current: NonNullable<typeof connection>, value: string) {
    return buildSyncOptions({
      connection: current,
      credential: value,
      observation,
      onProfiles: (updated, hasReplacement) => {
        profiles = updated;
        if (!hasReplacement) publish({ kind: "choosing", profiles });
      },
    });
  }

  function select(id: ProfileId) {
    if (!connection || !session) return;
    stopProfile();
    selection = id;
    persistence.rememberLastProfile(id);
    publish({ kind: "choosing", profiles, loading: true });
    const credential = session.value;
    const token = selectSeq;
    persistence.startSyncWithInitial(
      id,
      () =>
        token === selectSeq &&
        connection !== undefined &&
        session !== undefined &&
        selection === id &&
        session?.value === credential,
      (initialSnapshot) => {
        if (!connection) return;
        watch(
          connection.data.syncProfile(
            { profile: id, credential },
            {
              ...syncOptions(connection, credential),
              ...(initialSnapshot ? { initialSnapshot } : {}),
            },
          ),
        );
      },
    );
  }

  async function clearLocal(error?: string) {
    profiles = [];
    selection = undefined;
    session = undefined;
    retireConnection();
    publish({ kind: "signedOut", busy: "Signing out…" });
    try {
      // Nobody signed out when the host refused the credential, so what was written and not sent stays.
      if (error !== undefined && bridge.credential.reject)
        await bridge.credential.reject();
      else await bridge.credential.clear();
    } catch {
      publish(recoveryUi.clearLocalFailureView(), "failed");
      return false;
    }
    if (error === undefined) drafts.signedOut();
    publish(
      { kind: "signedOut", ...(error === undefined ? {} : { error }) },
      error ? "failed" : "completed",
    );
    return true;
  }

  async function clearRejected() {
    await clearLocal("The credential was rejected. Sign in again.");
  }

  function expireSession() {
    begin({ inventory_id: "I02", subtype: "sessionExpiry" });
    return clearRejected();
  }

  async function authorize(
    signal: AbortSignal,
    input?: { method: SignInMethod; value: string },
  ) {
    const hadSaved = session !== undefined;
    try {
      if (!input && !session) {
        const loaded = await recoveryUi.readInitialStoredSession(
          () => bridge.credential.read(),
          signal,
        );
        if (!loaded) {
          observation?.end("superseded");
          observation = undefined;
          publish({ kind: "signedOut" });
          return;
        }
        session = loaded;
      }
      const endpoint = await bridge.endpoint();
      signal.throwIfAborted();
      retireConnection();
      const current = connectDesktop(bridge, endpoint, profiler?.observeSpan);
      connection = current;
      drafts.connected(endpoint.host);
      const reqOpts = observation?.request(signal) ?? { signal };
      let value = input?.value ?? session?.value;
      if (input?.method === "passphrase")
        value = await issueCredential(current, input.value, reqOpts);
      if (value === undefined) return;
      const directory = current.authority.setScope({
        credential: value,
        profile: null,
      });
      const list = await directory.request(profilesCall, reqOpts);
      signal.throwIfAborted();
      if (!session?.stored) {
        await bridge.credential.store(value);
        signal.throwIfAborted();
        session = { value, stored: true };
      }
      const lastProfileId =
        list.length > 1 ? await persistence.loadLastProfileId() : undefined;
      signal.throwIfAborted();
      directory.commit(() => {
        profiles = list;
        const initial = resolveInitialProfileId(list, lastProfileId);
        if (initial) select(initial);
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
          recoveryUi.unavailableView(error, hadSaved || session !== undefined),
          "failed",
        );
      }
    }
  }

  function leaveHost() {
    const hasState = Boolean(
      session || connection || active || profiles.length,
    );
    if (recoveryUi.isExternalSignOutNoop(view, hasState)) return;
    begin();
    profiles = [];
    selection = undefined;
    session = undefined;
    receipt = undefined;
    retireConnection();
    publish({ kind: "signedOut" });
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
      const updated = recoveryUi.resolveUnknownRecoveryUpdate(
        view,
        recovery,
        databaseIdentity,
      );
      if (updated) publish(updated);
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
    handleExternalSignOut() {
      leaveHost();
      void drafts.credentialGone();
    },
    /** The app uses another host now: nothing of the old Session may reach it. */
    switchHost() {
      leaveHost();
      drafts.hostChanged();
      const signal = begin({ inventory_id: "I01", subtype: "restoreSession" });
      publish({ kind: "starting" });
      return authorize(signal);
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
    retryLoad(input: Input) {
      if (!recoveryUi.canRetryLoad(view)) return;
      const signal = begin(recoveryUi.recoveryInteraction.retryLoad, input);
      const saved = recoveryUi.findRestorableProfile(
        Boolean(connection && session),
        selection,
        profiles,
      );
      if (saved) {
        select(saved);
        return;
      }
      publish({ kind: "choosing", profiles, loading: true });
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
      adminScope.clear();
      recovery = retainedRecovery;
      const version = accessVersion;
      const profileView = recoveryUi.signingOutView(before);
      publish({ ...profileView, signingOut: true });
      const stillCurrent = () =>
        !signal.aborted && session === saved && accessVersion === version;
      try {
        const limit = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
        await endDesktopSession(
          bridge,
          endpoint,
          saved.value,
          { ...observation?.request(limit), signal: limit },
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
        unsubscribe?.();
        unsubscribe = undefined;
        publish({ kind: "choosing", profiles: [], loading: true });
        try {
          const { list, id } = await fetchReconnectedProfileList({
            next,
            credential,
            profile,
            signal,
            requestOptions: observation?.request(signal) ?? { signal },
          });
          profiles = list;
          if (!id) {
            stopProfile();
            adminScope.clear();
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
          adminScope.clear();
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
          publish(recoveryUi.unavailableView(error, true), "failed");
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
    submitProfileIntent(profile: ProfileId, ...args: Submission) {
      if (view.kind !== "profile" || view.snapshot.profile_id !== profile)
        return;
      return submitIntent(...args);
    },
    async openHistory(selected?: HistoryTask, options?: RequestOptions) {
      if (view.kind !== "profile" || view.reconnecting || view.signingOut)
        return;
      const task = selected ?? view.recovery?.recovery.task;
      const scope = active?.getScope();
      if (!task || !scope || scope.profile !== view.snapshot.profile_id) return;
      const request: History = { task, kind: "loading" };
      publish({ ...view, history: request });
      let result: HistoryStatus = { kind: "failed" };
      try {
        const entries = await readHistory(scope, task, options);
        result = { kind: "loaded", entries };
      } catch {}
      recoveryUi.commitHistoryResult(
        scope,
        () => view,
        publish,
        request,
        options?.signal?.aborted,
        task,
        result,
      );
    },
    ...drafts.forWindow,
    ...createSessionBridges({
      adminScope,
      getState: () => ({
        view,
        active,
        connection,
        credential: session?.value,
        accessVersion,
      }),
      setProfiles: (updated) => {
        profiles = updated;
      },
      onProfilesUpdated: (updated) => {
        profiles = updated;
        if (view.kind === "profile" || view.kind === "choosing")
          publish({ ...view, profiles });
      },
      selectProfile: select,
      clearActiveProfile: () => {
        stopProfile();
        selection = undefined;
      },
      publishView: publish,
      onProfileDeleted: (profileId) => {
        persistence.clearProfile(profileId);
        drafts.forgetProfile(profileId);
      },
      onCredentialRejected: clearRejected,
      onSessionExpired: expireSession,
    }),
  };
}
