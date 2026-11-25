import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type {
  CredentialInfo,
  IssuedCredential,
  Profile,
} from "../session/session-tokens.ts";
import { TokenIssueDialog, TokenRevokeDialog } from "./token-dialogs.tsx";
import {
  resolveTokenWriteAccess,
  runTokenLoadEffect,
  TokenSettings,
} from "./token-settings.tsx";
import { ALL_PROFILES_VALUE, TOKEN_OWNER_ONLY_MESSAGE } from "./token-state.ts";

const nowMs = Date.parse("2026-11-24T12:00:00.000Z");

const profiles: readonly Profile[] = [
  { id: "work" as never, name: "Work" },
  { id: "home" as never, name: "Home" },
];

const sampleTokens: readonly CredentialInfo[] = [
  {
    id: "tok-active",
    kind: "token",
    name: "ci-reader",
    profile: null,
    scope: "read-only",
    created_at: "2026-11-01T10:00:00Z" as never,
    expires_at: "2027-02-01T10:00:00Z" as never,
    revoked_at: null,
  },
  {
    id: "tok-expired",
    kind: "token",
    name: "old-writer",
    profile: "work" as never,
    scope: "read-write",
    created_at: "2026-08-01T10:00:00Z" as never,
    expires_at: "2026-11-01T10:00:00Z" as never,
    revoked_at: null,
  },
  {
    id: "tok-revoked",
    kind: "token",
    name: "leaked-bot",
    profile: "home" as never,
    scope: "read-write",
    created_at: "2026-10-01T10:00:00Z" as never,
    expires_at: "2027-02-01T10:00:00Z" as never,
    revoked_at: "2026-11-15T12:30:00Z" as never,
  },
];

const mockSession = {
  listTokens: async () => ({ kind: "ok", value: [] }),
  issueToken: async () => ({ kind: "aborted" }),
  revokeToken: async () => ({ kind: "aborted" }),
} as unknown as DesktopSession;

const mockBridge = {
  copyText: async () => {},
} as unknown as Pick<DesktopBridge, "copyText">;

it("renders token list with Active/Expired/Revoked badges, scopes, profiles, and disabled revoke guards", () => {
  const html = renderToStaticMarkup(
    <TokenSettings
      session={mockSession}
      bridge={mockBridge}
      profiles={profiles}
      profileId={"work" as never}
      canWrite={true}
      initial={{
        status: "ready",
        tokens: sampleTokens,
        nowMs,
      }}
    />,
  );
  expect(html).toContain('data-testid="token-list"');
  expect(html).toContain("ci-reader");
  expect(html).toContain("All Profiles");
  expect(html).toContain("Read only");
  expect(html).toContain("Read &amp; write");
  expect(html).toContain("Active");
  expect(html).toContain("Expired");
  expect(html).toContain("Revoked");
  expect(html).toMatch(
    /data-testid="token-issue-open"[^>]*data-variant="outline"|data-variant="outline"[^>]*data-testid="token-issue-open"/,
  );
  expect(html).not.toMatch(
    /data-testid="token-issue-open"[^>]*data-variant="solid"|data-variant="solid"[^>]*data-testid="token-issue-open"/,
  );
  expect(html).toMatch(
    /data-status="revoked"[\s\S]*?data-testid="token-revoke-trigger"[^>]*disabled=""/,
  );
});

it("renders 403 owner-only banner and offline read-only state", () => {
  const forbiddenHtml = renderToStaticMarkup(
    <TokenSettings
      session={mockSession}
      bridge={mockBridge}
      profiles={profiles}
      profileId={"work" as never}
      canWrite={true}
      initial={{
        status: "error",
        forbidden: true,
        nowMs,
      }}
    />,
  );
  expect(forbiddenHtml).toContain('data-testid="token-owner-only"');
  expect(forbiddenHtml).toContain(TOKEN_OWNER_ONLY_MESSAGE);
  expect(forbiddenHtml).toMatch(
    /data-testid="token-issue-open"[^>]*disabled=""/,
  );
  expect(forbiddenHtml).not.toContain('data-testid="token-list"');

  const offlineHtml = renderToStaticMarkup(
    <TokenSettings
      session={mockSession}
      bridge={mockBridge}
      profiles={profiles}
      profileId={"work" as never}
      canWrite={false}
      initial={{
        status: "ready",
        tokens: [sampleTokens[0]],
        nowMs,
      }}
    />,
  );
  expect(offlineHtml).toContain("Offline (read only)");
  expect(offlineHtml).toMatch(/data-testid="token-issue-open"[^>]*disabled=""/);
});

