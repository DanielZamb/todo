import { Button } from "@ui-sdk/react/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import {
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
  TabsTabIcon,
} from "@ui-sdk/react/tabs";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  type DesktopAppearance,
  type DesktopBridge,
  wideWindowWidth,
} from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { ProfileId } from "../session/session-types.ts";
import { ManagedServerSection } from "../settings/managed-server-section.tsx";
import {
  profileDisplayLabel,
  ReachabilitySettings,
} from "../settings/reachability-settings.tsx";
import {
  browserSettingsStorage,
  DEFAULT_PROFILE_STORAGE_KEY,
  resolveDefaultProfileId,
} from "../settings/reachability-state.ts";
import { type Appearance, AppearanceSettings } from "./appearance.tsx";
import {
  initSystemAppearance,
  syncSystemAppearance,
} from "./appearance-init.ts";
import { DiagnosticsSection } from "./diagnostics-view.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { commitLayout, inputKind, type ShellProfiler } from "./interaction.ts";
import { NotificationSettings } from "./notification-settings.tsx";
import { SessionStatusSection } from "./session-status.tsx";
import { SnapshotSettings } from "./snapshot-settings.tsx";
import { TokenSettings } from "./token-settings.tsx";
import { useDesktopNotifications } from "./use-notifications.ts";
import "./settings-window.css";

export const SETTINGS_SECTIONS = [
  { id: "general", label: "General", icon: "settings" },
  { id: "server", label: "Server & Profiles", icon: "network" },
  { id: "notifications", label: "Notifications", icon: "overdue" },
  { id: "snapshots", label: "Snapshots", icon: "history" },
  { id: "tokens", label: "Access Tokens", icon: "lock" },
  { id: "diagnostics", label: "Diagnostics", icon: "activity" },
] as const satisfies readonly {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
}[];

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

export interface SettingsWindowBridge {
  openWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  setAppearance(appearance: DesktopAppearance): Promise<void>;
  onAppearanceChanged(
    listener: (appearance: DesktopAppearance) => void,
  ): () => void;
  notifyAuthCleared(): Promise<void>;
  onAuthCleared(listener: () => void): () => void;
}

export function isSettingsSection(value: unknown): value is SettingsSectionId {
  return (
    typeof value === "string" &&
    SETTINGS_SECTIONS.some((section) => section.id === value)
  );
}

export function isSettingsWindowLocation(
  locationLike:
    | Pick<Location, "hash" | "search">
    | undefined = typeof location !== "undefined" ? location : undefined,
): boolean {
  if (!locationLike) return false;
  return (
    locationLike.hash === "#settings" ||
    locationLike.search === "?window=settings"
  );
}

export type SettingsWindowAppProps = {
  readonly bridge: DesktopBridge;
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler | undefined;
  readonly settingsWindow?: SettingsWindowBridge | undefined;
  readonly initialSection?: SettingsSectionId | undefined;
  readonly onClose?: (() => Promise<void> | void) | undefined;
};

const NARROW_QUERY = "(width < 640px)";
const STOP_ROLES = new Set(["dialog", "alertdialog", "listbox", "menu"]);

function initialAppearance(): Appearance {
  if (typeof document !== "undefined") {
    const explicit = document.documentElement.dataset.appearance;
    if (explicit === "dark" || explicit === "light") return explicit;
  }
  if (typeof matchMedia === "function") {
    return matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return "light";
}

function isInteractiveEscapeTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element))
    return false;
  if (target.closest("[data-open], input, textarea, select")) return true;
  for (let el: Element | null = target; el; el = el.parentElement) {
    const role = el.getAttribute("role");
    if (role && STOP_ROLES.has(role)) return true;
  }
  return false;
}

