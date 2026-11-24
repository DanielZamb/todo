import type { ProfileSnapshot } from "@todo/client-core";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { Profile } from "../session/session-types.ts";
import { DiagnosticsSection } from "./diagnostics-view.tsx";
import type { ShellProfiler } from "./interaction.ts";
import { NotificationSettings } from "./notification-settings.tsx";
import { SnapshotSettings } from "./snapshot-settings.tsx";
import { TokenSettings } from "./token-settings.tsx";
import type { NotificationSettingsController } from "./use-notifications.ts";

export function WorkspaceSettings({
  session,
  bridge,
  profiler,
  profiles,
  snapshot,
  canWrite,
  compact,
  reconnecting,
  signingOut,
  connectionError,
  notifications,
}: {
  readonly session: DesktopSession;
  readonly bridge: DesktopBridge;
  readonly profiler?: ShellProfiler;
  readonly profiles: readonly Profile[];
  readonly snapshot: ProfileSnapshot;
  readonly canWrite: boolean;
  readonly compact: boolean;
  readonly reconnecting: boolean;
  readonly signingOut: boolean;
  readonly connectionError?: string;
  readonly notifications?: NotificationSettingsController;
}) {
  return (
    <>
      {notifications && (
        <NotificationSettings
          controller={notifications}
          profileName={snapshot.catalog.profile.name}
          compact={compact}
        />
      )}
      <SnapshotSettings
        session={session}
        profiler={profiler}
        canWrite={canWrite}
        compact={compact}
        generation={snapshot.through.generation}
      />
      <TokenSettings
        session={session}
        bridge={bridge}
        profiles={profiles}
        profileId={snapshot.profile_id}
        canWrite={canWrite}
        signingOut={signingOut}
      />
      <DiagnosticsSection
        readDiagnostics={session.readDiagnostics}
        offline={Boolean(connectionError)}
        reconnecting={reconnecting}
        signingOut={signingOut}
        profiler={profiler}
      />
    </>
  );
}
