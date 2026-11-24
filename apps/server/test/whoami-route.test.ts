import { createSecretKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { CONTRACT_MAJOR_HEADER, type CredentialInfo } from "@todo/contract";
import { vi } from "vitest";

vi.mock("@todo/contract/openapi.json", () => ({
  default: readFileSync(
    new URL("../../../packages/contract/openapi.json", import.meta.url),
    "utf8",
  ),
}));

import { type Authority, FeedWake, type Store } from "@todo/store";
import { Effect, Schema } from "effect";
import { replayCoverage } from "../src/feed/coverage.ts";
import { createCursorCodec } from "../src/feed/cursor.ts";
import { viewClock } from "../src/feed/view-clock.ts";
import { webHandler } from "../src/http/router.ts";
import { httpSpans, traceRequest } from "../src/http/tracing.ts";

const sessionCred = "ses_valid_owner_session";
const readOnlyTokenCred = "tok_readonly_profile_token";
const revokedCred = "tok_revoked_token";
const expiredCred = "ses_expired_session";
const createdAt = "2026-11-24T00:00:00.000Z";
const expiresAt = "2026-11-25T00:00:00.000Z";

const sessionInfo: CredentialInfo = {
  id: "cred-session",
  kind: "session",
  name: null,
  profile: null,
  scope: "read-write",
  created_at: Schema.decodeUnknownSync(Schema.String)(
    createdAt,
  ) as CredentialInfo["created_at"],
  expires_at: Schema.decodeUnknownSync(Schema.String)(
    expiresAt,
  ) as CredentialInfo["expires_at"],
  revoked_at: null,
};

const tokenInfo: CredentialInfo = {
  id: "cred-token",
  kind: "token",
  name: "ci-read",
  profile: "work" as CredentialInfo["profile"],
  scope: "read-only",
  created_at: sessionInfo.created_at,
  expires_at: sessionInfo.expires_at,
  revoked_at: null,
};

async function createWhoamiHarness() {
  const spans = httpSpans();
  const authority: Pick<Authority, "whoami"> = {
    whoami(credential) {
      if (credential === sessionCred) {
        spans.observe({
          stage: "authentication",
          start_ms: 0,
          duration_ms: 0.25,
          outcome: "completed",
        });
        return { kind: "credential", credential: sessionInfo } as const;
      }
      if (credential === readOnlyTokenCred) {
        spans.observe({
          stage: "authentication",
          start_ms: 0,
          duration_ms: 0.25,
          outcome: "completed",
        });
        return { kind: "credential", credential: tokenInfo } as const;
      }
      spans.observe({
        stage: "authentication",
        start_ms: 0,
        duration_ms: 0.25,
        outcome: "refused",
      });
      if (credential === revokedCred) {
        return { kind: "auth_refused", detail: "revoked" } as const;
      }
      if (credential === expiredCred) {
        return { kind: "auth_refused", detail: "expired" } as const;
      }
      return { kind: "auth_refused", detail: "invalid_credential" } as const;
    },
  };

  const feeds = {
    signal: new AbortController().signal,
    wake: new FeedWake(),
    patch: {
      codec: createCursorCodec(createSecretKey(Buffer.alloc(32, 7))),
      coverage: replayCoverage(spans.observe),
      clock: viewClock,
      observe: spans.observe,
    },
  };

  const runtime = await Effect.runPromise(
    Effect.scoped(
      webHandler({
        authority: authority as Authority,
        store: {} as Store,
        spans,
        build: "test-build",
        feeds,
        allowedHosts: new Set(["127.0.0.1"]),
      }),
    ),
  );

  return (request: Request) => traceRequest(request, () => runtime(request));
}

describe("GET /auth/session (credentials.whoami)", () => {
  it("returns 200 CredentialInfo, no-store, contract major header, and Server-Timing for a valid Session", async () => {
    const handle = await createWhoamiHarness();
    const response = await handle(
      new Request("http://127.0.0.1:4311/auth/session", {
        method: "GET",
        headers: {
          host: "127.0.0.1:4311",
          authorization: `Bearer ${sessionCred}`,
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
    expect(response.headers.get("server-timing")).toContain("todo-auth");
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual(sessionInfo);
    expect(body).not.toHaveProperty("credential");
    expect(body).not.toHaveProperty("secret_hash");
  });

  it("returns 200 (never 403) without Server-Timing for a read-only profile-scoped Token", async () => {
    const handle = await createWhoamiHarness();
    const response = await handle(
      new Request("http://127.0.0.1:4311/auth/session", {
        method: "GET",
        headers: {
          host: "127.0.0.1:4311",
          authorization: `Bearer ${readOnlyTokenCred}`,
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
    expect(response.headers.get("server-timing")).toBeNull();
    expect(await response.json()).toEqual(tokenInfo);
  });

  it("returns 401 without Server-Timing for revoked, expired, invalid, and missing bearer credentials", async () => {
    const handle = await createWhoamiHarness();

    for (const [bearer, expectedDetail] of [
      [revokedCred, "revoked"],
      [expiredCred, "expired"],
      ["tok_unknown_credential", "invalid_credential"],
    ] as const) {
      const response = await handle(
        new Request("http://127.0.0.1:4311/auth/session", {
          method: "GET",
          headers: {
            host: "127.0.0.1:4311",
            authorization: `Bearer ${bearer}`,
          },
        }),
      );
      expect(response.status).toBe(401);
      expect(response.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
      expect(response.headers.get("server-timing")).toBeNull();
      const body = (await response.json()) as { message?: string };
      expect(body.message).toBe(expectedDetail);
    }

    const missing = await handle(
      new Request("http://127.0.0.1:4311/auth/session", {
        method: "GET",
        headers: {
          host: "127.0.0.1:4311",
        },
      }),
    );
    expect(missing.status).toBe(401);
    expect(missing.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
    expect(missing.headers.get("server-timing")).toBeNull();
  });

  it("returns 400 invalid_query when given an unknown query parameter", async () => {
    const handle = await createWhoamiHarness();
    const response = await handle(
      new Request("http://127.0.0.1:4311/auth/session?extra=1", {
        method: "GET",
        headers: {
          host: "127.0.0.1:4311",
          authorization: `Bearer ${sessionCred}`,
        },
      }),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
    expect(await response.json()).toMatchObject({ code: "invalid_query" });
  });
});
