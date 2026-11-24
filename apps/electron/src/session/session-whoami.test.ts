import { expect, it } from "@effect/vitest";
import { ClientFailure, createClient, HttpRefusal } from "@todo/client-core";
import {
  CONTRACT_MAJOR,
  CONTRACT_MAJOR_HEADER,
  exitStatus,
} from "@todo/contract";
import { createAdminScopeStore } from "./session-diagnostics.ts";
import {
  type CredentialInfo,
  classifyWhoamiFailure,
  createWhoamiBridge,
  runFencedWhoami,
  type WhoamiContext,
  type WhoamiScope,
  whoamiCall,
} from "./session-whoami.ts";

const sessionInfo: CredentialInfo = {
  id: "cred-session-1",
  kind: "session",
  name: null,
  profile: null,
  scope: "read-write",
  created_at: "2026-11-24T00:00:00Z" as never,
  expires_at: "2027-11-24T00:00:00Z" as never,
  revoked_at: null,
};

const readOnlyTokenInfo: CredentialInfo = {
  id: "cred-token-1",
  kind: "token",
  name: "ci-reader",
  profile: "work" as never,
  scope: "read-only",
  created_at: "2026-11-24T01:00:00Z" as never,
  expires_at: "2026-12-24T01:00:00Z" as never,
  revoked_at: null,
};

const sharedScope = {
  request: async () => ({ body: sessionInfo }),
  commit: (fn: () => void) => fn(),
} as unknown as WhoamiScope;

const sharedConnection = {
  id: "conn-1",
  admin: { setScope: () => sharedScope, signOut() {} },
} as never;

function makeContext(
  overrides: Partial<WhoamiContext> & {
    readonly canWrite?: boolean;
    readonly connectionError?: string;
    readonly reconnecting?: boolean;
    readonly signingOut?: boolean;
    readonly viewKind?: "profile" | "signedOut";
    readonly matches?: boolean;
  } = {},
): WhoamiContext {
  const scope = overrides.scope ?? sharedScope;
  const connection =
    "connection" in overrides ? overrides.connection : sharedConnection;
  const view =
    overrides.viewKind === "signedOut"
      ? ({
          kind: "signedOut",
          signingOut: overrides.signingOut ?? false,
        } as unknown as WhoamiContext["view"])
      : ({
          kind: "profile",
          snapshot: { profile_id: "work" },
          profiles: [],
          reconnecting: overrides.reconnecting ?? false,
          signingOut: overrides.signingOut ?? false,
          ...(overrides.connectionError !== undefined
            ? { connectionError: overrides.connectionError }
            : {}),
          pending: [],
          canWrite: overrides.canWrite ?? true,
        } as unknown as WhoamiContext["view"]);
  return {
    view,
    scope,
    credential:
      "credential" in overrides ? overrides.credential : "ses_owner_secret",
    connection,
    accessVersion: overrides.accessVersion ?? 1,
    matchesScope: overrides.matchesScope ?? (() => overrides.matches ?? true),
  };
}

it("decodes GET /auth/session WithHeaders through in-memory createClient for sessions and read-only tokens, and handles 401", async () => {
  const requests: Array<{
    readonly method: string;
    readonly path: string;
    readonly auth: string | null;
  }> = [];

  const admin = createClient({
    baseUrl: "http://127.0.0.1:4311",
    http: async (request) => {
      const url = new URL(request.url);
      requests.push({
        method: request.method,
        path: url.pathname,
        auth: request.headers.get("authorization"),
      });
      const auth = request.headers.get("authorization");
      if (auth === "Bearer ses_valid") {
        return new Response(JSON.stringify(sessionInfo), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "cache-control": "no-store",
            [CONTRACT_MAJOR_HEADER]: String(CONTRACT_MAJOR),
          },
        });
      }
      if (auth === "Bearer tok_readonly") {
        return new Response(JSON.stringify(readOnlyTokenInfo), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "cache-control": "no-store",
            [CONTRACT_MAJOR_HEADER]: String(CONTRACT_MAJOR),
          },
        });
      }
      if (auth === "Bearer ses_missing_no_store") {
        return new Response(JSON.stringify(sessionInfo), {
          status: 200,
          headers: {
            "content-type": "application/json",
            [CONTRACT_MAJOR_HEADER]: String(CONTRACT_MAJOR),
          },
        });
      }
      return new Response(
        JSON.stringify({
          _tag: "Unauthorized",
          message: "revoked",
          ...exitStatus(3),
        }),
        {
          status: 401,
          headers: {
            "content-type": "application/json",
            [CONTRACT_MAJOR_HEADER]: String(CONTRACT_MAJOR),
          },
        },
      );
    },
  });

  const adminScope = createAdminScopeStore();
  const connection = {
    endpoint: { origin: "http://127.0.0.1:4311" },
    admin,
  } as never;
  let credential: string | undefined = "ses_valid";
  let accessVersion = 1;
  let rejectedCalls = 0;

  const bridge = createWhoamiBridge({
    getState: () => ({
      view: {
        kind: "profile",
        snapshot: { profile_id: "work" } as never,
        profiles: [],
        reconnecting: false,
        pending: [],
        canWrite: true,
      },
      connection,
      credential,
      accessVersion,
    }),
    adminScope,
    onCredentialRejected: () => {
      rejectedCalls += 1;
    },
  });

  const sessionRes = await bridge.readWhoami();
  expect(sessionRes).toEqual({ kind: "ok", credential: sessionInfo });
  expect(requests[0]).toEqual({
    method: "GET",
    path: "/auth/session",
    auth: "Bearer ses_valid",
  });

  // Read-only profile-scoped token returns 200 (never 403).
  credential = "tok_readonly";
  accessVersion += 1;
  const tokenRes = await bridge.readWhoami();
  expect(tokenRes).toEqual({ kind: "ok", credential: readOnlyTokenInfo });
  expect(rejectedCalls).toBe(0);

  // Missing cache-control: no-store fails WithHeaders contract decoding cleanly.
  credential = "ses_missing_no_store";
  accessVersion += 1;
  const missingHeaderRes = await bridge.readWhoami();
  expect(missingHeaderRes.kind).toBe("failed");
  expect(rejectedCalls).toBe(0);

  // 401 triggers onCredentialRejected when scope remained current.
  credential = "tok_revoked";
  accessVersion += 1;
  const revokedRes = await bridge.readWhoami();
  expect(revokedRes).toEqual({ kind: "stale_scope" });
  expect(rejectedCalls).toBe(1);
});

