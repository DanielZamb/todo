import { interactionBudgets } from "@todo/profiler";
import { describe, expect, it, vi } from "vitest";
import type { ProfileId } from "../session/session-profiles.ts";
import type { ShellInteraction } from "./interaction.ts";
import {
  discoveryInteraction,
  profileDeleteInteraction,
} from "./profile-lifecycle-interactions.ts";
import {
  dismissDeleteProfileDialog,
  formatDeleteProfileError,
  formatLookupError,
  MAX_PASSPHRASE_LENGTH,
  MAX_PROFILE_NAME,
  MAX_TASK_PREFIX,
  MIN_PASSPHRASE_LENGTH,
  PROFILE_OWNER_ONLY_MESSAGE,
  requiresTasksConfirmation,
  resolveCreatedProfile,
  validateProfileName,
  validateSetupPassphrase,
  validateTaskIdPrefix,
} from "./profile-lifecycle-state.ts";

describe("profile lifecycle validators", () => {
  it("validates Task id prefixes across empty, hex, hyphen, and max length boundaries", () => {
    expect(validateTaskIdPrefix("   ")).toEqual({
      ok: false,
      error: "Enter at least one Task id character.",
    });
    expect(validateTaskIdPrefix("  a1b2-C3d4  ")).toEqual({
      ok: true,
      prefix: "a1b2-C3d4",
    });
    expect(validateTaskIdPrefix("a1b2-xyz")).toEqual({
      ok: false,
      error: "Task id prefixes use hex digits (0-9, a-f) and hyphens only.",
    });
    expect(validateTaskIdPrefix("a".repeat(MAX_TASK_PREFIX)).ok).toBe(true);
    expect(validateTaskIdPrefix("a".repeat(MAX_TASK_PREFIX + 1))).toEqual({
      ok: false,
      error: `Task id prefixes are at most ${MAX_TASK_PREFIX} characters.`,
    });
  });

  it("validates Profile names across empty, max length, and case-insensitive duplicates", () => {
    const existing = [
      { id: "p-1" as ProfileId, name: "Work" },
      { id: "p-2" as ProfileId, name: "Home" },
    ];
    expect(validateProfileName("   ", existing)).toEqual({
      ok: false,
      error: "Enter a Profile name.",
    });
    expect(validateProfileName("n".repeat(MAX_PROFILE_NAME), existing).ok).toBe(
      true,
    );
    expect(
      validateProfileName("n".repeat(MAX_PROFILE_NAME + 1), existing),
    ).toEqual({
      ok: false,
      error: `Profile names must be at most ${MAX_PROFILE_NAME} characters.`,
    });
    expect(validateProfileName("  work  ", existing)).toEqual({
      ok: false,
      error: 'A Profile named "work" already exists.',
    });
    expect(validateProfileName("  Errands ", existing)).toEqual({
      ok: true,
      name: "Errands",
    });
  });

  it("validates Owner setup passphrases against length bounds", () => {
    expect(
      validateSetupPassphrase("a".repeat(MIN_PASSPHRASE_LENGTH - 1)),
    ).toEqual({
      ok: false,
      error: `Owner passphrase must be between ${MIN_PASSPHRASE_LENGTH} and ${MAX_PASSPHRASE_LENGTH} characters.`,
    });
    expect(validateSetupPassphrase("a".repeat(MIN_PASSPHRASE_LENGTH)).ok).toBe(
      true,
    );
    expect(validateSetupPassphrase("a".repeat(MAX_PASSPHRASE_LENGTH)).ok).toBe(
      true,
    );
    expect(
      validateSetupPassphrase("a".repeat(MAX_PASSPHRASE_LENGTH + 1)).ok,
    ).toBe(false);
  });
});

