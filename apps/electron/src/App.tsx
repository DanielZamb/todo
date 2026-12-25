import { createClientProfiler } from "@todo/client-core";
import { DiagnosticRunId } from "@todo/profiler";
import { Button } from "@ui-sdk/react/button";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  type DesktopAppearance,
  type DesktopBridge,
  wideWindowWidth,
} from "../desktop/bridge.ts";
import { AccessPane, SignIn } from "./session/access.tsx";
import { followRoutes } from "./session/follow-routes.ts";
import { ChooseHostPage, HostAccess } from "./session/host-access.tsx";
import {
  recoveryInteraction,
  useRecoveryEdgeInteraction,
} from "./session/recovery-interactions.ts";
import { createDesktopSession } from "./session/session.ts";
import type { ProfileId } from "./session/session-profiles.ts";
import { useHostSelection } from "./session/use-host-selection.ts";
import { hostSummary, useRemoteHosts } from "./settings/remote-hosts.ts";
import { syncSystemAppearance } from "./shell/appearance-init.ts";
import {
  DiagnosticsWindowApp,
  isDiagnosticsWindowLocation,
} from "./shell/diagnostics-window-app.tsx";
import { DueReminderBanner } from "./shell/due-reminder-banner.tsx";
import {
  commitLayout,
  inputKind,
  type ShellProfiler,
} from "./shell/interaction.ts";
import {
  isSettingsWindowLocation,
  SettingsWindowApp,
} from "./shell/settings-window-app.tsx";
import { useCrossProfileDiscoveryShow } from "./shell/use-discovery-show.ts";
import { useDesktopNotifications } from "./shell/use-notifications.ts";
import "./shell/other-profile-draft-banner.css";
import type { Task } from "./tasks/commands.ts";
import {
  isTrayComposerLocation,
  TrayComposerApp,
} from "./tasks/tray-composer-app.tsx";
import { useChooserDraftProfileIds } from "./tasks/use-cross-profile-drafts.ts";
import { TaskWorkspace } from "./tasks/workspace.tsx";

export type DesktopSession = ReturnType<typeof createDesktopSession>;

