import { expect, it } from "@effect/vitest";
import {
  ALL_PROFILES_VALUE,
  buildTokenPayload,
  canRevokeToken,
  formatTokenScope,
  MASKED_TOKEN_PLACEHOLDER,
  MAX_TOKEN_NAME,
  maskTokenCredential,
  resolveExpiryInput,
  resolveTokenProfileName,
  shouldClearRevealedSecret,
  sortTokens,
  TOKEN_OWNER_ONLY_MESSAGE,
  tokenErrorMessage,
  tokenStatus,
  validateCustomExpiry,
  validateTokenName,
} from "./token-state.ts";

const now = Date.parse("2026-11-24T12:00:00.000Z");

it("classifies active, expired, and revoked tokens and sorts them cleanly", () => {
  const active = {
    id: "1",
    kind: "token" as const,
    name: "zeta",
    profile: null,
    scope: "read-only" as const,
    created_at: "2026-11-01T00:00:00Z" as never,
    expires_at: "2027-01-01T00:00:00Z" as never,
    revoked_at: null,
  };
  const atBoundary = {
    ...active,
    id: "2",
    name: "alpha-expired",
    expires_at: "2026-11-24T12:00:00.000Z" as never,
  };
  const revoked = {
    ...active,
    id: "3",
    name: "beta-revoked",
    revoked_at: "2026-11-10T00:00:00Z" as never,
  };
  const activeAlpha = { ...active, id: "4", name: "alpha" };

  expect(tokenStatus(active, now)).toBe("active");
  expect(tokenStatus(atBoundary, now)).toBe("expired");
  expect(tokenStatus(revoked, now)).toBe("revoked");

  expect(
    sortTokens([revoked, atBoundary, active, activeAlpha], now).map(
      (t) => t.name,
    ),
  ).toEqual(["alpha", "zeta", "alpha-expired", "beta-revoked"]);

  expect(formatTokenScope("read-only")).toBe("Read only");
  expect(formatTokenScope("read-write")).toBe("Read & write");
});

it("resolves profile names including All profiles and duplicate profile names", () => {
  const profiles = [
    { id: "work" as never, name: "Work" },
    { id: "work-2" as never, name: "Work" },
    { id: "home" as never, name: "Home" },
  ];
  expect(resolveTokenProfileName(null, profiles)).toBe("All profiles");
  expect(resolveTokenProfileName("home" as never, profiles)).toBe("Home");
  expect(resolveTokenProfileName("work-2" as never, profiles)).toBe(
    "Work (work-2)",
  );
  expect(resolveTokenProfileName("deleted" as never, profiles)).toBe("deleted");
});

it("validates token names and expiration inputs before submitting payloads", () => {
  expect(validateTokenName("   ").ok).toBe(false);
  expect(validateTokenName("a".repeat(MAX_TOKEN_NAME)).ok).toBe(true);
  expect(validateTokenName("a".repeat(MAX_TOKEN_NAME + 1)).ok).toBe(false);
  expect(validateTokenName("ci-bot", ["ci-bot"])).toEqual({
    ok: false,
    error: 'A token named "ci-bot" already exists.',
  });

  expect(validateCustomExpiry("2027-01-15T00:00:00Z", now)).toEqual({
    ok: true,
    value: "2027-01-15T00:00:00Z",
  });
  expect(validateCustomExpiry("2027-01-15T00:00:00", now).ok).toBe(false);
  expect(validateCustomExpiry("2027-02-30T00:00:00Z", now).ok).toBe(false);
  expect(validateCustomExpiry("2026-11-24T12:00:00Z", now).ok).toBe(false);
  expect(
    validateCustomExpiry(`2027-01-15T00:00:00.${"0".repeat(30)}Z`, now).ok,
  ).toBe(false);

  expect(
    resolveExpiryInput({ preset: "default", customIso: "", nowMs: now }),
  ).toEqual({
    ok: true,
    value: undefined,
  });
  expect(
    resolveExpiryInput({ preset: "7d", customIso: "", nowMs: now }),
  ).toEqual({
    ok: true,
    value: "2026-12-01T12:00:00.000Z",
  });

  expect(
    buildTokenPayload({
      name: "  deploy-bot  ",
      scope: "read-write",
      profileValue: ALL_PROFILES_VALUE,
      preset: "default",
      customIso: "",
      nowMs: now,
    }),
  ).toEqual({
    ok: true,
    payload: {
      name: "deploy-bot",
      profile: null,
      scope: "read-write",
    },
  });

  expect(
    buildTokenPayload({
      name: "work-reader",
      scope: "read-only",
      profileValue: "work",
      preset: "custom",
      customIso: "2027-03-01T00:00:00Z",
      nowMs: now,
    }),
  ).toEqual({
    ok: true,
    payload: {
      name: "work-reader",
      profile: "work",
      scope: "read-only",
      expires_at: "2027-03-01T00:00:00Z",
    },
  });
});

it("enforces revoke permissions, refusal messages, and revealed secret cleanup rules", () => {
  expect(canRevokeToken({ name: "ci", revoked_at: null }, true, false)).toBe(
    true,
  );
  expect(canRevokeToken({ name: "ci", revoked_at: null }, false, false)).toBe(
    false,
  );
  expect(canRevokeToken({ name: "ci", revoked_at: null }, true, true)).toBe(
    false,
  );
  expect(
    canRevokeToken(
      { name: "ci", revoked_at: "2026-11-24T00:00:00Z" as never },
      true,
      false,
    ),
  ).toBe(false);

  expect(
    tokenErrorMessage({ kind: "forbidden", message: "owner_required" }, "list"),
  ).toBe(TOKEN_OWNER_ONLY_MESSAGE);
  expect(
    tokenErrorMessage(
      { kind: "refused", status: 401, message: "invalid_request" },
      "issue",
    ),
  ).toContain("unique");

  expect(
    shouldClearRevealedSecret({
      previousProfileId: "work" as never,
      profileId: "home" as never,
      signingOut: false,
      revealedName: "ci",
    }),
  ).toBe(true);
  expect(
    shouldClearRevealedSecret({
      previousProfileId: "work" as never,
      profileId: "work" as never,
      signingOut: true,
      revealedName: "ci",
    }),
  ).toBe(true);
  expect(
    shouldClearRevealedSecret({
      previousProfileId: "work" as never,
      profileId: "work" as never,
      signingOut: false,
      revokedName: "ci",
      revealedName: "ci",
    }),
  ).toBe(true);
  expect(
    shouldClearRevealedSecret({
      previousProfileId: "work" as never,
      profileId: "work" as never,
      signingOut: false,
      revokedName: "other",
      revealedName: "ci",
    }),
  ).toBe(false);

  const sampleCred = `tok_${"ab12".repeat(16)}`;
  const masked = maskTokenCredential(sampleCred);
  expect(masked).toBe(MASKED_TOKEN_PLACEHOLDER);
  expect(masked).not.toContain("tok_");
  expect(masked).not.toMatch(/[0-9a-f]/iu);
});
