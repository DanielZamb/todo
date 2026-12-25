import type { ProfileSnapshot } from "@todo/client-core";
import { type Dispatch, type SetStateAction, useEffect } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { Profile } from "../session/session-types.ts";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { ProfileNavigation } from "../shell/navigation.tsx";
import type { Task } from "./commands.ts";
import { compactNow } from "./compact-layout.ts";
import type { KeptEditorDrafts } from "./restored-drafts.ts";
import { type EditorDraft, parkedAfterClose } from "./task-editor-state.ts";
import { useCrossProfileDrafts } from "./use-cross-profile-drafts.ts";
import { useDraftProtection } from "./use-draft-protection.ts";
import { buildWorkspaceProfile, keyboard } from "./workspace-dialogs.tsx";

export function buildWorkspaceProfileWithDrafts({
  snapshot,
  profiles,
  canWrite,
  hasProvisioning,
  profiler,
  signOutError,
  signingOut,
  draftProfileIds,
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
  readonly draftProfileIds: ReadonlySet<string>;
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
}): ProfileNavigation {
  const base = buildWorkspaceProfile({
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
  });
  const otherProfileDraftCount = profiles.filter(
    (profile) =>
      profile.id !== snapshot.profile_id && draftProfileIds.has(profile.id),
  ).length;

  return {
    ...base,
    otherProfileDraftCount,
    profiles: base.profiles.map((entry) => ({
      ...entry,
      hasDraft: draftProfileIds.has(entry.id),
    })),
  };
}

/** Coordinates local draft-leave protection and cross-Profile draft summaries for `TaskWorkspace`. */
export function useWorkspaceProfileDrafts({
  bridge,
  session,
  snapshot,
  profiles,
  canWrite,
  profiler,
  quickOpen,
  parked,
  setParked,
  selected,
  kept,
  saved,
  signOutError,
  signingOut,
  onOpenModal,
  onRequestDeleteProfile,
}: {
  readonly bridge: Pick<DesktopBridge, "state" | "provisioning">;
  readonly session: Pick<
    DesktopSession,
    "choose" | "signOut" | "submitTaskIntent"
  >;
  readonly snapshot: ProfileSnapshot;
  readonly profiles: readonly Profile[];
  readonly canWrite: boolean;
  readonly profiler?: ShellProfiler;
  readonly quickOpen: boolean;
  readonly parked: ReadonlyMap<Task["id"], EditorDraft>;
  readonly setParked: Dispatch<
    SetStateAction<ReadonlyMap<Task["id"], EditorDraft>>
  >;
  readonly selected: Task["id"] | undefined;
  readonly kept: KeptEditorDrafts;
  /** Kept drafts that turned out to be written. */
  readonly saved: readonly Task["id"][];
  readonly signOutError?: string;
  readonly signingOut: boolean;
  readonly onOpenModal: (
    kind: "profiles-projects" | "discovery" | "create",
  ) => void;
  readonly onRequestDeleteProfile: (target: {
    readonly id: Profile["id"];
    readonly name: string;
  }) => void;
}) {
  const crossProfileDrafts = useCrossProfileDrafts({
    bridge,
    profileId: snapshot.profile_id,
    profiles,
    quickOpen,
    parked,
    selected,
    kept,
    onSettled: (taskId) =>
      setParked((previous) => parkedAfterClose(previous, taskId, undefined)),
  });
  const { clearEditorDraft } = crossProfileDrafts;
  useEffect(() => {
    for (const taskId of saved) clearEditorDraft(taskId);
  }, [saved, clearEditorDraft]);
  const draftGuard = useDraftProtection({
    session,
    profileId: snapshot.profile_id,
    canWrite,
    profiler,
    onClearParked: clearEditorDraft,
  });
  const selectProfile = (id: Task["profile_id"], name: string, ev?: Event) =>
    draftGuard.guardNavigation(
      { kind: "profile", targetId: id, label: name },
      ev,
      () => session.choose(id, keyboard(ev, compactNow())),
    );
  const profileNavigation = buildWorkspaceProfileWithDrafts({
    snapshot,
    profiles,
    canWrite,
    hasProvisioning: Boolean(bridge.provisioning),
    profiler,
    signOutError,
    signingOut,
    draftProfileIds: crossProfileDrafts.draftProfileIds,
    onSelectProfile: selectProfile,
    onOpenProfilesProjects: () => onOpenModal("profiles-projects"),
    onOpenDiscovery: () => onOpenModal("discovery"),
    onOpenCreateProfile: () => onOpenModal("create"),
    onSignOut: (event) => {
      void session.signOut(keyboard(event, compactNow()));
    },
    onRequestDeleteProfile,
  });
  return {
    crossProfileDrafts,
    draftGuard,
    selectProfile,
    profileNavigation,
    onDirtyDraftChange: crossProfileDrafts.bindDirtyDraft(
      draftGuard.setDirtyDraft,
    ),
  };
}
