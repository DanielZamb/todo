import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopSession } from "../App.tsx";
import type { Profile } from "../session/session-tokens.ts";
import type {
  CredentialInfo,
  WhoamiResult,
} from "../session/session-whoami.ts";
import { SessionStatusSection } from "./session-status.tsx";
import { createSessionStatusController } from "./session-status-state.ts";

const nowMs = Date.parse("2026-11-24T12:00:00.000Z");

const profiles: readonly Profile[] = [
  { id: "work" as never, name: "Work" },
  { id: "home" as never, name: "Home" },
];

const ownerSession: CredentialInfo = {
  id: "ses-active-id",
  kind: "session",
  name: null,
  profile: null,
  scope: "read-write",
  created_at: "2026-11-24T10:00:00Z" as never,
  expires_at: "2026-11-25T10:00:00Z" as never,
  revoked_at: null,
};

const revokedToken: CredentialInfo = {
  id: "tok-revoked-id",
  kind: "token",
  name: "ci-deploy",
  profile: "work" as never,
  scope: "read-only",
  created_at: "2026-11-01T08:00:00Z" as never,
  expires_at: "2027-01-01T08:00:00Z" as never,
  revoked_at: "2026-11-20T09:15:00Z" as never,
};

const mockSession = {
  readWhoami: async () => ({ kind: "ok", credential: ownerSession }),
} as unknown as DesktopSession;

it("renders active Owner session metadata without exposing any raw credential string", () => {
  const html = renderToStaticMarkup(
    <SessionStatusSection
      session={mockSession}
      profiles={profiles}
      canWrite={true}
      reconnecting={false}
      initial={{ status: "ready", credential: ownerSession }}
      nowMs={nowMs}
    />,
  );
  expect(html).toContain('data-testid="session-status-section"');
  expect(html).toContain("Current Session");
  expect(html).toContain("Interactive session");
  expect(html).toContain("Active");
  expect(html).toContain("Owner session");
  expect(html).toContain("Read &amp; write");
  expect(html).toContain("All profiles");
  expect(html).toContain('data-testid="session-status-id"');
  expect(html).toContain("ses-active-id");
  expect(html).toContain('data-testid="session-status-copy-id"');
  expect(html).toContain('aria-label="Copy session ID"');
  expect(html).not.toContain("shell-control");
  expect(html).toContain("Not revoked");
  expect(html).not.toMatch(/ses_owner|tok_/u);
  expect(html).not.toMatch(/disabled=""/u);
});

it("renders read-only revoked Access Token metadata, offline state, loading state, and error state", () => {
  const revokedHtml = renderToStaticMarkup(
    <SessionStatusSection
      session={mockSession}
      profiles={profiles}
      canWrite={true}
      reconnecting={false}
      initial={{ status: "ready", credential: revokedToken }}
      nowMs={nowMs}
    />,
  );
  expect(revokedHtml).toContain("ci-deploy");
  expect(revokedHtml).toContain("Revoked");
  expect(revokedHtml).toContain("Access token");
  expect(revokedHtml).toContain("Read only");
  expect(revokedHtml).toContain("Work");
  expect(revokedHtml).toContain("tok-revoked-id");
  expect(revokedHtml).not.toContain("Not revoked");

  const offlineHtml = renderToStaticMarkup(
    <SessionStatusSection
      session={mockSession}
      profiles={profiles}
      canWrite={false}
      reconnecting={false}
      initial={{
        status: "offline",
        error:
          "Offline (read only): reconnect to inspect active credential status.",
      }}
      nowMs={nowMs}
    />,
  );
  expect(offlineHtml).toContain('data-testid="session-status-offline"');
  expect(offlineHtml).toContain('data-testid="session-status-refresh"');
  expect(offlineHtml).toContain('disabled=""');
  expect(offlineHtml).not.toContain("Inspecting current credential");

  const errorHtml = renderToStaticMarkup(
    <SessionStatusSection
      session={mockSession}
      profiles={profiles}
      canWrite={true}
      reconnecting={false}
      initial={{ status: "error", error: "Server unavailable" }}
      nowMs={nowMs}
    />,
  );
  expect(errorHtml).toContain('data-testid="session-status-error"');
  expect(errorHtml).toContain("Server unavailable");

  // SSR / initial-paint offline without explicit initial still renders offline banner and disables Refresh.
  const initialOfflineHtml = renderToStaticMarkup(
    <SessionStatusSection
      session={mockSession}
      profiles={profiles}
      canWrite={false}
      reconnecting={false}
      nowMs={nowMs}
    />,
  );
  expect(initialOfflineHtml).toContain('data-testid="session-status-offline"');
  expect(initialOfflineHtml).toContain(
    "Offline (read only): reconnect to inspect active credential status.",
  );
  expect(initialOfflineHtml).toContain('disabled=""');
});