describe("error formatting & refusal helpers", () => {
  it("recognizes with_tasks refusal codes", () => {
    expect(requiresTasksConfirmation(undefined)).toBe(false);
    expect(requiresTasksConfirmation({ code: "profile_not_empty" })).toBe(true);
    expect(requiresTasksConfirmation({ code: "has_tasks" })).toBe(true);
    expect(requiresTasksConfirmation({ code: "last_profile" })).toBe(false);
  });

  it("formats lookup errors accurately", () => {
    expect(formatLookupError({ kind: "offline", message: "Offline." })).toBe(
      "Offline.",
    );
    expect(
      formatLookupError({ kind: "forbidden", message: "403 Forbidden" }),
    ).toBe("This credential does not have permission to search Tasks.");
    expect(formatLookupError({ kind: "stale_scope" })).toBe(
      "The active session changed before Task lookup finished.",
    );
    expect(
      formatLookupError({
        kind: "refused",
        status: 503,
        message: "Server unavailable",
      }),
    ).toBe("Server unavailable");
  });

  it("formats delete-profile errors with retryable and requiresTasks flags", () => {
    expect(
      formatDeleteProfileError({ kind: "forbidden", message: "No" }),
    ).toEqual({
      message: PROFILE_OWNER_ONLY_MESSAGE,
      requiresTasks: false,
      retryable: false,
    });
    expect(
      formatDeleteProfileError({ kind: "not_found", message: "Gone" }),
    ).toEqual({
      message: "That Profile no longer exists.",
      requiresTasks: false,
      retryable: false,
    });
    expect(
      formatDeleteProfileError({
        kind: "delete_refused",
        code: "cannot_delete_default",
        message: "Default",
        visibleTaskCount: 0,
      }),
    ).toEqual({
      message: "The default Profile cannot be deleted.",
      requiresTasks: false,
      retryable: false,
    });
    expect(
      formatDeleteProfileError({
        kind: "delete_refused",
        code: "last_profile",
        message: "Last",
        visibleTaskCount: 0,
      }),
    ).toEqual({
      message:
        "The last remaining Profile cannot be deleted. Create another Profile first.",
      requiresTasks: false,
      retryable: false,
    });
    expect(
      formatDeleteProfileError({
        kind: "delete_refused",
        code: "invalid_snapshot",
        message: "checksum mismatch",
        visibleTaskCount: 0,
      }),
    ).toEqual({
      message:
        "Cannot delete Profile: pre-delete Snapshot failed verification (checksum mismatch).",
      requiresTasks: false,
      retryable: false,
    });
    expect(
      formatDeleteProfileError({
        kind: "delete_refused",
        code: "profile_not_empty",
        message: "Profile contains 3 Tasks.",
        visibleTaskCount: 3,
      }),
    ).toEqual({
      message: "Profile contains 3 Tasks.",
      requiresTasks: true,
      retryable: false,
    });
    expect(
      formatDeleteProfileError({
        kind: "refused",
        status: 500,
        message: "Boom",
      }),
    ).toEqual({
      message: "Boom",
      requiresTasks: false,
      retryable: true,
    });
    expect(
      formatDeleteProfileError({
        kind: "refused",
        status: 409,
        message: "Conflict",
      }),
    ).toEqual({
      message: "Conflict",
      requiresTasks: false,
      retryable: false,
    });
    expect(
      formatDeleteProfileError({ kind: "offline", message: "Offline" }),
    ).toEqual({
      message: "Offline",
      requiresTasks: false,
      retryable: true,
    });
    expect(formatDeleteProfileError({ kind: "stale_scope" })).toEqual({
      message: "The active session changed before Profile deletion finished.",
      requiresTasks: false,
      retryable: true,
    });
    expect(
      formatDeleteProfileError({ kind: "failed", message: "Timeout" }),
    ).toEqual({
      message: "Timeout",
      requiresTasks: false,
      retryable: true,
    });
  });
});

describe("dismissDeleteProfileDialog & resolveCreatedProfile", () => {
  it("ignores dismissal while busy, emits cancelDeleteProfile before delete, and skips cancel on Done", () => {
    const startCancel = vi.fn(
      () =>
        ({
          resultCommitted: vi.fn(),
          end: vi.fn(),
        }) as unknown as ShellInteraction,
    );
    const abortInFlight = vi.fn();
    const closeDialog = vi.fn();

    dismissDeleteProfileDialog({
      busy: true,
      deleted: false,
      event: undefined,
      startCancel,
      abortInFlight,
      closeDialog,
    });
    expect(startCancel).not.toHaveBeenCalled();
    expect(abortInFlight).not.toHaveBeenCalled();
    expect(closeDialog).not.toHaveBeenCalled();

    dismissDeleteProfileDialog({
      busy: false,
      deleted: false,
      event: undefined,
      startCancel,
      abortInFlight,
      closeDialog,
    });
    expect(startCancel).toHaveBeenCalledTimes(1);
    expect(abortInFlight).toHaveBeenCalledTimes(1);
    expect(closeDialog).toHaveBeenCalledTimes(1);

    startCancel.mockClear();
    abortInFlight.mockClear();
    closeDialog.mockClear();

    dismissDeleteProfileDialog({
      busy: false,
      deleted: true,
      event: undefined,
      startCancel,
      abortInFlight,
      closeDialog,
    });
    expect(startCancel).not.toHaveBeenCalled();
    expect(abortInFlight).not.toHaveBeenCalled();
    expect(closeDialog).toHaveBeenCalledTimes(1);
  });

  it("resolves newly created Profile by preferred id first, then trimmed name", () => {
    const profiles = [
      { id: "p-1" as ProfileId, name: "Default" },
      { id: "p-2" as ProfileId, name: "Errands" },
    ];
    expect(
      resolveCreatedProfile(profiles, "Different", "p-2" as ProfileId),
    ).toEqual({ id: "p-2", name: "Errands" });
    expect(resolveCreatedProfile(profiles, "  Errands ")).toEqual({
      id: "p-2",
      name: "Errands",
    });
    expect(resolveCreatedProfile(profiles, "Missing")).toBeUndefined();
  });

  it("matches every I24 and I25 interaction category in @todo/profiler budgets", () => {
    for (const category of [
      ...Object.values(discoveryInteraction),
      ...Object.values(profileDeleteInteraction),
    ]) {
      const budget = interactionBudgets.find(
        (entry) =>
          entry.inventory_id === category.inventory_id &&
          entry.subtype === category.subtype,
      );
      expect(
        budget,
        `${category.inventory_id}:${category.subtype}`,
      ).toBeDefined();
    }
  });
});
