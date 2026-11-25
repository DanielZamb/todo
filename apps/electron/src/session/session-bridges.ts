import type {
  ProfileSnapshot,
  ProfileSync,
  RequestOptions,
} from "@todo/client-core";
import type { QuickAddInput } from "@todo/contract";
import type { ShellInteraction } from "../shell/interaction.ts";
import {
  type DesktopConnection,
  readHistory,
  readQuickAdd,
} from "./connection.ts";
import { createCompatibilityBridge } from "./session-compatibility.ts";
import {
  type AdminScopeStore,
  createDiagnosticsReader,
  selectReplacementProfile,
} from "./session-diagnostics.ts";
import { createTaskGraphReader } from "./session-graph.ts";
import { createProfilerBridge } from "./session-profiler.ts";
import { createProfileBridge } from "./session-profiles.ts";
import { createReminderBridge } from "./session-reminders.ts";
import { createProfileRequestRunner } from "./session-requests.ts";
import { createSnapshotBridge } from "./session-snapshots.ts";
import { createTokenBridge } from "./session-tokens.ts";
import {
  type AttachmentTargetId,
  canSettleHistory,
  type History,
  type HistoryStatus,
  type HistoryTask,
  loadFencedAttachmentImage,
  type Profile,
  type ProfileId,
  type View,
} from "./session-types.ts";
import { createWhoamiBridge } from "./session-whoami.ts";

export function buildSyncOptions({
  connection,
  credential,
  observation,
  onProfiles,
}: {
  readonly connection: DesktopConnection;
  readonly credential: string;
  readonly observation: ShellInteraction | undefined;
  readonly onProfiles: (
    profiles: readonly Profile[],
    hasReplacement: boolean,
  ) => void;
}) {
  return {
    ...observation?.request(),
    ...(connection.endpoint.databaseIdentity === undefined
      ? {}
      : { databaseIdentity: connection.endpoint.databaseIdentity }),
    selectProfile: ({
      previousProfile,
      signal,
    }: {
      previousProfile: ProfileId;
      signal: AbortSignal;
    }) =>
      selectReplacementProfile<ProfileId, readonly Profile[]>({
        connection,
        credential,
        previousProfile,
        signal,
        onCommitted: onProfiles,
      }),
  };
}

export function createSessionBridges(deps: {
  readonly adminScope: AdminScopeStore;
  readonly getState: () => {
    readonly view: View;
    readonly active: ProfileSync | undefined;
    readonly connection: DesktopConnection | undefined;
    readonly credential: string | undefined;
    readonly accessVersion: number;
  };
  readonly setProfiles: (profiles: readonly Profile[]) => void;
  readonly onProfilesUpdated: (profiles: readonly Profile[]) => void;
  readonly selectProfile: (profile: ProfileId) => void;
  readonly clearActiveProfile: () => void;
  readonly publishView: (next: View) => void;
  readonly onProfileDeleted?: (profileId: ProfileId) => void;
  readonly onCredentialRejected: () => Promise<void> | void;
  readonly onSessionExpired: () => Promise<void>;
}) {
  const readDiagnostics = createDiagnosticsReader({
    adminScope: deps.adminScope,
    readAccess: () => {
      const { view, connection, credential, accessVersion } = deps.getState();
      return {
        accessVersion,
        connection,
        credential,
        signingOut: Boolean(view.signingOut),
        reconnecting: view.kind === "profile" && view.reconnecting,
      };
    },
    onRejectedCredential: deps.onSessionExpired,
  });

  const profileContext = () => {
    const { view, active, connection, accessVersion } = deps.getState();
    return {
      view,
      scope: active?.getScope() ?? undefined,
      connection,
      accessVersion,
    };
  };

  const runProfileRequest = createProfileRequestRunner(
    profileContext,
    deps.onCredentialRejected,
  );

  const readTaskGraph = createTaskGraphReader(
    profileContext,
    deps.onCredentialRejected,
  );

  return {
    readDiagnostics,
    runProfileRequest,
    readTaskGraph,
    queryTasks(
      snapshot: ProfileSnapshot,
      ...args: Parameters<ProfileSync["queryTasks"]>
    ) {
      const { active } = deps.getState();
      if (active?.getSnapshot() === snapshot) return active.queryTasks(...args);
    },
    parseQuickAdd(
      profile: ProfileId,
      payload: QuickAddInput,
      options?: RequestOptions,
    ) {
      const { view, active } = deps.getState();
      if (
        view.kind !== "profile" ||
        view.snapshot.profile_id !== profile ||
        view.reconnecting
      )
        return;
      const scope = active?.getScope();
      if (!scope || scope.profile !== view.snapshot.profile_id) return;
      return readQuickAdd(scope, payload, options);
    },
    async openHistory(selected?: HistoryTask, options?: RequestOptions) {
      const current = deps.getState();
      if (
        current.view.kind !== "profile" ||
        current.view.reconnecting ||
        current.view.signingOut
      )
        return;
      const task = selected ?? current.view.recovery?.recovery.task;
      const scope = current.active?.getScope();
      if (!task || !scope || scope.profile !== current.view.snapshot.profile_id)
        return;
      const request: History = { task, kind: "loading" };
      deps.publishView({ ...current.view, history: request });
      const settle = (result: HistoryStatus) => {
        scope.commit(() => {
          const latest = deps.getState().view;
          if (canSettleHistory(latest, request, options?.signal?.aborted))
            deps.publishView({ ...latest, history: { task, ...result } });
        });
      };
      try {
        const entries = await readHistory(scope, task, options);
        settle({ kind: "loaded", entries });
      } catch {
        settle({ kind: "failed" });
      }
    },
    clearHistory(task: HistoryTask) {
      const { view } = deps.getState();
      if (view.kind !== "profile" || view.history?.task !== task) return;
      const next = { ...view };
      delete next.history;
      deps.publishView(next);
    },
    async readAttachmentImage(
      profile: ProfileId,
      task: HistoryTask,
      attachment: AttachmentTargetId,
      options?: RequestOptions,
    ) {
      return loadFencedAttachmentImage(
        () => {
          const { view, active } = deps.getState();
          return { view, scope: active?.getScope() ?? undefined };
        },
        profile,
        task,
        attachment,
        options,
      );
    },
    ...createSnapshotBridge({
      getState: deps.getState,
      adminScope: deps.adminScope,
      onCredentialRejected: deps.onCredentialRejected,
      onProfilesUpdated: deps.onProfilesUpdated,
    }),
    ...createCompatibilityBridge({
      getState: deps.getState,
      adminScope: deps.adminScope,
    }),
    ...createTokenBridge({
      getState: deps.getState,
      adminScope: deps.adminScope,
      onCredentialRejected: deps.onCredentialRejected,
    }),
    ...createWhoamiBridge({
      getState: deps.getState,
      adminScope: deps.adminScope,
      onCredentialRejected: deps.onCredentialRejected,
    }),
    ...createProfilerBridge({
      getState: deps.getState,
      adminScope: deps.adminScope,
      onCredentialRejected: deps.onCredentialRejected,
    }),
    ...createProfileBridge({
      getState: deps.getState,
      adminScope: deps.adminScope,
      onCredentialRejected: deps.onCredentialRejected,
      setProfiles: deps.setProfiles,
      selectProfile: deps.selectProfile,
      clearActiveProfile: deps.clearActiveProfile,
      publishView: deps.publishView,
      onProfileDeleted: deps.onProfileDeleted,
    }),
    ...createReminderBridge({
      getState: deps.getState,
    }),
  };
}
