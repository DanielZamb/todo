import type { ProfileSnapshot } from "@todo/client-core";
import { useRef } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { Task } from "../tasks/commands.ts";
import { DiscoveryDialog } from "./discovery-dialog.tsx";
import { inputKind, type ShellProfiler } from "./interaction.ts";
import type { ShellAction } from "./navigation.tsx";
import { ProfileCreateDialog } from "./profile-create-dialog.tsx";
import { ProfileDeleteDialog } from "./profile-delete-dialog.tsx";
import { discoveryInteraction } from "./profile-lifecycle-interactions.ts";
import { ProfilesProjectsDialog } from "./profiles-projects.tsx";
import { useLocalDiscoveryShow } from "./use-discovery-show.ts";

type ProfileList = Extract<
  ReturnType<DesktopSession["getView"]>,
  { kind: "profile" }
>["profiles"];

export function profileNavigationActions({
  profiler,
  canWrite,
  hasProvisioning,
  onOpenProfilesProjects,
  onOpenDiscovery,
  onOpenCreateProfile,
}: {
  readonly profiler?: ShellProfiler;
  readonly canWrite: boolean;
  readonly hasProvisioning: boolean;
  readonly onOpenProfilesProjects?: () => void;
  readonly onOpenDiscovery: () => void;
  readonly onOpenCreateProfile: () => void;
}): readonly ShellAction[] {
  return [
    ...(onOpenProfilesProjects
      ? [
          {
            id: "profiles-and-projects",
            name: "Profiles and Projects",
            disabled: false,
            select: onOpenProfilesProjects,
          },
        ]
      : []),
    {
      id: "find-across-profiles",
      name: "Find Task across Profiles…",
      disabled: !canWrite,
      select: (event) => {
        const interaction = profiler?.startInteraction(
          discoveryInteraction.openDiscovery,
          { input_kind: inputKind(event) },
        );
        if (interaction) {
          interaction.resultCommitted({
            render_stage: "layout_complete",
            correct: true,
            outcome: "completed",
          });
          interaction.end("completed");
        }
        onOpenDiscovery();
      },
    },
    ...(hasProvisioning
      ? [
          {
            id: "create-profile",
            name: "New Profile…",
            disabled: !canWrite,
            select: onOpenCreateProfile,
          },
        ]
      : []),
  ];
}

export function ProfileLifecycleDialogs({
  profileId,
  profiles,
  snapshot,
  snapshotTasks,
  session,
  bridge,
  profiler,
  canWrite,
  profilesProjectsOpen = false,
  discoveryOpen,
  createProfileOpen,
  deleteProfileTarget,
  onCloseProfilesProjects,
  onCloseDiscovery,
  onCloseCreateProfile,
  onCloseDeleteProfile,
  onSelectLocalTask,
  onOpenDiscoveredTask,
  onSwitchProfile,
}: {
  readonly profileId: Task["profile_id"];
  readonly profiles: ProfileList;
  readonly snapshot?: ProfileSnapshot;
  readonly snapshotTasks: ReadonlyMap<Task["id"], unknown>;
  readonly session: DesktopSession;
  readonly bridge: DesktopBridge;
  readonly profiler?: ShellProfiler;
  readonly canWrite: boolean;
  readonly profilesProjectsOpen?: boolean;
  readonly discoveryOpen: boolean;
  readonly createProfileOpen: boolean;
  readonly deleteProfileTarget:
    | { readonly id: Task["profile_id"]; readonly name: string }
    | undefined;
  readonly onCloseProfilesProjects?: () => void;
  readonly onCloseDiscovery: () => void;
  readonly onCloseCreateProfile: () => void;
  readonly onCloseDeleteProfile: () => void;
  readonly onSelectLocalTask: (taskId: Task["id"]) => void;
  readonly onOpenDiscoveredTask?: (
    profile: Task["profile_id"],
    task: Task["id"],
    event: Event | undefined,
  ) => void;
  readonly onSwitchProfile: (
    profileId: Task["profile_id"],
    event: Event,
  ) => void;
}) {
  const discoverySurfaceRef = useRef<HTMLSpanElement>(null);
  const localDiscoveryShow = useLocalDiscoveryShow(
    profiler,
    discoverySurfaceRef,
  );
  return (
    <>
      <span ref={discoverySurfaceRef} hidden aria-hidden="true" />
      <ProfilesProjectsDialog
        open={profilesProjectsOpen}
        snapshot={snapshot}
        profiles={profiles}
        session={session}
        profiler={profiler}
        canWrite={canWrite}
        onClose={onCloseProfilesProjects ?? (() => {})}
      />
      <DiscoveryDialog
        open={discoveryOpen}
        session={session}
        bridge={bridge}
        profiler={profiler}
        canWrite={canWrite}
        onClose={onCloseDiscovery}
        onOpenTask={(targetProfile, taskId, event) => {
          if (targetProfile === profileId && snapshotTasks.has(taskId)) {
            localDiscoveryShow.begin(targetProfile, taskId, event);
            onSelectLocalTask(taskId);
            return;
          }
          onOpenDiscoveredTask?.(targetProfile, taskId, event);
        }}
      />
      <ProfileCreateDialog
        open={createProfileOpen}
        profiles={profiles}
        bridge={bridge}
        session={session}
        canWrite={canWrite}
        onClose={onCloseCreateProfile}
        onSwitchProfile={onSwitchProfile}
      />
      <ProfileDeleteDialog
        target={deleteProfileTarget}
        session={session}
        profiler={profiler}
        canWrite={canWrite}
        onClose={onCloseDeleteProfile}
      />
    </>
  );
}
