import { expect, it } from "@effect/vitest";
import { ClientFailure, HttpRefusal } from "@todo/client-core";
import {
  type AdminScopeState,
  classifyTokenFailure,
  createTokenBridge,
  issueTokenCall,
  listTokensCall,
  revokeTokenCall,
  runFencedTokenOp,
  type TokenOpContext,
} from "./session-tokens.ts";

const conn1 = {
  id: 1,
  admin: {
    setScope: (arg: unknown) => ({ arg, scopeId: 1 }),
  },
} as never;

const conn2 = {
  id: 2,
  admin: {
    setScope: (arg: unknown) => ({ arg, scopeId: 2 }),
  },
} as never;

function makeContext(
  overrides: Partial<TokenOpContext> & {
    readonly canWrite?: boolean;
    readonly reconnecting?: boolean;
    readonly signingOut?: boolean;
    readonly viewKind?: "profile" | "signedOut";
  } = {},
): TokenOpContext {
  const view =
    overrides.viewKind === "signedOut"
      ? ({
          kind: "signedOut",
          signingOut: overrides.signingOut ?? false,
        } as unknown as TokenOpContext["view"])
      : ({
          kind: "profile",
          snapshot: { profile_id: "work" },
          profiles: [],
          reconnecting: overrides.reconnecting ?? false,
          signingOut: overrides.signingOut ?? false,
          pending: [],
          canWrite: overrides.canWrite ?? true,
        } as unknown as TokenOpContext["view"]);
  return {
    view,
    scope:
      overrides.scope ??
      ({
        request: async () => [],
      } as never),
    credential:
      "credential" in overrides ? overrides.credential : "ses_owner_secret",
    connection: overrides.connection ?? conn1,
    accessVersion: overrides.accessVersion ?? 1,
  };
}

it("fences pre-request offline, reconnecting, signingOut, missing credential, and abort states", async () => {
  let invoked = 0;
  const invoke = async () => {
    invoked += 1;
    return [];
  };

  expect(
    await runFencedTokenOp(() => makeContext({ canWrite: false }), invoke),
  ).toEqual({
    kind: "offline",
    message: "Offline (read only): reconnect to manage Access Tokens.",
  });

  expect(
    await runFencedTokenOp(() => makeContext({ reconnecting: true }), invoke),
  ).toEqual({ kind: "stale_scope" });

  expect(
    await runFencedTokenOp(() => makeContext({ signingOut: true }), invoke),
  ).toEqual({ kind: "stale_scope" });

  expect(
    await runFencedTokenOp(
      () => makeContext({ credential: undefined }),
      invoke,
    ),
  ).toEqual({ kind: "stale_scope" });

  const aborted = new AbortController();
  aborted.abort();
  expect(
    await runFencedTokenOp(() => makeContext(), invoke, {
      options: { signal: aborted.signal },
    }),
  ).toEqual({ kind: "aborted" });

  expect(invoked).toBe(0);
});

it("fences post-request accessVersion, connection, credential, reconnecting, and abort transitions", async () => {
  let ctx = makeContext();
  expect(
    await runFencedTokenOp(
      () => ctx,
      async () => {
        ctx = makeContext({ accessVersion: 2 });
        return [];
      },
    ),
  ).toEqual({ kind: "stale_scope" });

  ctx = makeContext();
  expect(
    await runFencedTokenOp(
      () => ctx,
      async () => {
        ctx = makeContext({ connection: conn2 });
        return [];
      },
    ),
  ).toEqual({ kind: "stale_scope" });

  ctx = makeContext();
  expect(
    await runFencedTokenOp(
      () => ctx,
      async () => {
        ctx = makeContext({ credential: "ses_other" });
        return [];
      },
    ),
  ).toEqual({ kind: "stale_scope" });

  ctx = makeContext();
  expect(
    await runFencedTokenOp(
      () => ctx,
      async () => {
        ctx = makeContext({ reconnecting: true });
        return [];
      },
    ),
  ).toEqual({ kind: "stale_scope" });

  const ac = new AbortController();
  expect(
    await runFencedTokenOp(
      () => makeContext(),
      async () => {
        ac.abort();
        return [];
      },
      { options: { signal: ac.signal } },
    ),
  ).toEqual({ kind: "aborted" });
});