it("renders one-time secret reveal card and hides it when signingOut is true", () => {
  const issued: IssuedCredential = {
    operation_position: { generation: "initial", seq: 1 },
    id: "tok-new",
    kind: "token",
    name: "release-bot",
    profile: "work" as never,
    scope: "read-write",
    created_at: "2026-11-24T12:00:00Z" as never,
    expires_at: "2027-02-22T12:00:00Z" as never,
    revoked_at: null,
    credential: "tok_secret_value_12345",
  };

  const revealHtml = renderToStaticMarkup(
    <TokenSettings
      session={mockSession}
      bridge={mockBridge}
      profiles={profiles}
      profileId={"work" as never}
      canWrite={true}
      initial={{
        status: "ready",
        tokens: sampleTokens,
        revealed: issued,
        nowMs,
      }}
    />,
  );
  expect(revealHtml).toContain('data-testid="token-reveal-card"');
  expect(revealHtml).toContain('data-testid="token-reveal-switch"');
  expect(revealHtml).toContain('aria-label="Reveal token"');
  expect(revealHtml).toContain('data-masked="true"');
  expect(revealHtml).toContain('data-agent-hidden=""');
  expect(revealHtml).not.toContain("tok_secret_value_12345");
  expect(revealHtml).toContain("It will not be shown again");
  expect(revealHtml).toContain('data-testid="token-copy-secret"');
  expect(revealHtml).toContain('data-testid="token-reveal-dismiss"');

  const signingOutHtml = renderToStaticMarkup(
    <TokenSettings
      session={mockSession}
      bridge={mockBridge}
      profiles={profiles}
      profileId={"work" as never}
      canWrite={true}
      signingOut={true}
      initial={{
        status: "ready",
        tokens: sampleTokens,
        revealed: issued,
        nowMs,
      }}
    />,
  );
  expect(signingOutHtml).not.toContain('data-testid="token-reveal-card"');
  expect(signingOutHtml).not.toContain("tok_secret_value_12345");
});

it("renders TokenIssueDialog and TokenRevokeDialog with disabled write guards", () => {
  const issueHtml = renderToStaticMarkup(
    <TokenIssueDialog
      open={true}
      profiles={profiles}
      name="ci-bot"
      scope="read-only"
      profileValue={ALL_PROFILES_VALUE}
      preset="custom"
      customIso="2027-01-15T00:00:00Z"
      busy={false}
      canWrite={false}
      error="Enter a token name."
      onNameChange={() => {}}
      onScopeChange={() => {}}
      onProfileChange={() => {}}
      onPresetChange={() => {}}
      onCustomIsoChange={() => {}}
      onSubmit={() => {}}
      onCancel={() => {}}
    />,
  );
  expect(issueHtml).toContain('data-testid="token-issue-dialog"');
  expect(issueHtml).toContain('data-testid="token-scope-select"');
  expect(issueHtml).toContain('data-testid="token-profile-select"');
  expect(issueHtml).toContain('data-testid="token-expiry-select"');
  expect(issueHtml).toContain('data-slot="select-trigger"');
  expect(issueHtml).not.toContain("<select");
  expect(issueHtml).toContain("All Profiles");
  expect(issueHtml).toContain('class="token-form-body"');
  expect(issueHtml).toContain('class="token-dialog-footer"');
  expect(issueHtml).toContain('data-testid="token-expiry-custom-input"');
  expect(issueHtml).toContain("Enter a token name.");
  expect(issueHtml).toMatch(/data-testid="token-issue-submit"[^>]*disabled=""/);

  const revokeHtml = renderToStaticMarkup(
    <TokenRevokeDialog
      target={sampleTokens[0]}
      busy={false}
      canWrite={false}
      error="Could not revoke token."
      onConfirm={() => {}}
      onCancel={() => {}}
    />,
  );
  expect(revokeHtml).toContain('data-testid="token-revoke-dialog"');
  expect(revokeHtml).toContain("ci-reader");
  expect(revokeHtml).toContain("Could not revoke token.");
  expect(revokeHtml).toMatch(
    /data-testid="token-revoke-confirm"[^>]*disabled=""/,
  );
});