it("recovers across React StrictMode simulated unmount/remount cycles", async () => {
  const resolvers: Array<{
    readonly resolve: (res: WhoamiResult) => void;
    readonly signal: AbortSignal | undefined;
  }> = [];

  const controller = createSessionStatusController({
    readWhoami: (options) =>
      new Promise<WhoamiResult>((resolve) => {
        resolvers.push({ resolve, signal: options?.signal });
      }),
  });

  // Mount 1: effect starts initial inspection.
  controller.setBlocked(undefined);
  expect(controller.getState().status).toBe("loading");
  expect(controller.getState().refreshing).toBe(true);
  expect(resolvers).toHaveLength(1);

  // StrictMode simulated unmount: aborts request #1 and resets loading/refreshing state.
  controller.dispose();
  expect(resolvers[0]?.signal?.aborted).toBe(true);
  expect(controller.getState().status).toBe("idle");
  expect(controller.getState().refreshing).toBe(false);

  // StrictMode simulated remount: re-subscribes and starts request #2.
  let notifications = 0;
  const unsub = controller.subscribe(() => {
    notifications += 1;
  });
  controller.setBlocked(undefined);
  expect(resolvers).toHaveLength(2);
  expect(controller.getState().status).toBe("loading");
  expect(controller.getState().refreshing).toBe(true);

  // Late failure from request #1 is ignored cleanly.
  resolvers[0]?.resolve({ kind: "failed", message: "aborted first mount" });
  await Promise.resolve();
  expect(controller.getState().status).toBe("loading");
  expect(controller.getState().error).toBeUndefined();

  // Request #2 completes cleanly and notifies subscriber.
  resolvers[1]?.resolve({ kind: "ok", credential: ownerSession });
  await Promise.resolve();
  await Promise.resolve();
  expect(controller.getState()).toEqual({
    status: "ready",
    credential: ownerSession,
    refreshing: false,
  });
  expect(notifications).toBeGreaterThan(0);

  // Subsequent manual refresh works cleanly (controller is not bricked).
  const third = controller.refresh();
  expect(resolvers).toHaveLength(3);
  resolvers[2]?.resolve({ kind: "ok", credential: revokedToken });
  await third;
  expect(controller.getState().credential).toEqual(revokedToken);
  unsub();
});

it("enforces monotonic generation fencing, signal aborts, offline pauses, and dispose cleanup", async () => {
  const resolvers: Array<{
    readonly resolve: (res: WhoamiResult) => void;
    readonly signal: AbortSignal | undefined;
  }> = [];

  const controller = createSessionStatusController({
    readWhoami: (options) =>
      new Promise<WhoamiResult>((resolve) => {
        resolvers.push({ resolve, signal: options?.signal });
      }),
  });

  // Auto-loads when unblocked from initial mount.
  controller.setBlocked(undefined);
  expect(controller.getState().status).toBe("loading");
  expect(controller.getState().refreshing).toBe(true);
  expect(resolvers).toHaveLength(1);

  // Triggering a second refresh aborts the first in-flight request.
  const second = controller.refresh();
  expect(resolvers[0]?.signal?.aborted).toBe(true);
  expect(resolvers).toHaveLength(2);
  expect(resolvers[1]?.signal?.aborted).toBe(false);

  // Older completion resolving out-of-order with an error is ignored cleanly.
  resolvers[0]?.resolve({ kind: "failed", message: "stale error" });
  await Promise.resolve();
  expect(controller.getState().status).toBe("loading");
  expect(controller.getState().error).toBeUndefined();

  // Newer completion settles the state.
  resolvers[1]?.resolve({ kind: "ok", credential: ownerSession });
  await second;
  expect(controller.getState()).toEqual({
    status: "ready",
    credential: ownerSession,
    refreshing: false,
  });

  // Blocking offline aborts any new in-flight call and shows offline state while preserving last credential.
  const third = controller.refresh();
  expect(resolvers).toHaveLength(3);
  controller.setBlocked(
    "Offline (read only): reconnect to inspect active credential status.",
  );
  expect(resolvers[2]?.signal?.aborted).toBe(true);
  expect(controller.getState().status).toBe("offline");
  expect(controller.getState().credential).toEqual(ownerSession);
  expect(controller.getState().refreshing).toBe(false);
  resolvers[2]?.resolve({ kind: "aborted" });
  await third;

  // Unblocking after offline reloads cleanly.
  controller.setBlocked(undefined);
  expect(resolvers).toHaveLength(4);
  controller.dispose();
  expect(resolvers[3]?.signal?.aborted).toBe(true);
  resolvers[3]?.resolve({ kind: "ok", credential: revokedToken });
  await Promise.resolve();
  expect(controller.getState().credential).toEqual(ownerSession);
});
