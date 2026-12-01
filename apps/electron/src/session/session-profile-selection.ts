import type { Profile, ProfileId } from "./session-types.ts";

export const DEFAULT_PROFILE_STORAGE_KEY = "todo.settings.defaultProfile";

export interface ProfileSelectionStorage {
  getItem(key: string): string | null;
}

function readBrowserStorage(): ProfileSelectionStorage | undefined {
  try {
    if (typeof globalThis.localStorage !== "undefined") {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore storage access restrictions in constrained contexts.
  }
  return undefined;
}

/**
 * Resolves the initial Profile to open after authorization:
 * 1. Only Profile when exactly one Profile is available;
 * 2. Persisted `lastProfileId` if still present in the server list;
 * 3. Configured `DEFAULT_PROFILE_STORAGE_KEY` if still present in the server list;
 * 4. `undefined` to show the chooser.
 */
export function resolveInitialProfileId(
  profiles: readonly Pick<Profile, "id">[],
  lastProfileId?: string | null,
  storage: ProfileSelectionStorage | undefined = readBrowserStorage(),
): ProfileId | undefined {
  if (profiles.length === 0) return undefined;
  if (profiles.length === 1) return profiles[0]?.id;
  if (
    typeof lastProfileId === "string" &&
    lastProfileId.length > 0 &&
    profiles.some((profile) => profile.id === lastProfileId)
  ) {
    return lastProfileId as ProfileId;
  }
  const configured = storage?.getItem(DEFAULT_PROFILE_STORAGE_KEY) ?? null;
  if (
    typeof configured === "string" &&
    configured.length > 0 &&
    profiles.some((profile) => profile.id === configured)
  ) {
    return configured as ProfileId;
  }
  return undefined;
}
