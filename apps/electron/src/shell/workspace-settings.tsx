import type { ProfileSnapshot } from "@todo/client-core";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { Profile } from "../session/session-types.ts";
import { ManagedServerSection } from "../settings/managed-server-section.tsx";
import { ReachabilitySettings } from "../settings/reachability-settings.tsx";
import { RemoteHostsSettings } from "../settings/remote-hosts-settings.tsx";
import { DiagnosticsSection } from "./diagnostics-view.tsx";
import type { ShellProfiler } from "./interaction.ts";
import { NotificationSettings } from "./notification-settings.tsx";
import { SessionStatusSection } from "./session-status.tsx";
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
      <SessionStatusSection
        session={session}
        profiles={profiles}
        canWrite={canWrite}
        reconnecting={reconnecting}
        signingOut={signingOut}
        connectionError={connectionError}
        copyText={bridge.copyText}
      />
      <RemoteHostsSettings bridge={bridge} />
      <ReachabilitySettings
        session={session}
        profiles={profiles}
        profiler={profiler}
        signingOut={signingOut}
      />
      {notifications && (
        <NotificationSettings
          controller={notifications}
          profileName={snapshot.catalog.profile.name}
          compact={compact}
        />
      )}
      <SnapshotSettings
        session={session}
        bridge={bridge}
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
        readAuthRejections={session.readAuthRejections}
        profilerApi={session}
        copyText={bridge.copyText}
        offline={Boolean(connectionError)}
        reconnecting={reconnecting}
        signingOut={signingOut}
        profiler={profiler}
        onOpenWindow={bridge.diagnostics?.openWindow}
      />
      <ManagedServerSection bridge={bridge} profiler={profiler} />
    </>
  );
}
