import type { ProfileSnapshot } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import type {
  Profile,
  ProfileDirectoryEntry,
  ProfileOpResult,
} from "../session/session-profiles.ts";
import { Icon } from "./icons.tsx";
import { commitLayout, inputKind, type ShellProfiler } from "./interaction.ts";
import { discoveryInteraction } from "./profile-lifecycle-interactions.ts";
import { LoadMetricsColumns } from "./profiles-projects-cards.tsx";
import {
  buildFallbackProfileLoad,
  buildProfileLoad,
  computeLoadScale,
  type ProfileCallout,
  type ProfileLoad,
  profileCallouts,
  snapshotToTaskLoads,
} from "./profiles-projects-state.ts";
import "./profiles-projects.css";

function snapshotToLoad(
  id: string,
  name: string,
  isActive: boolean,
  snap: ProfileSnapshot,
  entryProjects: readonly { readonly id: string; readonly name: string }[],
): ProfileLoad {
  return buildProfileLoad({
    id,
    name,
    isActive,
    tasks: snapshotToTaskLoads(snap),
    projects:
      entryProjects.length > 0
        ? entryProjects
        : snap.catalog.projects.map((p) => ({ id: p.id, name: p.name })),
    todayDay: snap.view_clock.day,
  });
}

function formatDirectoryFailure(
  result: Exclude<
    ProfileOpResult<unknown>,
    { readonly kind: "ok" | "aborted" }
  >,
): string {
  switch (result.kind) {
    case "offline":
      return result.message;
    case "forbidden":
      return "This credential cannot list Profiles.";
    case "stale_scope":
      return "The active session changed before Profiles finished loading.";
    case "delete_refused":
    case "not_found":
    case "refused":
    case "failed":
      return result.message;
  }
}