it("does not stick on Loading when mounted offline without initial state and preserves revealed secret across offline transitions", () => {
  const mountedOfflineHtml = renderToStaticMarkup(
    <TokenSettings
      session={mockSession}
      bridge={mockBridge}
      profiles={profiles}
      profileId={"work" as never}
      canWrite={false}
    />,
  );
  expect(mountedOfflineHtml).not.toContain("Loading Access Tokens…");
  expect(mountedOfflineHtml).toContain("Offline (read only)");
  expect(mountedOfflineHtml).toContain('data-testid="token-empty"');

  const signals: AbortSignal[] = [];
  let clearLoadingCalls = 0;
  const cleanupOnline = runTokenLoadEffect({
    hasInitial: false,
    canWrite: true,
    loadTokens: (signal) => signals.push(signal),
    clearLoading: () => {
      clearLoadingCalls += 1;
    },
  });
  expect(signals).toHaveLength(1);
  expect(signals[0]?.aborted).toBe(false);
  expect(clearLoadingCalls).toBe(0);

  cleanupOnline();
  expect(signals[0]?.aborted).toBe(true);

  const cleanupOffline = runTokenLoadEffect({
    hasInitial: false,
    canWrite: false,
    loadTokens: (signal) => signals.push(signal),
    clearLoading: () => {
      clearLoadingCalls += 1;
    },
  });
  expect(signals).toHaveLength(1);
  expect(clearLoadingCalls).toBe(1);
  cleanupOffline();

  const issued: IssuedCredential = {
    operation_position: { generation: "initial", seq: 2 },
    id: "tok-offline-keep",
    kind: "token",
    name: "offline-safe-bot",
    profile: "work" as never,
    scope: "read-only",
    created_at: "2026-11-24T12:00:00Z" as never,
    expires_at: "2027-02-22T12:00:00Z" as never,
    revoked_at: null,
    credential: "tok_secret_preserved_offline",
  };
  const revealedOfflineHtml = renderToStaticMarkup(
    <TokenSettings
      session={mockSession}
      bridge={mockBridge}
      profiles={profiles}
      profileId={"work" as never}
      canWrite={false}
      initial={{
        status: "ready",
        tokens: sampleTokens,
        revealed: issued,
        nowMs,
      }}
    />,
  );
  expect(revealedOfflineHtml).toContain('data-testid="token-reveal-card"');
  expect(revealedOfflineHtml).toContain('data-masked="true"');
  expect(revealedOfflineHtml).not.toContain("tok_secret_preserved_offline");
});

it("immediately renders offline read-only banner and disables mutations when cached-online transitions offline", () => {
  expect(
    resolveTokenWriteAccess({ canWrite: true, offlineDetected: false }),
  ).toEqual({ offline: false, effectiveCanWrite: true });
  expect(
    resolveTokenWriteAccess({ canWrite: false, offlineDetected: false }),
  ).toEqual({ offline: true, effectiveCanWrite: false });
  expect(
    resolveTokenWriteAccess({ canWrite: true, offlineDetected: true }),
  ).toEqual({ offline: true, effectiveCanWrite: false });

  const onlineCachedHtml = renderToStaticMarkup(
    <TokenSettings
      session={mockSession}
      bridge={mockBridge}
      profiles={profiles}
      profileId={"work" as never}
      canWrite={true}
      initial={{
        status: "ready",
        tokens: sampleTokens,
        nowMs,
      }}
    />,
  );
  expect(onlineCachedHtml).not.toContain('data-testid="token-offline-banner"');
  expect(onlineCachedHtml).not.toMatch(
    /data-testid="token-refresh"[^>]*disabled=""/,
  );

  const transitionedOfflineHtml = renderToStaticMarkup(
    <TokenSettings
      session={mockSession}
      bridge={mockBridge}
      profiles={profiles}
      profileId={"work" as never}
      canWrite={false}
      initial={{
        status: "ready",
        tokens: sampleTokens,
        nowMs,
      }}
    />,
  );
  expect(transitionedOfflineHtml).toContain(
    'data-testid="token-offline-banner"',
  );
  expect(transitionedOfflineHtml).toContain("Offline (read only)");
  expect(transitionedOfflineHtml).toContain("ci-reader");
  expect(transitionedOfflineHtml).toMatch(
    /data-testid="token-refresh"[^>]*disabled=""/,
  );
  expect(transitionedOfflineHtml).toMatch(
    /data-testid="token-issue-open"[^>]*disabled=""/,
  );
  expect(transitionedOfflineHtml).toMatch(
    /data-status="active"[\s\S]*?data-testid="token-revoke-trigger"[^>]*disabled=""/,
  );

  const offlineDetectedHtml = renderToStaticMarkup(
    <TokenSettings
      session={mockSession}
      bridge={mockBridge}
      profiles={profiles}
      profileId={"work" as never}
      canWrite={true}
      initial={{
        status: "ready",
        tokens: sampleTokens,
        offlineDetected: true,
        nowMs,
      }}
    />,
  );
  expect(offlineDetectedHtml).toContain('data-testid="token-offline-banner"');
  expect(offlineDetectedHtml).toMatch(
    /data-testid="token-issue-open"[^>]*disabled=""/,
  );
});

const loadTokenCss = async () => {
  const url = new URL("./token-settings.css", import.meta.url);
  const mod = (
    globalThis as {
      readonly process?: {
        readonly getBuiltinModule?: (id: string) => {
          readFileSync(u: URL, enc: "utf8"): string;
        };
      };
    }
  ).process?.getBuiltinModule?.("node:fs");
  return mod ? mod.readFileSync(url, "utf8") : (await fetch(url)).text();
};

it("resets top margin on alert-dialog and dialog descriptions inside token-form-body", async () => {
  const css = await loadTokenCss();
  expect(css).toMatch(
    /\.token-form-body[\s\S]*?\[data-slot="alert-dialog-description"\][\s\S]*?margin-block-start:\s*0;/u,
  );
  expect(css).toMatch(
    /\.token-form-body[\s\S]*?\[data-slot="dialog-description"\][\s\S]*?margin-block-start:\s*0;/u,
  );
});