export function DesktopApp({
  bridge,
  session,
  profiler,
}: {
  bridge: DesktopBridge;
  session: DesktopSession;
  profiler?: ShellProfiler;
}) {
  const state = useSyncExternalStore(session.subscribe, session.getView);
  const [pendingSelection, setPendingSelection] = useState<{
    readonly profileId: ProfileId;
    readonly taskId: Task["id"];
  }>();
  const [closeSettingsSignal, setCloseSettingsSignal] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  const chooserDrafts = useChooserDraftProfileIds(
    bridge,
    state.kind === "choosing",
  );
  const discoveryShow = useCrossProfileDiscoveryShow(profiler, state, root);
  const remotes = useRemoteHosts(bridge, state.kind !== "profile");
  const host = hostSummary(remotes);
  useHostSelection(bridge, session);
  useEffect(() => {
    void session.restore();
    return session.close;
  }, [session]);

  useEffect(() => {
    const diagnostics = bridge.diagnostics;
    const settings = bridge.settings;
    const tray = bridge.tray;
    const syncAppearance = () => {
      const value = document.documentElement.dataset.appearance;
      if (value === "light" || value === "dark") {
        void diagnostics?.setAppearance(value);
        void settings?.setAppearance(value);
        void tray?.setAppearance?.(value);
      }
    };
    const applyAppearance = (next: DesktopAppearance) => {
      if (document.documentElement.dataset.appearance !== next) {
        document.documentElement.dataset.appearance = next;
      }
    };
    syncAppearance();
    const observer = new MutationObserver(syncAppearance);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-appearance"],
    });
    const cleanups: Array<() => void> = [];
    if (diagnostics) {
      cleanups.push(diagnostics.onAppearanceChanged(applyAppearance));
      cleanups.push(
        diagnostics.onAuthCleared(() => session.handleExternalSignOut()),
      );
    }
    if (settings) {
      cleanups.push(settings.onAppearanceChanged(applyAppearance));
      cleanups.push(
        settings.onAuthCleared(() => session.handleExternalSignOut()),
      );
    }
    if (tray) {
      cleanups.push(tray.onAppearanceChanged(applyAppearance));
      cleanups.push(tray.onAuthCleared(() => session.handleExternalSignOut()));
      if (tray.onMainSelectTask) {
        cleanups.push(
          tray.onMainSelectTask((target) => {
            const current = latestStateRef.current;
            const targetProfile = (target.profileId ??
              (current.kind === "profile"
                ? current.snapshot.profile_id
                : current.kind === "choosing"
                  ? current.profiles[0]?.id
                  : undefined)) as ProfileId | undefined;
            if (!targetProfile) return;
            setPendingSelection({
              profileId: targetProfile,
              taskId: target.taskId as Task["id"],
            });
            setCloseSettingsSignal((count) => count + 1);
            if (
              current.kind !== "profile" ||
              current.snapshot.profile_id !== targetProfile
            ) {
              discoveryShow.supersede();
              session.choose(targetProfile, {
                input: "unknown",
                compact: matchMedia(`(width < ${wideWindowWidth}px)`).matches,
              });
            }
          }),
        );
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.shiftKey && event.key.toLowerCase() === "d") {
        if (!diagnostics) return;
        event.preventDefault();
        void diagnostics.openWindow();
      } else if (
        mod &&
        !event.shiftKey &&
        !event.altKey &&
        event.key === "," &&
        settings
      ) {
        event.preventDefault();
        void settings.openWindow();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      observer.disconnect();
      for (const cleanup of cleanups) cleanup();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [bridge, session, discoveryShow]);

  useEffect(() => {
    if (state.kind === "signedOut" || state.kind === "unavailable") {
      setPendingSelection(undefined);
    }
    if (state.kind === "profile") return;
    return syncSystemAppearance();
  }, [state.kind]);

  useLayoutEffect(() => {
    const receipt = session.takeReceipt(state);
    if (!receipt) return;
    root.current?.getBoundingClientRect();
    commitLayout(receipt.interaction, receipt.failed ? "failed" : "completed");
  }, [session, state]);
  const isMismatch =
    (state.kind === "unavailable" ||
      state.kind === "choosing" ||
      state.kind === "profile") &&
    Boolean(state.mismatch);
  useRecoveryEdgeInteraction(
    profiler,
    isMismatch,
    recoveryInteraction.serverMismatch,
    root,
  );

  function source(event: Event | undefined) {
    return {
      input: inputKind(event),
      compact: matchMedia(`(width < ${wideWindowWidth}px)`).matches,
    };
  }

  const notifications = useDesktopNotifications({
    bridge,
    session,
    state,
    profiler,
    rootRef: root,
    isCompact: () => matchMedia(`(width < ${wideWindowWidth}px)`).matches,
    closeSettingsSignal,
    onOpenTask: (profileId, taskId, event) => {
      if (state.kind !== "profile" && state.kind !== "choosing") {
        return "missing-profile";
      }
      if (!state.profiles.some((profile) => profile.id === profileId)) {
        return "missing-profile";
      }
      setPendingSelection({
        profileId: profileId as ProfileId,
        taskId: taskId as Task["id"],
      });
      setCloseSettingsSignal((count) => count + 1);
      if (state.kind === "profile" && state.snapshot.profile_id === profileId) {
        return "same-profile";
      }
      discoveryShow.supersede();
      session.choose(profileId as ProfileId, source(event));
      return "switching-profile";
    },
  });

  const signOut = (event: Event) => {
    void session.signOut(source(event));
  };
  const leave = (
    <Button
      className="access-secondary"
      disabled={state.signingOut}
      onClick={(event) => signOut(event.nativeEvent)}
    >
      {state.signOutError ? "Retry sign-out" : "Sign out"}
    </Button>
  );
  const signOutStatus = state.signingOut ? (
    <p role="status">Signing out…</p>
  ) : state.signOutError ? (
    <p role="alert">{state.signOutError}</p>
  ) : null;
  const retry = (
    <Button onClick={(event) => session.retry(source(event.nativeEvent))}>
      Retry connection
    </Button>
  );

  const hostAccess = host && <HostAccess bridge={bridge} host={host} />;

  function page() {
    if (bridge.remote && remotes?.stopped && state.kind !== "profile")
      return (
        <ChooseHostPage remote={bridge.remote} problem={remotes.problem} />
      );
    switch (state.kind) {
      case "starting":
        // A host that does not answer can take a while, and choosing another one must not wait for it.
        return (
          <AccessPane title="Todo">
            <p role="status">
              {host
                ? `Connecting to ${host.name}…`
                : "Checking for a saved credential…"}
            </p>
            {hostAccess}
          </AccessPane>
        );
      case "signedOut":
        if (state.clearRequired)
          return (
            <AccessPane title="Signed out">
              <p role="alert">{state.error}</p>
              {leave}
            </AccessPane>
          );
        return (
          <SignIn
            busy={state.busy}
            error={state.error}
            submit={(method, value, event) => {
              void session.signIn(method, value, source(event));
            }}
            hostName={host?.name}
            host={hostAccess}
            onInitializeOwner={
              // Only the host itself can set its first passphrase or replace it.
              bridge.provisioning && !host
                ? async (input, event) => {
                    const provisioning = bridge.provisioning;
                    if (!provisioning) {
                      return {
                        ok: false,
                        message: "Provisioning is unavailable.",
                      };
                    }
                    const res = await provisioning.initialize(input);
                    if (!res.ok) return { ok: false, message: res.message };
                    await session.signIn(
                      "passphrase",
                      input.passphrase,
                      source(event),
                    );
                    return { ok: true };
                  }
                : undefined
            }
            onResetPassphrase={
              bridge.provisioning?.resetPassphrase && !host
                ? async (input) => {
                    const reset = bridge.provisioning?.resetPassphrase;
                    if (!reset) {
                      return {
                        ok: false,
                        code: "failed",
                        message: "Provisioning is unavailable.",
                      };
                    }
                    try {
                      return await reset(input);
                    } catch {
                      return {
                        ok: false,
                        code: "failed",
                        message: "Could not reset Owner passphrase.",
                      };
                    }
                  }
                : undefined
            }
          />
        );
      case "unavailable":
        return (
          <AccessPane title="Todo is unavailable">
            <p role="alert">{state.error}</p>
            {hostAccess}
            {signOutStatus}
            {retry}
            {state.canSignOut && leave}
          </AccessPane>
        );
      case "choosing":
        return (
          <AccessPane
            title={
              state.loading && state.profiles.length === 0
                ? "Connecting to Todo"
                : "Choose a Profile"
            }
          >
            {state.loading && <p role="status">Loading Profile…</p>}
            {(state.loading || state.error) && hostAccess}
            {state.error && <p role="alert">{state.error}</p>}
            {state.error && !state.loading && (
              <Button
                onClick={(event) => {
                  void session.retryLoad(source(event.nativeEvent));
                }}
              >
                Retry load
              </Button>
            )}
            {signOutStatus}
            {state.profiles.length > 0 ? (
              <div className="access-profiles">
                {state.profiles.map(({ id, name }) => {
                  const label = profileLabel(state.profiles, id, name);
                  const hasDraft = chooserDrafts.has(id);
                  return (
                    <Button
                      key={id}
                      className="access-profile-button"
                      aria-label={label}
                      aria-description={hasDraft ? "Unsaved draft" : undefined}
                      onClick={(event) => {
                        discoveryShow.supersede();
                        setPendingSelection(undefined);
                        session.choose(id, source(event.nativeEvent));
                      }}
                    >
                      <span>{label}</span>
                      {hasDraft && (
                        <span
                          className="access-profile-draft-badge"
                          data-testid={`chooser-draft-badge-${id}`}
                        >
                          Draft
                        </span>
                      )}
                    </Button>
                  );
                })}
              </div>
            ) : (
              !state.loading && (
                <p>No Profiles are available to this credential.</p>
              )
            )}
            {leave}
          </AccessPane>
        );
      case "profile":
        return (
          <TaskWorkspace
            key={state.snapshot.profile_id}
            bridge={bridge}
            session={session}
            profiler={profiler}
            state={state}
            notifications={notifications}
            initialSelected={
              pendingSelection?.profileId === state.snapshot.profile_id
                ? pendingSelection.taskId
                : undefined
            }
            onConsumeInitialSelected={() => setPendingSelection(undefined)}
            onOpenTransferredTask={(profileId, taskId, event) => {
              discoveryShow.supersede();
              setPendingSelection({ profileId, taskId });
              session.choose(profileId, source(event));
            }}
            onOpenDiscoveredTask={(profileId, taskId, event) => {
              setPendingSelection({ profileId, taskId });
              if (profileId !== state.snapshot.profile_id) {
                discoveryShow.begin(profileId, taskId, event);
                session.choose(profileId, source(event));
              }
            }}
          />
        );
    }
  }
  return (
    <div ref={root}>
      {page()}
      <DueReminderBanner controller={notifications} />
    </div>
  );
}

function profileLabel(
  profiles: readonly { id: string; name: string }[],
  id: string,
  name: string,
) {
  return profiles.filter((profile) => profile.name === name).length > 1
    ? `${name} (${id})`
    : name;
}

export default function App() {
  const [{ session, profiler }] = useState(() => {
    const profiler = createClientProfiler({
      run: {
        run_id: DiagnosticRunId.make(crypto.randomUUID()),
        process_role: "electron.renderer",
        build_id: "dev",
        contract_id: "unknown",
        mode: "unknown",
        input_kind: "unknown",
        workload: "unknown",
      },
      observe: (detail) => {
        window.dispatchEvent(new CustomEvent("todo:diagnostic", { detail }));
      },
    });
    return { session: createDesktopSession(window.todo, profiler), profiler };
  });
  useEffect(() => {
    const { remote } = window.todo;
    if (!remote) return;
    const unfollow = followRoutes(remote, session);
    const unwatch = remote.onStatusChanged(({ remotes }) =>
      session.keepDraftsOf(remotes.map(({ name }) => name)),
    );
    return () => {
      unwatch();
      unfollow();
    };
  }, [session]);
  if (isDiagnosticsWindowLocation()) {
    return (
      <DiagnosticsWindowApp
        bridge={window.todo}
        session={session}
        profiler={profiler}
      />
    );
  }
  if (isSettingsWindowLocation()) {
    return (
      <SettingsWindowApp
        bridge={window.todo}
        session={session}
        profiler={profiler}
      />
    );
  }
  if (isTrayComposerLocation()) {
    return (
      <TrayComposerApp
        bridge={window.todo}
        session={session}
        profiler={profiler}
      />
    );
  }
  return (
    <DesktopApp bridge={window.todo} session={session} profiler={profiler} />
  );
}