export function SettingsWindowApp({
  bridge,
  session,
  profiler,
  settingsWindow,
  initialSection = "general",
  onClose,
}: SettingsWindowAppProps) {
  const settingsBridge =
    settingsWindow ??
    (bridge as DesktopBridge & { readonly settings?: SettingsWindowBridge })
      .settings;
  const sessionState = useSyncExternalStore(
    session.subscribe,
    session.getView,
    session.getView,
  );
  const [section, setSection] = useState<SettingsSectionId>(initialSection);
  const [appearance, setAppearance] = useState<Appearance>(initialAppearance);
  const [narrow, setNarrow] = useState(() =>
    typeof matchMedia === "function" ? matchMedia(NARROW_QUERY).matches : false,
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const wasProfileRef = useRef(false);

  const closeWindow = useCallback(() => {
    if (onClose) void onClose();
    else if (settingsBridge) void settingsBridge.closeWindow();
    else if (typeof window !== "undefined") window.close();
  }, [onClose, settingsBridge]);

  useEffect(() => {
    void session.restore();
    return () => session.close();
  }, [session]);

  useEffect(() => {
    document.title = "Settings — Todo";
    setAppearance(initSystemAppearance());
    const apply = (next: Appearance) => {
      document.documentElement.dataset.appearance = next;
      setAppearance(next);
    };
    const refreshAuth = () => session.handleExternalSignOut();
    const onFocus = () => {
      if (session.getView().kind === "signedOut") void session.restore();
    };
    const unsubSystem = syncSystemAppearance();
    const unsubSetApp = settingsBridge?.onAppearanceChanged(apply);
    const unsubDiagApp = bridge.diagnostics?.onAppearanceChanged(apply);
    const unsubSetAuth = settingsBridge?.onAuthCleared(refreshAuth);
    const unsubDiagAuth = bridge.diagnostics?.onAuthCleared(refreshAuth);
    window.addEventListener("focus", onFocus);
    return () => {
      unsubSystem();
      unsubSetApp?.();
      unsubDiagApp?.();
      unsubSetAuth?.();
      unsubDiagAuth?.();
      window.removeEventListener("focus", onFocus);
    };
  }, [bridge, settingsBridge, session]);

  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia(NARROW_QUERY);
    setNarrow(media.matches);
    const onChange = () => setNarrow(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const isProfile = sessionState.kind === "profile";
    if (isProfile && !wasProfileRef.current) headingRef.current?.focus();
    wasProfileRef.current = isProfile;
  }, [sessionState.kind]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !isInteractiveEscapeTarget(event.target)
      ) {
        event.preventDefault();
        closeWindow();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeWindow]);

  useEffect(() => {
    if (
      sessionState.kind === "choosing" &&
      !sessionState.loading &&
      !sessionState.error &&
      sessionState.profiles.length > 0
    ) {
      const stored =
        browserSettingsStorage()?.getItem(DEFAULT_PROFILE_STORAGE_KEY) ?? null;
      const preferred =
        resolveDefaultProfileId(stored, sessionState.profiles) ||
        sessionState.profiles[0]?.id;
      if (preferred) {
        session.choose(preferred as ProfileId, {
          input: "unknown",
          compact: narrow,
        });
      }
    }
    const receipt = session.takeReceipt(sessionState);
    if (receipt) {
      rootRef.current?.getBoundingClientRect();
      commitLayout(
        receipt.interaction,
        receipt.failed ? "failed" : "completed",
      );
    }
  }, [session, sessionState, narrow]);

  const notificationSession = useMemo(
    () =>
      ({
        subscribe: session.subscribe,
        getView: session.getView,
      }) as Pick<
        DesktopSession,
        "subscribe" | "getView" | "pollRemindersForRange"
      >,
    [session],
  );

  const notifications = useDesktopNotifications({
    bridge,
    session: notificationSession,
    state: sessionState,
    profiler,
    rootRef,
    isCompact: () => narrow,
    onOpenTask: () => "same-profile",
  });

  const sourceInput = (event?: Event) => ({
    input: inputKind(event),
    compact:
      typeof matchMedia === "function"
        ? matchMedia(`(width < ${wideWindowWidth}px)`).matches
        : narrow,
  });

  function changeAppearance(next: Appearance, event: Event | undefined) {
    const interaction = profiler?.startInteraction(
      { inventory_id: "I28", subtype: "theme" },
      { input_kind: inputKind(event), mode: narrow ? "compact" : "full" },
    );
    document.documentElement.dataset.appearance = next;
    setAppearance(next);
    void settingsBridge?.setAppearance(next);
    void bridge.diagnostics?.setAppearance(next);
    commitLayout(interaction, "completed");
  }

  const closeButton = (
    <Button
      type="button"
      className="settings-window-close-btn"
      data-testid="settings-window-close"
      onClick={closeWindow}
    >
      Close
    </Button>
  );

  if (sessionState.kind !== "profile") {
    return (
      <div
        ref={rootRef}
        className="settings-window settings-window-centered"
        data-layout={narrow ? "compact" : "full"}
      >
        <main className="settings-window-auth" aria-label="Settings">
          <div className="settings-window-auth-head">
            <h1>Settings</h1>
            {closeButton}
          </div>
          {sessionState.kind === "starting" && (
            <p className="settings-window-status" role="status">
              Checking for a saved credential…
            </p>
          )}
          {sessionState.kind === "signedOut" && (
            <>
              <p className="settings-window-hint">
                Sign in in the main Todo window to view Settings.
              </p>
              {sessionState.error && (
                <p className="settings-window-alert" role="alert">
                  {sessionState.error}
                </p>
              )}
              <div className="settings-window-auth-actions">
                <Button
                  type="button"
                  data-variant="outline"
                  onClick={() => void session.restore()}
                >
                  <Icon name="refresh" /> Check session
                </Button>
              </div>
            </>
          )}
          {sessionState.kind === "unavailable" && (
            <>
              <p className="settings-window-alert" role="alert">
                {sessionState.error}
              </p>
              <div className="settings-window-auth-actions">
                <Button
                  type="button"
                  data-variant="outline"
                  onClick={(e) => session.retry(sourceInput(e.nativeEvent))}
                >
                  <Icon name="refresh" /> Retry connection
                </Button>
              </div>
            </>
          )}
          {sessionState.kind === "choosing" && (
            <>
              {sessionState.loading && (
                <p className="settings-window-status" role="status">
                  Loading Profile…
                </p>
              )}
              {sessionState.error && (
                <p className="settings-window-alert" role="alert">
                  {sessionState.error}
                </p>
              )}
              {sessionState.error && !sessionState.loading && (
                <div className="settings-window-auth-actions">
                  <Button
                    type="button"
                    data-variant="outline"
                    onClick={(e) =>
                      void session.retryLoad(sourceInput(e.nativeEvent))
                    }
                  >
                    Retry load
                  </Button>
                </div>
              )}
              {sessionState.profiles.length > 0 ? (
                <div className="settings-window-profile-list">
                  {sessionState.profiles.map((p) => (
                    <Button
                      key={p.id}
                      type="button"
                      data-variant="outline"
                      onClick={(e) =>
                        session.choose(p.id, sourceInput(e.nativeEvent))
                      }
                    >
                      {profileDisplayLabel(sessionState.profiles, p)}
                    </Button>
                  ))}
                </div>
              ) : (
                !sessionState.loading && (
                  <p className="settings-window-hint">
                    No Profiles are available to this credential.
                  </p>
                )
              )}
            </>
          )}
        </main>
      </div>
    );
  }

  const { snapshot, profiles } = sessionState;
  const signingOut = Boolean(sessionState.signingOut);
  const canWrite =
    sessionState.canWrite && !sessionState.reconnecting && !signingOut;
  const activeProfile = profiles.find((p) => p.id === snapshot.profile_id) ?? {
    id: snapshot.profile_id,
    name: snapshot.catalog.profile.name,
  };

  return (
    <div
      ref={rootRef}
      className="settings-window"
      data-layout={narrow ? "compact" : "full"}
    >
      <Tabs
        className="settings-window-tabs"
        value={section}
        orientation={narrow ? "horizontal" : "vertical"}
        onValueChange={(next) => {
          if (isSettingsSection(next)) setSection(next);
        }}
      >
        <aside
          className="settings-window-rail"
          aria-label="Settings navigation"
        >
          <div className="settings-window-rail-head">
            <p className="settings-window-eyebrow">Todo</p>
            <div className="settings-window-title-row">
              <h1 ref={headingRef} tabIndex={-1}>
                Settings
              </h1>
              {narrow && closeButton}
            </div>
            {profiles.length > 1 ? (
              <Select
                value={snapshot.profile_id}
                disabled={signingOut}
                onValueChange={(next, details) => {
                  if (
                    typeof next === "string" &&
                    next !== snapshot.profile_id
                  ) {
                    session.choose(
                      next as ProfileId,
                      sourceInput(details.event),
                    );
                  }
                }}
              >
                <SelectTrigger
                  className="settings-window-profile-trigger"
                  aria-label="Active profile"
                  data-testid="settings-window-profile-select"
                >
                  <SelectValue>
                    {profileDisplayLabel(profiles, activeProfile)}
                  </SelectValue>
                  <Icon name="chevronDown" />
                </SelectTrigger>
                <SelectContent className="settings-window-profile-content">
                  {profiles.map((p) => (
                    <SelectItem
                      key={p.id}
                      value={p.id}
                      className="settings-window-profile-item"
                    >
                      <SelectItemText>
                        {profileDisplayLabel(profiles, p)}
                      </SelectItemText>
                      <SelectItemIndicator>
                        <Icon name="check" />
                      </SelectItemIndicator>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <p className="settings-window-profile-badge">
                {activeProfile.name}
              </p>
            )}
          </div>
          <TabsList
            className="settings-window-nav"
            aria-label="Settings sections"
          >
            {SETTINGS_SECTIONS.map((item) => (
              <TabsTab
                key={item.id}
                value={item.id}
                className="settings-window-tab"
                data-testid={`settings-tab-${item.id}`}
              >
                <TabsTabIcon>
                  <Icon name={item.icon} />
                </TabsTabIcon>
                <span>{item.label}</span>
              </TabsTab>
            ))}
          </TabsList>
          {!narrow && (
            <div className="settings-window-rail-foot">{closeButton}</div>
          )}
        </aside>
        <main className="settings-window-content" aria-label="Settings panels">
          <TabsPanel value="general" className="settings-window-panel">
            <AppearanceSettings
              appearance={appearance}
              onChange={changeAppearance}
            />
            <SessionStatusSection
              session={session}
              profiles={profiles}
              canWrite={canWrite}
              reconnecting={sessionState.reconnecting}
              signingOut={signingOut}
              connectionError={sessionState.connectionError}
              copyText={bridge.copyText}
            />
          </TabsPanel>
          <TabsPanel value="server" className="settings-window-panel">
            <ReachabilitySettings
              session={session}
              profiles={profiles}
              profiler={profiler}
              signingOut={signingOut}
            />
            <ManagedServerSection bridge={bridge} profiler={profiler} />
          </TabsPanel>
          <TabsPanel value="notifications" className="settings-window-panel">
            <NotificationSettings
              controller={notifications}
              profileName={snapshot.catalog.profile.name}
              compact={narrow}
            />
          </TabsPanel>
          <TabsPanel value="snapshots" className="settings-window-panel">
            <SnapshotSettings
              session={session}
              bridge={bridge}
              profiler={profiler}
              canWrite={canWrite}
              compact={narrow}
              generation={snapshot.through.generation}
            />
          </TabsPanel>
          <TabsPanel value="tokens" className="settings-window-panel">
            <TokenSettings
              session={session}
              bridge={bridge}
              profiler={profiler}
              profiles={profiles}
              profileId={snapshot.profile_id}
              canWrite={canWrite}
              signingOut={signingOut}
            />
          </TabsPanel>
          <TabsPanel value="diagnostics" className="settings-window-panel">
            <DiagnosticsSection
              readDiagnostics={session.readDiagnostics}
              readAuthRejections={session.readAuthRejections}
              profilerApi={session}
              copyText={bridge.copyText}
              offline={Boolean(sessionState.connectionError)}
              reconnecting={sessionState.reconnecting}
              signingOut={signingOut}
              profiler={profiler}
              onOpenWindow={bridge.diagnostics?.openWindow}
            />
          </TabsPanel>
        </main>
      </Tabs>
    </div>
  );
}