it("distinguishes 401 invalid_request from genuine credential rejection, plus 403/404/422", async () => {
  expect(
    classifyTokenFailure(
      new HttpRefusal(401, {
        _tag: "Unauthorized",
        message: "invalid_request",
      }),
    ),
  ).toEqual({
    authRejected: false,
    result: { kind: "refused", status: 401, message: "invalid_request" },
  });

  expect(
    classifyTokenFailure(
      new HttpRefusal(401, {
        _tag: "Unauthorized",
        message: "invalid_credential",
      }),
    ),
  ).toEqual({
    authRejected: true,
    result: { kind: "stale_scope" },
  });

  expect(
    classifyTokenFailure(
      new HttpRefusal(403, { _tag: "Forbidden", message: "owner_required" }),
    ),
  ).toEqual({
    authRejected: false,
    result: { kind: "forbidden", message: "owner_required" },
  });

  expect(
    classifyTokenFailure(
      new HttpRefusal(404, { _tag: "NotFound", message: "Missing token" }),
    ),
  ).toEqual({
    authRejected: false,
    result: { kind: "not_found", message: "Missing token" },
  });

  let rejectedCalls = 0;
  expect(
    await runFencedTokenOp(
      () => makeContext(),
      async () => {
        throw new HttpRefusal(401, {
          _tag: "Unauthorized",
          message: "invalid_request",
        });
      },
      {
        onCredentialRejected: () => {
          rejectedCalls += 1;
        },
      },
    ),
  ).toEqual({ kind: "refused", status: 401, message: "invalid_request" });
  expect(rejectedCalls).toBe(0);

  expect(
    await runFencedTokenOp(
      () => makeContext(),
      async () => {
        throw new HttpRefusal(401, {
          _tag: "Unauthorized",
          message: "expired",
        });
      },
      {
        onCredentialRejected: () => {
          rejectedCalls += 1;
        },
      },
    ),
  ).toEqual({ kind: "stale_scope" });
  expect(rejectedCalls).toBe(1);

  expect(
    await runFencedTokenOp(
      () => makeContext(),
      async () => {
        throw new ClientFailure(
          { code: "server_required", exitCode: 1 },
          "Server down",
        );
      },
    ),
  ).toEqual({ kind: "offline", message: "Server down" });
});

it("caches adminScope per connection+credential, resets on change, and wires all 3 endpoints", async () => {
  const createdScopes: Array<{ connId: number; cred: string }> = [];
  let adminScope: AdminScopeState;
  let currentConn = conn1 as unknown;
  let currentCred: string | undefined = "ses_1";

  const makeMockConn = (connId: number) =>
    ({
      id: connId,
      admin: {
        setScope: ({ credential }: { credential: string }) => {
          createdScopes.push({ connId, cred: credential });
          return {
            request: async (call: (api: unknown) => unknown) => call(mockApi),
          };
        },
      },
    }) as never;

  const mockCalls: Array<{ op: string; arg?: unknown }> = [];
  const mockApi = {
    credentials: {
      listTokens: () => {
        mockCalls.push({ op: "list" });
        return [];
      },
      issueToken: (arg: unknown) => {
        mockCalls.push({ op: "issue", arg });
        return { id: "t1", name: "ci" };
      },
      revokeToken: (arg: unknown) => {
        mockCalls.push({ op: "revoke", arg });
        return undefined;
      },
    },
  };

  currentConn = makeMockConn(1);
  const bridge = createTokenBridge({
    getState: () => ({
      view: makeContext().view,
      connection: currentConn as never,
      credential: currentCred,
      accessVersion: 1,
      adminScope,
    }),
    setAdminScope: (next) => {
      adminScope = next;
    },
    onCredentialRejected: () => {},
  });

  await bridge.listTokens();
  await bridge.issueToken({ name: "ci", profile: null, scope: "read-only" });
  expect(createdScopes).toEqual([{ connId: 1, cred: "ses_1" }]);

  currentConn = makeMockConn(2);
  await bridge.revokeToken("ci");
  expect(createdScopes).toEqual([
    { connId: 1, cred: "ses_1" },
    { connId: 2, cred: "ses_1" },
  ]);

  currentCred = "ses_2";
  await bridge.listTokens();
  expect(createdScopes).toEqual([
    { connId: 1, cred: "ses_1" },
    { connId: 2, cred: "ses_1" },
    { connId: 2, cred: "ses_2" },
  ]);

  listTokensCall(mockApi as never);
  issueTokenCall({
    name: "deploy",
    profile: "work" as never,
    scope: "read-write",
  })(mockApi as never);
  revokeTokenCall("deploy")(mockApi as never);
  expect(mockCalls.slice(-3)).toEqual([
    { op: "list" },
    {
      op: "issue",
      arg: {
        payload: { name: "deploy", profile: "work", scope: "read-write" },
      },
    },
    { op: "revoke", arg: { params: { name: "deploy" } } },
  ]);
});
