import type { RequestOptions } from "@todo/client-core";
import type { InteractionCategory } from "@todo/profiler";
import type { CompatibilityCheckResult } from "../session/session-compatibility.ts";
import type { Profile } from "../session/session-types.ts";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { settingsReachabilityInteraction } from "./settings-interactions.ts";

export const SERVER_URL_STORAGE_KEY = "todo.settings.serverUrl";
export const DEFAULT_PROFILE_STORAGE_KEY = "todo.settings.defaultProfile";

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function browserSettingsStorage(): SettingsStorage | undefined {
  try {
    if (typeof globalThis.localStorage !== "undefined") {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore storage access restrictions in constrained contexts.
  }
  return undefined;
}

export function validateServerUrl(
  raw: string,
):
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, url: "" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: "Enter a valid http:// or https:// server origin URL.",
    };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Server URL must use http:// or https://." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Server URL cannot include credentials." };
  }
  if (
    parsed.search ||
    parsed.hash ||
    (parsed.pathname && parsed.pathname !== "/")
  ) {
    return {
      ok: false,
      error: "Server URL must be an origin (no path, query, or hash).",
    };
  }
  return { ok: true, url: parsed.origin };
}

export function resolveDefaultProfileId(
  stored: string | null,
  profiles: readonly Pick<Profile, "id">[],
): string {
  if (!stored) return "";
  return profiles.some((profile) => profile.id === stored) ? stored : "";
}

export type ReachabilityViewState = {
  readonly serverUrlInput: string;
  readonly savedServerUrl: string;
  readonly serverUrlError?: string;
  readonly defaultProfileId: string;
  readonly checking: boolean;
  readonly compatibility?: CompatibilityCheckResult;
};

export type ReachabilityInitialState = Partial<ReachabilityViewState>;

function recordSettingsInteraction(
  profiler: ShellProfiler | undefined,
  category: InteractionCategory,
  event: Event | undefined,
  outcome: "completed" | "failed",
) {
  const interaction = profiler?.startInteraction(category, {
    input_kind: inputKind(event),
  });
  commitLayout(interaction, outcome);
}