it("fences pre-request and post-request state transitions, aborts, and commit rejections", async () => {
  let invoked = 0;
  const invoke = async () => {
    invoked += 1;
    return sessionInfo;
  };

  expect(
    await runFencedWhoami(() => makeContext({ canWrite: false }), invoke),
  ).toEqual({
    kind: "offline",
    message: "Offline: reconnect to inspect session and credential status.",
  });
  expect(
    await runFencedWhoami(
      () => makeContext({ connectionError: "Server offline" }),
      invoke,
    ),
  ).toEqual({
    kind: "offline",
    message: "Offline: reconnect to inspect session and credential status.",
  });
  expect(
    await runFencedWhoami(() => makeContext({ reconnecting: true }), invoke),
  ).toEqual({ kind: "stale_scope" });
  expect(
    await runFencedWhoami(() => makeContext({ signingOut: true }), invoke),
  ).toEqual({ kind: "stale_scope" });
  expect(
    await runFencedWhoami(() => makeContext({ credential: undefined }), invoke),
  ).toEqual({ kind: "stale_scope" });

  const preAborted = new AbortController();
  preAborted.abort();
  expect(
    await runFencedWhoami(() => makeContext(), invoke, {
      options: { signal: preAborted.signal },
    }),
  ).toEqual({ kind: "aborted" });
  expect(invoked).toBe(0);

  // Mid-flight accessVersion bump -> stale_scope without committing.
  let ctx = makeContext();
  expect(
    await runFencedWhoami(
      () => ctx,
      async () => {
        ctx = makeContext({ accessVersion: 2 });
        return sessionInfo;
      },
    ),
  ).toEqual({ kind: "stale_scope" });

  // Mid-flight matchesScope false -> stale_scope.
  ctx = makeContext();
  expect(
    await runFencedWhoami(
      () => ctx,
      async () => {
        ctx = makeContext({ matches: false });
        return sessionInfo;
      },
    ),
  ).toEqual({ kind: "stale_scope" });

  // Aborted mid-flight -> aborted.
  const midAborted = new AbortController();
  expect(
    await runFencedWhoami(
      () => makeContext(),
      async () => {
        midAborted.abort();
        return sessionInfo;
      },
      { options: { signal: midAborted.signal } },
    ),
  ).toEqual({ kind: "aborted" });

  // Dropped scope.commit -> stale_scope.
  const uncommittedScope = {
    request: async () => ({ body: sessionInfo }),
    commit: () => {},
  } as unknown as WhoamiScope;
  expect(
    await runFencedWhoami(
      () => makeContext({ scope: uncommittedScope }),
      async () => sessionInfo,
    ),
  ).toEqual({ kind: "stale_scope" });

  // 401 failure when scope already rotated does not invoke onCredentialRejected.
  let staleCtx = makeContext();
  let rejectedOnStale = 0;
  expect(
    await runFencedWhoami(
      () => staleCtx,
      async () => {
        staleCtx = makeContext({ accessVersion: 9 });
        throw new HttpRefusal(401, {
          _tag: "Unauthorized",
          message: "expired",
        });
      },
      {
        onCredentialRejected: () => {
          rejectedOnStale += 1;
        },
      },
    ),
  ).toEqual({ kind: "stale_scope" });
  expect(rejectedOnStale).toBe(0);
});

it("classifies whoami failures and calls api.credentials.whoami() via whoamiCall", () => {
  expect(
    classifyWhoamiFailure(
      new HttpRefusal(401, { _tag: "Unauthorized", message: "revoked" }),
    ),
  ).toEqual({ authRejected: true, result: { kind: "stale_scope" } });
  expect(
    classifyWhoamiFailure(
      new HttpRefusal(500, { _tag: "InternalError", message: "db error" }),
    ),
  ).toEqual({
    authRejected: false,
    result: { kind: "refused", status: 500, message: "db error" },
  });
  expect(
    classifyWhoamiFailure(
      new ClientFailure({ code: "server_required", exitCode: 1 }, "offline"),
    ),
  ).toEqual({
    authRejected: false,
    result: { kind: "offline", message: "offline" },
  });
  expect(
    classifyWhoamiFailure(
      new ClientFailure({ code: "stale_scope", exitCode: 1 }, "stale"),
    ),
  ).toEqual({
    authRejected: false,
    result: { kind: "stale_scope" },
  });
  expect(
    classifyWhoamiFailure(
      new ClientFailure({ code: "cancelled", exitCode: 1 }, "aborted"),
    ),
  ).toEqual({
    authRejected: false,
    result: { kind: "aborted" },
  });

  let called = 0;
  const fakeApi = {
    credentials: {
      whoami() {
        called += 1;
        return "whoami-effect";
      },
    },
  };
  expect(whoamiCall(fakeApi as never)).toBe("whoami-effect" as never);
  expect(called).toBe(1);
});