export function ProfilesProjectsBody({
  status,
  profiles,
  callouts,
  error,
  canRetry,
  canWrite,
  busy,
  onRetry,
  onClose,
}: {
  readonly status: "loading" | "ready" | "error";
  readonly profiles: readonly ProfileLoad[];
  readonly callouts: readonly ProfileCallout[];
  readonly error?: string | undefined;
  readonly canRetry: boolean;
  readonly canWrite: boolean;
  readonly busy: boolean;
  readonly onRetry: (event: Event | undefined) => void;
  readonly onClose: (event: Event | undefined) => void;
}) {
  const scale = computeLoadScale(profiles);

  return (
    <>
      <div className="profiles-projects-head">
        <div>
          <DialogTitle>Profiles and Projects</DialogTitle>
          <DialogDescription>
            Compare open workload, energy, priority mix, dependencies, and
            overdue pressure without switching Profiles.
          </DialogDescription>
        </div>
        <Button
          type="button"
          className="shell-control"
          aria-label="Close Profiles and Projects"
          onClick={(event) => onClose(event.nativeEvent)}
        >
          <Icon name="close" />
        </Button>
      </div>

      {!canWrite && (
        <div className="profile-dialog-banner" role="status">
          <p>
            Offline (read only): reconnect to inspect Tasks in other Profiles.
          </p>
        </div>
      )}

      {error && (
        <div
          className="profile-dialog-alert"
          role="alert"
          data-testid="profiles-projects-error"
        >
          <p>{error}</p>
          {canRetry && (
            <Button
              type="button"
              data-testid="profiles-projects-retry"
              disabled={!canWrite || busy}
              onClick={(event) => onRetry(event.nativeEvent)}
            >
              Retry
            </Button>
          )}
        </div>
      )}

      {status === "loading" && profiles.length === 0 && (
        <p className="profile-dialog-meta" role="status">
          Loading Profiles and Projects…
        </p>
      )}

      {status === "ready" && profiles.length === 0 && !error && (
        <p
          className="profile-dialog-meta"
          data-testid="profiles-projects-empty"
        >
          No Profiles
        </p>
      )}

      {callouts.length > 0 && (
        <div
          className="profiles-projects-callouts"
          data-testid="profiles-projects-callouts"
        >
          {callouts.map((callout) => (
            <div
              key={callout.id}
              className="profiles-callout-card"
              data-callout-id={callout.id}
              data-tone={callout.tone}
            >
              <span className="profiles-callout-label">{callout.label}</span>
              <span className="profiles-callout-value">{callout.value}</span>
              <span className="profiles-callout-detail">{callout.detail}</span>
            </div>
          ))}
        </div>
      )}

      {profiles.length > 0 && (
        <ul className="profiles-load-list" data-testid="profiles-load-list">
          {profiles.map((profile) => (
            <li
              key={profile.id}
              className="profiles-load-card"
              data-testid={`profile-load-${profile.id}`}
            >
              <div className="profiles-load-card-head">
                <div className="profiles-load-title">
                  <strong>{profile.name}</strong>
                  {profile.id !== profile.name && (
                    <span className="profiles-load-id">{profile.id}</span>
                  )}
                  {profile.isActive && (
                    <span className="profiles-load-badge">Active</span>
                  )}
                </div>
                {profile.loadState === "fallback" && canWrite && (
                  <Button
                    type="button"
                    data-testid={`profile-retry-${profile.id}`}
                    disabled={busy}
                    onClick={(event) => onRetry(event.nativeEvent)}
                  >
                    Retry
                  </Button>
                )}
              </div>

              {profile.loadState === "loaded" ? (
                <>
                  <LoadMetricsColumns totals={profile.summary} scale={scale} />
                  {profile.projects.length === 0 ? (
                    <p className="profile-dialog-meta">No Projects</p>
                  ) : (
                    <ul className="profiles-project-rows">
                      {profile.projects.map((project) => (
                        <li
                          key={project.key}
                          className="profiles-project-row"
                          data-testid={`project-load-${project.key}`}
                        >
                          <div className="profiles-load-title">
                            <span>{project.name}</span>
                            {project.id !== null &&
                              project.id !== project.name && (
                                <span className="profiles-load-id">
                                  {project.id}
                                </span>
                              )}
                          </div>
                          <div>
                            <LoadMetricsColumns
                              totals={project}
                              scale={scale}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <>
                  <p className="profile-dialog-meta">
                    {profile.fallbackMessage ??
                      "Tasks unavailable; showing Project names."}
                  </p>
                  {profile.fallbackProjects.length === 0 ? (
                    <p className="profile-dialog-meta">No Projects</p>
                  ) : (
                    <div className="profiles-chips">
                      {profile.fallbackProjects.map((project) => (
                        <span key={project.id} className="profiles-chip">
                          {project.name}
                          {project.id !== project.name && ` (${project.id})`}
                        </span>
                      ))}
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <footer className="profile-dialog-footer">
        <Button
          type="button"
          data-testid="profiles-projects-close"
          onClick={(event) => onClose(event.nativeEvent)}
        >
          Close
        </Button>
      </footer>
    </>
  );
}

export type ProfilesProjectsInitialState = {
  readonly status?: "loading" | "ready" | "error";
  readonly profiles?: readonly ProfileLoad[];
  readonly error?: string;
  readonly canRetry?: boolean;
};

export function ProfilesProjectsDialog({
  open,
  snapshot,
  profiles: knownProfiles,
  session,
  profiler,
  canWrite,
  onClose,
  initial,
}: {
  readonly open: boolean;
  readonly snapshot?: ProfileSnapshot | undefined;
  readonly profiles: readonly Profile[];
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler | undefined;
  readonly canWrite: boolean;
  readonly onClose: () => void;
  readonly initial?: ProfilesProjectsInitialState | undefined;
}) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    () => initial?.status ?? (open && canWrite ? "loading" : "ready"),
  );
  const [loadedProfiles, setLoadedProfiles] = useState<readonly ProfileLoad[]>(
    () => initial?.profiles ?? [],
  );
  const [error, setError] = useState<string | undefined>(() => initial?.error);
  const [canRetry, setCanRetry] = useState(() => initial?.canRetry ?? false);
  const [busy, setBusy] = useState(false);

  const mountedRef = useRef(true);
  const controllerRef = useRef<AbortController | null>(null);
  const seededRef = useRef(initial !== undefined);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  const buildLocalActiveFallback = useCallback((): readonly ProfileLoad[] => {
    if (!snapshot) return [];
    const activeSummary = knownProfiles.find(
      (profile) => profile.id === snapshot.profile_id,
    );
    return [
      buildProfileLoad({
        id: snapshot.profile_id,
        name: activeSummary?.name ?? snapshot.catalog.profile.name,
        isActive: true,
        tasks: snapshotToTaskLoads(snapshot),
        projects: snapshot.catalog.projects.map(({ id, name }) => ({
          id,
          name,
        })),
        todayDay: snapshot.view_clock.day,
      }),
    ];
  }, [snapshot, knownProfiles]);

  const loadDirectoryAndProfiles = useCallback(
    async (mode: "open" | "retry", event: Event | undefined) => {
      if (!canWrite) {
        setStatus("ready");
        setLoadedProfiles(buildLocalActiveFallback());
        setError(undefined);
        setCanRetry(false);
        return;
      }
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;

      const interaction = profiler?.startInteraction(
        mode === "retry"
          ? discoveryInteraction.retryLookup
          : discoveryInteraction.openDiscovery,
        { input_kind: inputKind(event) },
      );

      setBusy(true);
      setStatus("loading");
      setError(undefined);
      setCanRetry(false);

      const dirRes = await session.listProfilesDirectory({
        ...interaction?.request(controller.signal),
        signal: controller.signal,
      });
      if (controller.signal.aborted || !mountedRef.current) {
        interaction?.end("superseded");
        return;
      }
      if (dirRes.kind !== "ok") {
        if (dirRes.kind === "aborted") {
          interaction?.end("superseded");
          return;
        }
        setBusy(false);
        setStatus("error");
        setLoadedProfiles(buildLocalActiveFallback());
        setError(formatDirectoryFailure(dirRes));
        setCanRetry(true);
        commitLayout(interaction, "failed");
        return;
      }

      const entries: readonly ProfileDirectoryEntry[] = dirRes.value;
      if (entries.length === 0) {
        setBusy(false);
        setStatus("ready");
        setLoadedProfiles([]);
        commitLayout(interaction, "completed");
        return;
      }

      const results = await Promise.all(
        entries.map(async (entry): Promise<ProfileLoad> => {
          const projects = entry.projects ?? [];
          if (snapshot && entry.id === snapshot.profile_id) {
            return snapshotToLoad(
              entry.id,
              entry.name,
              true,
              snapshot,
              projects,
            );
          }
          const bootRes = await session.readProfileBootstrap(entry.id, {
            signal: controller.signal,
          });
          if (bootRes.kind === "ok") {
            return snapshotToLoad(
              entry.id,
              entry.name,
              false,
              bootRes.value,
              projects,
            );
          }
          return buildFallbackProfileLoad({
            entry,
            isActive: false,
            message:
              bootRes.kind === "aborted"
                ? "Loading interrupted; showing Project names."
                : `${formatDirectoryFailure(bootRes)} Showing Project names.`,
          });
        }),
      );

      if (controller.signal.aborted || !mountedRef.current) {
        interaction?.end("superseded");
        return;
      }
      setBusy(false);
      setStatus("ready");
      setLoadedProfiles(results);
      commitLayout(interaction, "completed");
    },
    [canWrite, profiler, session, snapshot, buildLocalActiveFallback],
  );

  useEffect(() => {
    if (!open) {
      controllerRef.current?.abort();
      setBusy(false);
      return;
    }
    if (seededRef.current) {
      seededRef.current = false;
      return;
    }
    void loadDirectoryAndProfiles("open", undefined);
  }, [open, loadDirectoryAndProfiles]);

  function handleDismiss(event: Event | undefined) {
    controllerRef.current?.abort();
    commitLayout(
      profiler?.startInteraction(discoveryInteraction.closeDiscovery, {
        input_kind: inputKind(event),
      }),
      "completed",
    );
    onClose();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (!next) handleDismiss(details.event);
      }}
    >
      <DialogBackdrop className="profile-dialog-backdrop" />
      <DialogContent
        className="profiles-projects-dialog"
        data-testid="profiles-projects-dialog"
      >
        <ProfilesProjectsBody
          status={status}
          profiles={loadedProfiles}
          callouts={profileCallouts(loadedProfiles)}
          error={error}
          canRetry={canRetry}
          canWrite={canWrite}
          busy={busy}
          onRetry={(event) => void loadDirectoryAndProfiles("retry", event)}
          onClose={handleDismiss}
        />
      </DialogContent>
    </Dialog>
  );
}
