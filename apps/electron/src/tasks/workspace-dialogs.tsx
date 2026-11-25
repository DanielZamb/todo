import type { ProfileSnapshot } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import {
  Menu,
  MenuContent,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { type RefObject, useMemo, useRef } from "react";
import { type DesktopBridge, wideWindowWidth } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import {
  recoveryInteraction,
  useRecoveryEdgeInteraction,
} from "../session/recovery-interactions.ts";
import type { Profile } from "../session/session-types.ts";
import { Icon } from "../shell/icons.tsx";
import { inputKind, type ShellProfiler } from "../shell/interaction.ts";
import {
  deleteProfileActionLabel,
  type ShellAction,
  ShellActions,
} from "../shell/navigation.tsx";
import {
  ProfileLifecycleDialogs,
  profileNavigationActions,
} from "../shell/profile-lifecycle-dialogs.tsx";
import { AddTask } from "./add-task.tsx";
import { batchInteraction, importInteraction } from "./bulk-interactions.ts";
import type { Task } from "./commands.ts";
import { DraftProtectionDialog } from "./draft-protection-dialog.tsx";
import type { DraftProtectionPrompt } from "./draft-protection-state.ts";
import { HistoryEntry } from "./history-view.tsx";
import { ImportTasksDialog } from "./import-tasks-dialog.tsx";
import { sortedQuickAddCandidates } from "./quick-add-draft-persistence.ts";
import { taskInteraction } from "./task-write.ts";
import type { useHistoryRevert } from "./use-history-revert.ts";
import type { useTaskHistory } from "./use-task-history.ts";
import type { useTaskLifecycle } from "./use-task-lifecycle.ts";
import { WorkspaceLifecycleDialogs } from "./workspace-lifecycle.tsx";

const compactQuery = `(width < ${wideWindowWidth}px)`;
export const compactNow = () => matchMedia(compactQuery).matches;
export const keyboard = (event: Event | undefined, compact: boolean) => ({
  input: inputKind(event),
  compact,
});

export type ProfileModalKind =
  | "profiles-projects"
  | "discovery"
  | "create"
  | undefined;

export function buildWorkspaceProfile({
  snapshot,
  profiles,
  canWrite,
  hasProvisioning,
  profiler,
  signOutError,
  signingOut,
  onSelectProfile,
  onOpenProfilesProjects,
  onOpenDiscovery,
  onOpenCreateProfile,
  onSignOut,
  onRequestDeleteProfile,
}: {
  readonly snapshot: ProfileSnapshot;
  readonly profiles: readonly Profile[];
  readonly canWrite: boolean;
  readonly hasProvisioning: boolean;
  readonly profiler?: ShellProfiler;
  readonly signOutError?: string;
  readonly signingOut: boolean;
  readonly onSelectProfile: (
    id: Profile["id"],
    name: string,
    event: Event | undefined,
  ) => void;
  readonly onOpenProfilesProjects: () => void;
  readonly onOpenDiscovery: () => void;
  readonly onOpenCreateProfile: () => void;
  readonly onSignOut: (event: Event | undefined) => void;
  readonly onRequestDeleteProfile: (target: {
    readonly id: Profile["id"];
    readonly name: string;
  }) => void;
}) {
  const name = snapshot.catalog.profile.name;
  return {
    id: snapshot.profile_id,
    name,
    profiles: profiles.map(({ id, name: profileName }) => ({
      id,
      name:
        profiles.filter((profile) => profile.name === profileName).length > 1
          ? `${profileName} (${id})`
          : profileName,
      select: (event: Event | undefined) =>
        onSelectProfile(id, profileName, event),
    })),
    actions: profileNavigationActions({
      profiler,
      canWrite,
      hasProvisioning,
      onOpenProfilesProjects,
      onOpenDiscovery,
      onOpenCreateProfile,
    }),
    signOut: {
      id: "session-sign-out",
      name: signOutError ? "Retry sign-out" : "Sign out",
      disabled: signingOut,
      select: onSignOut,
    },
    deleteProfile: {
      id: "delete-profile",
      name: deleteProfileActionLabel(name),
      destructive: true,
      disabled: !canWrite,
      select: () => onRequestDeleteProfile({ id: snapshot.profile_id, name }),
    },
  };
}

export function subscribeToLayout(listener: () => void) {
  const media = matchMedia(compactQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

export type TaskOpener = {
  id: Task["id"];
  // The control that opened the Task; none when a Dependency row did, whose row is gone with the editor it was in.
  button?: HTMLElement;
  group: string | null | undefined;
};

function enabled(element: HTMLElement | undefined) {
  return (
    element?.isConnected && !element.matches(':disabled,[aria-disabled="true"]')
  );
}

export function findTaskOpener(
  surface: HTMLElement | null,
  opener: TaskOpener,
) {
  if (enabled(opener.button)) return opener.button;
  if (!surface) return;
  let first: HTMLElement | undefined;
  for (const row of surface.querySelectorAll(".task-row")) {
    if (
      !row.getClientRects().length ||
      row.getAttribute("data-task-id") !== opener.id
    )
      continue;
    const button = row.querySelector<HTMLElement>(".task-open");
    if (!button || !enabled(button)) continue;
    if (row.closest(".task-group")?.getAttribute("aria-label") === opener.group)
      return button;
    first ??= button;
  }
  return first;
}

export function buildWorkspaceBulkActions({
  profiler,
  disabled,
  recordReceipt,
  onOpenBatch,
  onOpenImport,
}: {
  readonly profiler?: ShellProfiler;
  readonly disabled: boolean;
  readonly recordReceipt: (
    interaction: ReturnType<typeof taskInteraction>,
  ) => void;
  readonly onOpenBatch: () => void;
  readonly onOpenImport: () => void;
}): readonly ShellAction[] {
  return [
    {
      id: "edit-tasks",
      name: "Edit Tasks…",
      disabled,
      select: (event) => {
        recordReceipt(taskInteraction(profiler, batchInteraction.open, event));
        onOpenBatch();
      },
    },
    {
      id: "import",
      name: "Import…",
      disabled,
      select: (event) => {
        recordReceipt(taskInteraction(profiler, importInteraction.open, event));
        onOpenImport();
      },
    },
  ];
}

export function WorkspaceConnectionStatus({
  hasTask,
  hasSelected,
  canWrite,
  reconnecting,
  signingOut,
  connectionError,
  signOutError,
  deleted,
  recoveryReason,
  announcement,
  hasHistoryTarget,
  historyAllowed,
  profiler,
  onReconnect,
  onOpenHistory,
}: {
  readonly hasTask: boolean;
  readonly hasSelected: boolean;
  readonly canWrite: boolean;
  readonly reconnecting: boolean;
  readonly signingOut?: boolean;
  readonly connectionError?: string;
  readonly signOutError?: string;
  readonly deleted: boolean;
  readonly recoveryReason?: string;
  readonly announcement: string;
  readonly hasHistoryTarget: boolean;
  readonly historyAllowed: boolean;
  readonly profiler?: ShellProfiler;
  readonly onReconnect: (event: Event) => void;
  readonly onOpenHistory: (event: Event, button: HTMLElement) => void;
}) {
  const offlineRef = useRef<HTMLDivElement>(null);
  const offlineActive = !canWrite && !reconnecting && !signingOut;
  useRecoveryEdgeInteraction(
    profiler,
    offlineActive,
    recoveryInteraction.offlineView,
    offlineRef,
  );
  return (
    <div className={hasTask ? "task-scope-status" : "access-connection"}>
      {reconnecting && <p role="status">Reconnecting…</p>}
      {offlineActive && (
        <div ref={offlineRef} className="shell-offline">
          <p role="status">Offline (read only)</p>
          <Button
            className="shell-control"
            onClick={(event) => onReconnect(event.nativeEvent)}
          >
            Reconnect
          </Button>
        </div>
      )}
      {signingOut && <p role="status">Signing out…</p>}
      {connectionError && <p role="alert">{connectionError}</p>}
      {signOutError && <p role="alert">{signOutError}</p>}
      {deleted && (
        <p role="status">The selected Task is no longer available.</p>
      )}
      {recoveryReason && <p role="status">{recoveryReason}</p>}
      {announcement && (
        <p className="sr-only" role="status">
          {announcement}
        </p>
      )}
      {!hasSelected && hasHistoryTarget && (
        <HistoryEntry disabled={!historyAllowed} open={onOpenHistory} />
      )}
    </div>
  );
}

export function WorkspaceMoreMenu({
  moreButton,
  bulkActions,
  reconnectAction,
}: {
  readonly moreButton: RefObject<HTMLButtonElement | null>;
  readonly bulkActions: readonly ShellAction[];
  readonly reconnectAction: ShellAction;
}) {
  return (
    <Menu>
      <MenuTrigger
        ref={moreButton}
        className="shell-control shell-more-trigger"
        aria-label="More actions"
        title="More actions"
      >
        <Icon name="more" />
      </MenuTrigger>
      <MenuContent
        className="shell-menu shell-more-menu"
        align="end"
        sideOffset={8}
        collisionPadding={12}
      >
        <ShellActions actions={bulkActions} />
        <MenuSeparator />
        <ShellActions actions={[reconnectAction]} />
      </MenuContent>
    </Menu>
  );
}

export function buildWorkspaceHistoryContext(
  snapshot: ProfileSnapshot,
  selected: Task["id"] | undefined,
) {
  return {
    task: selected ?? "",
    title: (id: string) => snapshot.tasks.get(id as Task["id"])?.title ?? id,
  };
}

export function buildWorkspaceConnection(
  state: {
    readonly reconnecting: boolean;
    readonly signingOut?: boolean;
    readonly connectionError?: string;
    readonly signOutError?: string;
    readonly recovery?: { readonly reason: string } | undefined;
  },
  rest: Omit<
    Parameters<typeof WorkspaceConnectionStatus>[0],
    | "reconnecting"
    | "signingOut"
    | "connectionError"
    | "signOutError"
    | "recoveryReason"
  >,
) {
  return (
    <WorkspaceConnectionStatus
      {...rest}
      reconnecting={state.reconnecting}
      signingOut={state.signingOut}
      connectionError={state.connectionError}
      signOutError={state.signOutError}
      recoveryReason={state.recovery?.reason}
    />
  );
}

export function buildEditorHistory(
  history: ReturnType<typeof useTaskHistory>,
  context: { readonly task: string; readonly title: (id: string) => string },
  revert: ReturnType<typeof useHistoryRevert>,
) {
  return {
    allowed: history.allowed,
    entries: history.tab,
    context,
    result: history.tabResult,
    open: history.open,
    retry: history.retry,
    viewOpen: Boolean(history.history),
    watch: history.watch,
    release: history.release,
    revert,
  };
}

export function workspaceCounts(snapshot: ProfileSnapshot) {
  return {
    ...snapshot.catalog.counts,
    all: snapshot.catalog.views.all.reduce(
      (total, group) => total + group.task_ids.length,
      0,
    ),
  };
}

export function WorkspaceQuickAddButton({
  compact,
  open = false,
  disabled,
  addButton,
  onOpen,
}: {
  readonly compact: boolean;
  readonly open?: boolean;
  readonly disabled: boolean;
  readonly addButton: RefObject<HTMLButtonElement | null>;
  readonly onOpen: (event: Event) => void;
}) {
  return (
    <Button
      ref={addButton}
      className="quick-add-trigger"
      data-variant="solid"
      aria-label={compact ? "Quick add" : undefined}
      title={compact ? "Quick add" : undefined}
      aria-expanded={open}
      disabled={disabled}
      onClick={(event) => onOpen(event.nativeEvent)}
    >
      <Icon name="add" />
      {!compact && "Quick add"}
    </Button>
  );
}

export function WorkspaceQuickAdd({
  bridge,
  snapshot,
  session,
  profiler,
  canWrite,
  pendingRoot,
  open,
  addButton,
  onClose,
  onSelectLocalTask,
}: {
  readonly bridge?: Pick<DesktopBridge, "state">;
  readonly snapshot: ProfileSnapshot;
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler;
  readonly canWrite: boolean;
  readonly pendingRoot: boolean;
  readonly open: boolean;
  readonly addButton: RefObject<HTMLButtonElement | null>;
  readonly onClose: () => void;
  readonly onSelectLocalTask: (taskId: Task["id"], event?: Event) => void;
}) {
  const candidates = useMemo(
    () => sortedQuickAddCandidates(snapshot, open),
    [snapshot, open],
  );
  const tags = useMemo(
    () => snapshot.catalog.tags.map((tag) => tag.name),
    [snapshot.catalog.tags],
  );
  const projects = useMemo(
    () => snapshot.catalog.projects.map((project) => project.name),
    [snapshot.catalog.projects],
  );

  return (
    <AddTask
      profile={snapshot.profile_id}
      profileName={snapshot.catalog.profile.name}
      stateBridge={bridge?.state}
      pending={pendingRoot}
      open={open}
      onAdded={onClose}
      onAddedAndEdit={(taskId, event) => {
        onClose();
        onSelectLocalTask(taskId, event);
      }}
      returnFocus={() => addButton.current}
      session={session}
      profiler={profiler}
      canWrite={canWrite}
      dismiss={onClose}
      tags={tags}
      projects={projects}
      dependencyCandidates={candidates}
    />
  );
}

export function WorkspaceDialogs({
  bridge,
  session,
  profiler,
  snapshot,
  profiles,
  canWrite,
  pendingRoot,
  importOpen,
  profileModal,
  deleteProfileTarget,
  lifecycle,
  addButton,
  moreButton,
  onCloseImport,
  onCloseProfileModal,
  onCloseDeleteProfile,
  onDeletedTask,
  onPurgedTask,
  onOpenHistory,
  onOpenTransferredTask,
  onSelectLocalTask,
  onOpenDiscoveredTask,
  onSwitchProfile,
  draftGuard,
}: {
  readonly bridge: DesktopBridge;
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler;
  readonly snapshot: ProfileSnapshot;
  readonly profiles: readonly Profile[];
  readonly canWrite: boolean;
  readonly pendingRoot: boolean;
  readonly importOpen: boolean;
  readonly profileModal: ProfileModalKind;
  readonly deleteProfileTarget:
    | { readonly id: Task["profile_id"]; readonly name: string }
    | undefined;
  readonly lifecycle: ReturnType<typeof useTaskLifecycle>;
  readonly addButton: RefObject<HTMLButtonElement | null>;
  readonly moreButton: RefObject<HTMLButtonElement | null>;
  readonly onCloseImport: () => void;
  readonly onCloseProfileModal: () => void;
  readonly onCloseDeleteProfile: () => void;
  readonly onDeletedTask: (taskId: Task["id"]) => void;
  readonly onPurgedTask: () => void;
  readonly onOpenHistory: (event: Event, button: HTMLElement) => void;
  readonly onOpenTransferredTask?: (
    profile: Task["profile_id"],
    task: Task["id"],
    event: Event | undefined,
  ) => void;
  readonly onSelectLocalTask: (taskId: Task["id"], event?: Event) => void;
  readonly onOpenDiscoveredTask?: (
    profile: Task["profile_id"],
    task: Task["id"],
    event: Event | undefined,
  ) => void;
  readonly onSwitchProfile: (
    profileId: Task["profile_id"],
    event: Event,
  ) => void;
  readonly draftGuard?: {
    readonly prompt: DraftProtectionPrompt | undefined;
    readonly saveAndContinue: (event: Event) => Promise<void> | void;
    readonly discardAndLeave: (event: Event) => void;
    readonly keepEditing: (event: Event | undefined) => void;
  };
}) {
  const bulkReturnFocus = () => moreButton.current ?? addButton.current;

  return (
    <>
      <ImportTasksDialog
        open={importOpen}
        snapshot={snapshot}
        session={session}
        profiler={profiler}
        canWrite={canWrite}
        pending={pendingRoot}
        onClose={onCloseImport}
        returnFocus={bulkReturnFocus}
      />
      <WorkspaceLifecycleDialogs
        lifecycle={lifecycle}
        snapshot={snapshot}
        profiles={profiles}
        session={session}
        profiler={profiler}
        canWrite={canWrite}
        onDeletedTask={onDeletedTask}
        onPurgedTask={onPurgedTask}
        onOpenHistory={onOpenHistory}
        onOpenTransferredTask={onOpenTransferredTask}
      />
      <ProfileLifecycleDialogs
        profileId={snapshot.profile_id}
        profiles={profiles}
        snapshot={snapshot}
        snapshotTasks={snapshot.tasks}
        session={session}
        bridge={bridge}
        profiler={profiler}
        canWrite={canWrite}
        profilesProjectsOpen={profileModal === "profiles-projects"}
        discoveryOpen={profileModal === "discovery"}
        createProfileOpen={profileModal === "create"}
        deleteProfileTarget={deleteProfileTarget}
        onCloseProfilesProjects={onCloseProfileModal}
        onCloseDiscovery={onCloseProfileModal}
        onCloseCreateProfile={onCloseProfileModal}
        onCloseDeleteProfile={onCloseDeleteProfile}
        onSelectLocalTask={onSelectLocalTask}
        onOpenDiscoveredTask={onOpenDiscoveredTask}
        onSwitchProfile={onSwitchProfile}
      />
      {draftGuard && (
        <DraftProtectionDialog
          prompt={draftGuard.prompt}
          canWrite={canWrite}
          onSave={(event) => void draftGuard.saveAndContinue(event)}
          onDiscard={draftGuard.discardAndLeave}
          onCancel={draftGuard.keepEditing}
        />
      )}
    </>
  );
}
