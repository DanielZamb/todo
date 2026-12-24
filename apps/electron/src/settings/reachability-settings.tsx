import { type RequestOptions, remoteOrigin } from "@todo/client-core";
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
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { DesktopSession } from "../App.tsx";
import type { CompatibilityCheckResult } from "../session/session-compatibility.ts";
import type { Profile } from "../session/session-types.ts";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import {
  browserSettingsStorage,
  createReachabilityController,
  type ReachabilityInitialState,
  type SettingsStorage,
} from "./reachability-state.ts";
import "./reachability-settings.css";

const AUTO_DEFAULT_PROFILE = "__auto__";

export function profileDisplayLabel(
  profiles: readonly Profile[],
  profile: Profile,
): string {
  const duplicates = profiles.filter((entry) => entry.name === profile.name);
  return duplicates.length > 1
    ? `${profile.name} (${profile.id})`
    : profile.name;
}

/** The endpoint of a remote host names no address, because its routes change. */
const originText = (origin: string) =>
  origin === remoteOrigin ? "the remote host in use" : origin;

function compatibilitySummaryText(result: CompatibilityCheckResult): string {
  switch (result.kind) {
    case "compatible":
      return `Compatible (contract v${result.contractMajor}, ${result.profileCount} ${result.profileCount === 1 ? "profile" : "profiles"}) at ${originText(result.origin) || "local server"}.`;
    case "incompatible":
    case "unreachable":
      return result.message;
    case "aborted":
      return "Compatibility check was cancelled.";
  }
}

