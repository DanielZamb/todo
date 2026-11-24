import type {
  Profile,
  ProfileId,
  ProfileOpResult,
} from "../session/session-profiles.ts";
import { commitLayout, type ShellInteraction } from "./interaction.ts";

export const MAX_TASK_PREFIX = 36;
export const MAX_PROFILE_NAME = 200;
export const MIN_PASSPHRASE_LENGTH = 12;
export const MAX_PASSPHRASE_LENGTH = 1024;
export const PROFILE_OWNER_ONLY_MESSAGE =
  "Deleting a Profile requires an Owner session.";

const hexPrefixPattern = /^[0-9A-Fa-f-]+$/u;

export function validateTaskIdPrefix(
  raw: string,
):
  | { readonly ok: true; readonly prefix: string }
  | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: "Enter at least one Task id character." };
  }
  if (trimmed.length > MAX_TASK_PREFIX) {
    return {
      ok: false,
      error: `Task id prefixes are at most ${MAX_TASK_PREFIX} characters.`,
    };
  }
  if (!hexPrefixPattern.test(trimmed)) {
    return {
      ok: false,
      error: "Task id prefixes use hex digits (0-9, a-f) and hyphens only.",
    };
  }
  return { ok: true, prefix: trimmed };
}

export function validateProfileName(
  raw: string,
  existingProfiles?: readonly Profile[],
):
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: "Enter a Profile name." };
  }
  if (trimmed.length > MAX_PROFILE_NAME) {
    return {
      ok: false,
      error: `Profile names must be at most ${MAX_PROFILE_NAME} characters.`,
    };
  }
  if (
    existingProfiles?.some(
      (profile) => profile.name.toLowerCase() === trimmed.toLowerCase(),
    )
  ) {
    return {
      ok: false,
      error: `A Profile named "${trimmed}" already exists.`,
    };
  }
  return { ok: true, name: trimmed };
}

export function validateSetupPassphrase(
  raw: string,
):
  | { readonly ok: true; readonly passphrase: string }
  | { readonly ok: false; readonly error: string } {
  if (
    raw.length < MIN_PASSPHRASE_LENGTH ||
    raw.length > MAX_PASSPHRASE_LENGTH
  ) {
    return {
      ok: false,
      error: `Owner passphrase must be between ${MIN_PASSPHRASE_LENGTH} and ${MAX_PASSPHRASE_LENGTH} characters.`,
    };
  }
  return { ok: true, passphrase: raw };
}

export function requiresTasksConfirmation(
  result:
    | Extract<ProfileOpResult<unknown>, { readonly kind: "delete_refused" }>
    | { readonly code: string }
    | undefined,
): boolean {
  if (!result) return false;
  return result.code === "profile_not_empty" || result.code === "has_tasks";
}

export function isRetryableProfileDeleteResult(
  result: Exclude<
    ProfileOpResult<unknown>,
    { readonly kind: "ok" | "aborted" }
  >,
): boolean {
  return (
    result.kind === "failed" ||
    result.kind === "offline" ||
    result.kind === "stale_scope" ||
    (result.kind === "refused" && result.status >= 500)
  );
}

export function formatLookupError(
  result: Exclude<
    ProfileOpResult<unknown>,
    { readonly kind: "ok" | "aborted" }
  >,
): string {
  switch (result.kind) {
    case "offline":
      return result.message;
    case "forbidden":
      return "This credential does not have permission to search Tasks.";
    case "stale_scope":
      return "The active session changed before Task lookup finished.";
    case "delete_refused":
    case "not_found":
    case "refused":
    case "failed":
      return result.message;
  }
}

export function formatDeleteProfileError(
  result: Exclude<
    ProfileOpResult<unknown>,
    { readonly kind: "ok" | "aborted" }
  >,
): {
  readonly message: string;
  readonly requiresTasks: boolean;
  readonly retryable: boolean;
} {
  switch (result.kind) {
    case "forbidden":
      return {
        message: PROFILE_OWNER_ONLY_MESSAGE,
        requiresTasks: false,
        retryable: false,
      };
    case "not_found":
      return {
        message: "That Profile no longer exists.",
        requiresTasks: false,
        retryable: false,
      };
    case "delete_refused":
      if (result.code === "cannot_delete_default") {
        return {
          message: "The default Profile cannot be deleted.",
          requiresTasks: false,
          retryable: false,
        };
      }
      if (result.code === "last_profile") {
        return {
          message:
            "The last remaining Profile cannot be deleted. Create another Profile first.",
          requiresTasks: false,
          retryable: false,
        };
      }
      if (result.code === "invalid_snapshot") {
        return {
          message: `Cannot delete Profile: pre-delete Snapshot failed verification (${result.message}).`,
          requiresTasks: false,
          retryable: false,
        };
      }
      return {
        message: result.message,
        requiresTasks: requiresTasksConfirmation(result),
        retryable: false,
      };
    case "offline":
      return {
        message: result.message,
        requiresTasks: false,
        retryable: true,
      };
    case "stale_scope":
      return {
        message: "The active session changed before Profile deletion finished.",
        requiresTasks: false,
        retryable: true,
      };
    case "refused":
    case "failed":
      return {
        message: result.message,
        requiresTasks: false,
        retryable: isRetryableProfileDeleteResult(result),
      };
  }
}

export function dismissDeleteProfileDialog(params: {
  readonly busy: boolean;
  readonly deleted: boolean;
  readonly event: Event | undefined;
  readonly startCancel: (
    event: Event | undefined,
  ) => ShellInteraction | undefined;
  readonly abortInFlight: () => void;
  readonly closeDialog: () => void;
}) {
  if (params.busy) return;
  const interaction = params.deleted
    ? undefined
    : params.startCancel(params.event);
  if (!params.deleted) {
    params.abortInFlight();
  }
  params.closeDialog();
  if (interaction) {
    commitLayout(interaction, "completed");
  }
}

export function resolveCreatedProfile(
  profiles: readonly Profile[],
  name: string,
  preferredId?: ProfileId,
): Profile | undefined {
  if (preferredId) {
    const byId = profiles.find((profile) => profile.id === preferredId);
    if (byId) return byId;
  }
  const normalized = name.trim();
  return profiles.find((profile) => profile.name === normalized);
}