export function createReachabilityController({
  storage,
  profiles,
  activeOrigin,
  checkCompatibility,
  profiler,
  onDefaultProfileChange,
  initial,
}: {
  readonly storage?: SettingsStorage;
  readonly profiles:
    | readonly Pick<Profile, "id">[]
    | (() => readonly Pick<Profile, "id">[]);
  readonly activeOrigin?: string | (() => string | undefined);
  readonly checkCompatibility?: (
    origin?: string,
    options?: RequestOptions,
  ) => Promise<CompatibilityCheckResult>;
  readonly profiler?: ShellProfiler;
  readonly onDefaultProfileChange?: (profileId: string) => void;
  readonly initial?: ReachabilityInitialState;
}) {
  const readProfiles = () =>
    typeof profiles === "function" ? profiles() : profiles;
  const readActiveOrigin = () =>
    typeof activeOrigin === "function" ? activeOrigin() : activeOrigin;
  const storedUrl = storage?.getItem(SERVER_URL_STORAGE_KEY) ?? "";
  const storedProfile = resolveDefaultProfileId(
    storage?.getItem(DEFAULT_PROFILE_STORAGE_KEY) ?? null,
    readProfiles(),
  );
  let state: ReachabilityViewState = {
    serverUrlInput: initial?.serverUrlInput ?? storedUrl,
    savedServerUrl: initial?.savedServerUrl ?? storedUrl,
    ...(initial?.serverUrlError !== undefined
      ? { serverUrlError: initial.serverUrlError }
      : {}),
    defaultProfileId: initial?.defaultProfileId ?? storedProfile,
    checking: initial?.checking ?? false,
    ...(initial?.compatibility !== undefined
      ? { compatibility: initial.compatibility }
      : {}),
  };
  let generation = 0;
  let inFlight: AbortController | undefined;
  let activeInteraction: ShellInteraction | undefined;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  function setState(next: ReachabilityViewState) {
    state = next;
    emit();
  }

  function supersedeInFlight() {
    inFlight?.abort();
    inFlight = undefined;
    const pending = activeInteraction;
    activeInteraction = undefined;
    pending?.end("superseded");
  }

  function setServerUrlInput(value: string) {
    setState({
      ...state,
      serverUrlInput: value,
      ...(state.serverUrlError ? { serverUrlError: undefined } : {}),
    });
  }

  function saveServerUrl(raw: string, event: Event | undefined): boolean {
    const parsed = validateServerUrl(raw);
    if (!parsed.ok) {
      recordSettingsInteraction(
        profiler,
        settingsReachabilityInteraction.serverURL,
        event,
        "failed",
      );
      setState({
        ...state,
        serverUrlInput: raw,
        serverUrlError: parsed.error,
      });
      return false;
    }
    const urlChanged = state.savedServerUrl !== parsed.url;
    if (urlChanged) {
      generation += 1;
      supersedeInFlight();
    }
    if (parsed.url === "") storage?.removeItem(SERVER_URL_STORAGE_KEY);
    else storage?.setItem(SERVER_URL_STORAGE_KEY, parsed.url);
    recordSettingsInteraction(
      profiler,
      settingsReachabilityInteraction.serverURL,
      event,
      "completed",
    );
    setState({
      ...state,
      serverUrlInput: parsed.url,
      savedServerUrl: parsed.url,
      serverUrlError: undefined,
      ...(urlChanged ? { checking: false, compatibility: undefined } : {}),
    });
    return true;
  }

  function selectDefaultProfile(
    profileId: string,
    event: Event | undefined,
  ): void {
    const resolved =
      profileId === ""
        ? ""
        : resolveDefaultProfileId(profileId, readProfiles());
    if (resolved === "") storage?.removeItem(DEFAULT_PROFILE_STORAGE_KEY);
    else storage?.setItem(DEFAULT_PROFILE_STORAGE_KEY, resolved);
    onDefaultProfileChange?.(resolved);
    recordSettingsInteraction(
      profiler,
      settingsReachabilityInteraction.defaultProfile,
      event,
      "completed",
    );
    setState({
      ...state,
      defaultProfileId: resolved,
    });
  }

  async function runCompatibilityCheck(event?: Event): Promise<void> {
    if (!checkCompatibility) return;
    const parsed = validateServerUrl(state.serverUrlInput);
    if (!parsed.ok) {
      recordSettingsInteraction(
        profiler,
        settingsReachabilityInteraction.checkCompatibility,
        event,
        "failed",
      );
      setState({ ...state, serverUrlError: parsed.error });
      return;
    }

    generation += 1;
    const myGeneration = generation;
    supersedeInFlight();
    const controller = new AbortController();
    inFlight = controller;
    const interaction = profiler?.startInteraction(
      settingsReachabilityInteraction.checkCompatibility,
      { input_kind: inputKind(event) },
    );
    activeInteraction = interaction;
    const targetOrigin = parsed.url || readActiveOrigin();

    setState({
      ...state,
      checking: true,
      serverUrlError: undefined,
    });

    let result: CompatibilityCheckResult;
    try {
      result = await checkCompatibility(targetOrigin, {
        ...(interaction ? interaction.request(controller.signal) : {}),
        signal: controller.signal,
      });
    } catch (error) {
      result = {
        kind: "unreachable",
        origin: targetOrigin ?? "",
        message: error instanceof Error ? error.message : String(error),
      };
    }

    if (myGeneration !== generation || controller.signal.aborted) {
      if (activeInteraction === interaction) {
        activeInteraction = undefined;
        interaction?.end("superseded");
      }
      if (inFlight === controller) {
        inFlight = undefined;
      }
      return;
    }
    if (inFlight === controller) {
      inFlight = undefined;
    }
    if (activeInteraction === interaction) {
      activeInteraction = undefined;
    }

    if (result.kind === "aborted") {
      interaction?.end("superseded");
      setState({ ...state, checking: false });
      return;
    }

    commitLayout(
      interaction,
      result.kind === "compatible" ? "completed" : "failed",
    );
    setState({
      ...state,
      checking: false,
      compatibility: result,
    });
  }

  function dispose() {
    generation += 1;
    supersedeInFlight();
    if (state.checking) {
      state = { ...state, checking: false };
    }
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setServerUrlInput,
    saveServerUrl,
    selectDefaultProfile,
    runCompatibilityCheck,
    dispose,
  };
}