export function ReachabilitySettings({
  session,
  profiles,
  profiler,
  signingOut = false,
  storage = browserSettingsStorage(),
  activeOrigin,
  checkCompatibility,
  onDefaultProfileChange,
  initial,
}: {
  readonly session: DesktopSession;
  readonly profiles: readonly Profile[];
  readonly profiler?: ShellProfiler;
  readonly signingOut?: boolean;
  readonly storage?: SettingsStorage;
  readonly activeOrigin?: string;
  readonly checkCompatibility?: (
    origin?: string,
    options?: RequestOptions,
  ) => Promise<CompatibilityCheckResult>;
  readonly onDefaultProfileChange?: (profileId: string) => void;
  readonly initial?: ReachabilityInitialState;
}) {
  const serverUrlId = useId();
  const defaultProfileId = useId();
  const resolvedOrigin =
    activeOrigin ??
    (typeof (session as { getEndpointOrigin?: unknown }).getEndpointOrigin ===
    "function"
      ? (
          session as { getEndpointOrigin: () => string | undefined }
        ).getEndpointOrigin()
      : undefined);
  const resolvedCheck =
    checkCompatibility ??
    (typeof (session as { checkCompatibility?: unknown }).checkCompatibility ===
    "function"
      ? (
          session as {
            checkCompatibility: (
              origin?: string,
              options?: RequestOptions,
            ) => Promise<CompatibilityCheckResult>;
          }
        ).checkCompatibility
      : undefined);
  const checkRef = useRef(resolvedCheck);
  checkRef.current = resolvedCheck;
  const profilesRef = useRef(profiles);
  profilesRef.current = profiles;
  const originRef = useRef(resolvedOrigin);
  originRef.current = resolvedOrigin;

  const [controller] = useState(() =>
    createReachabilityController({
      storage,
      profiles: () => profilesRef.current,
      activeOrigin: () => originRef.current,
      checkCompatibility: resolvedCheck
        ? (origin, options) =>
            checkRef.current
              ? checkRef.current(origin, options)
              : Promise.resolve({ kind: "aborted" } as const)
        : undefined,
      profiler,
      onDefaultProfileChange,
      initial,
    }),
  );

  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );
  const selectedProfile = profiles.find(
    (profile) => profile.id === state.defaultProfileId,
  );
  const selectedDefaultProfile = selectedProfile ? selectedProfile.id : "";
  const selectedProfileLabel = selectedProfile
    ? profileDisplayLabel(profiles, selectedProfile)
    : "Ask or choose automatically";

  useEffect(() => () => controller.dispose(), [controller]);

  return (
    <section
      className="reachability-settings"
      aria-labelledby="reachability-settings-title"
      data-testid="reachability-settings"
    >
      <div className="reachability-settings-head">
        <h2 id="reachability-settings-title">Server &amp; Profile Defaults</h2>
        <p className="reachability-settings-meta">
          Configure server reachability, default launch profile, and contract
          compatibility checks.
        </p>
      </div>

      <div className="reachability-card">
        <form
          className="reachability-row"
          onSubmit={(event) => {
            event.preventDefault();
            controller.saveServerUrl(state.serverUrlInput, event.nativeEvent);
          }}
        >
          <label className="reachability-label" htmlFor={serverUrlId}>
            Server URL
          </label>
          <div className="reachability-controls">
            <input
              id={serverUrlId}
              type="text"
              className="reachability-input"
              data-testid="settings-server-url-input"
              placeholder={
                resolvedOrigin === undefined
                  ? "Local desktop server"
                  : originText(resolvedOrigin)
              }
              value={state.serverUrlInput}
              disabled={signingOut}
              onChange={(event) =>
                controller.setServerUrlInput(event.currentTarget.value)
              }
            />
            <Button
              type="submit"
              data-variant="solid"
              data-testid="settings-server-url-save"
              disabled={signingOut}
            >
              Save URL
            </Button>
            {state.savedServerUrl !== "" && (
              <Button
                type="button"
                data-variant="outline"
                data-testid="settings-server-url-reset"
                disabled={signingOut}
                onClick={(event) =>
                  controller.saveServerUrl("", event.nativeEvent)
                }
              >
                Use local default
              </Button>
            )}
          </div>
          {state.serverUrlError ? (
            <p className="reachability-error" role="alert">
              {state.serverUrlError}
            </p>
          ) : (
            <p className="reachability-hint">
              {state.savedServerUrl
                ? `Configured origin: ${state.savedServerUrl}`
                : resolvedOrigin
                  ? resolvedOrigin === remoteOrigin
                    ? "Active server: the remote host chosen above"
                    : `Active local server: ${resolvedOrigin}`
                  : "Using discovered local desktop server."}
            </p>
          )}
        </form>

        <div className="reachability-row">
          <label className="reachability-label" htmlFor={defaultProfileId}>
            Default Profile
          </label>
          <div className="reachability-controls">
            <Select
              value={
                selectedDefaultProfile === ""
                  ? AUTO_DEFAULT_PROFILE
                  : selectedDefaultProfile
              }
              disabled={signingOut}
              onValueChange={(next, details) => {
                const profileId =
                  next === AUTO_DEFAULT_PROFILE
                    ? ""
                    : typeof next === "string"
                      ? next
                      : "";
                controller.selectDefaultProfile(profileId, details.event);
              }}
            >
              <SelectTrigger
                id={defaultProfileId}
                className="reachability-select-trigger"
                aria-label="Default profile"
                data-testid="settings-default-profile"
                disabled={signingOut}
              >
                <SelectValue placeholder="Ask or choose automatically">
                  {selectedProfileLabel}
                </SelectValue>
                <Icon name="chevronDown" />
              </SelectTrigger>
              <SelectContent className="reachability-select-content">
                <SelectItem
                  value={AUTO_DEFAULT_PROFILE}
                  className="reachability-select-item"
                >
                  <SelectItemText>Ask or choose automatically</SelectItemText>
                  <SelectItemIndicator>
                    <Icon name="check" />
                  </SelectItemIndicator>
                </SelectItem>
                {profiles.map((profile) => (
                  <SelectItem
                    key={profile.id}
                    value={profile.id}
                    className="reachability-select-item"
                  >
                    <SelectItemText>
                      {profileDisplayLabel(profiles, profile)}
                    </SelectItemText>
                    <SelectItemIndicator>
                      <Icon name="check" />
                    </SelectItemIndicator>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="reachability-row">
          <div className="reachability-controls">
            <Button
              type="button"
              data-variant="outline"
              data-testid="settings-check-compatibility"
              disabled={signingOut || state.checking || !resolvedCheck}
              onClick={(event) =>
                void controller.runCompatibilityCheck(event.nativeEvent)
              }
            >
              <Icon name="refresh" />
              {state.checking
                ? "Checking compatibility…"
                : "Check compatibility"}
            </Button>
          </div>
          {state.compatibility && (
            <div
              className="reachability-status"
              data-kind={state.compatibility.kind}
              data-testid="settings-compatibility-status"
              role={
                state.compatibility.kind === "compatible" ? "status" : "alert"
              }
            >
              <p>{compatibilitySummaryText(state.compatibility)}</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
