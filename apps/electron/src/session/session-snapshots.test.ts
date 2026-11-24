import { expect, it } from "@effect/vitest";
import { ClientFailure, HttpRefusal } from "@todo/client-core";
import { createAdminScopeStore } from "./session-diagnostics.ts";
import type { SnapshotManifest } from "./session-snapshots.ts";
import {
  classifySnapshotFailure,
  createSnapshotBridge,
  createSnapshotCall,
  listSnapshotsCall,
  pruneSnapshotsCall,
  restoreSnapshotCall,
  runFencedSnapshotOp,
  type SnapshotOpContext,
  showSnapshotCall,
} from "./session-snapshots.ts";

const snapId = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111" as SnapshotManifest["id"];
const runList = (scope: NonNullable<SnapshotOpContext["scope"]>) =>
  scope.request(listSnapshotsCall as never);

function makeProfileView(canWrite = true, signingOut = false) {
  return {
    kind: "profile" as const,
    snapshot: { profile_id: "profile-1" },
    profiles: [],
    reconnecting: false,
    signingOut,
    pending: [],
    canWrite,
  } as unknown as SnapshotOpContext["view"];
}

it("classifies HTTP refusals, auth failures, offline errors, and aborts", () => {
  expect(
    classifySnapshotFailure(new HttpRefusal(403, { message: "Owner only" })),
  ).toEqual({
    authRejected: false,
    result: { kind: "forbidden", message: "Owner only" },
  });
  expect(
    classifySnapshotFailure(new HttpRefusal(404, { message: "Missing" })),
  ).toEqual({
    authRejected: false,
    result: { kind: "not_found", message: "Missing" },
  });
  expect(
    classifySnapshotFailure(
      new HttpRefusal(422, { message: "Schema is newer than server" }),
    ),
  ).toEqual({
    authRejected: false,
    result: {
      kind: "refused",
      status: 422,
      message: "Schema is newer than server",
    },
  });
  expect(classifySnapshotFailure(new HttpRefusal(401, {}))).toEqual({
    authRejected: true,
    result: { kind: "stale_scope" },
  });
  expect(
    classifySnapshotFailure(
      new ClientFailure({ code: "auth_required", exitCode: 3 }, "Expired"),
    ),
  ).toEqual({
    authRejected: true,
    result: { kind: "stale_scope" },
  });
  expect(
    classifySnapshotFailure(
      new ClientFailure({ code: "server_required", exitCode: 1 }, "Down"),
    ),
  ).toEqual({
    authRejected: false,
    result: { kind: "offline", message: "Down" },
  });
  expect(
    classifySnapshotFailure(
      new ClientFailure({ code: "stale_scope", exitCode: 1 }, "Moved"),
    ),
  ).toEqual({
    authRejected: false,
    result: { kind: "stale_scope" },
  });
  expect(
    classifySnapshotFailure(
      new ClientFailure({ code: "cancelled", exitCode: 1 }, "Stopped"),
    ),
  ).toEqual({
    authRejected: false,
    result: { kind: "aborted" },
  });
});

it("fences runFencedSnapshotOp pre-request and post-request across offline, signingOut, abort, accessVersion, 401, and live restore", async () => {
  const conn = { id: 1 };
  let requests = 0;

  const offlineRes = await runFencedSnapshotOp(
    () => ({
      view: makeProfileView(false),
      scope: {
        request: async () => {
          requests += 1;
          return {} as never;
        },
      } as never,
      credential: "sess_1",
      connection: conn,
      accessVersion: 1,
    }),
    runList,
  );
  expect(offlineRes.kind).toBe("offline");
  expect(requests).toBe(0);

  const signingOutRes = await runFencedSnapshotOp(
    () => ({
      view: makeProfileView(true, true),
      scope: {
        request: async () => {
          requests += 1;
          return {} as never;
        },
      } as never,
      credential: "sess_1",
      connection: conn,
      accessVersion: 1,
    }),
    runList,
  );
  expect(signingOutRes).toEqual({ kind: "stale_scope" });
  expect(requests).toBe(0);

  // Abort during request discards result.
  const ac = new AbortController();
  const abortedRes = await runFencedSnapshotOp(
    () => ({
      view: makeProfileView(true),
      scope: {
        request: async () => {
          ac.abort();
          return { snapshots: [] } as never;
        },
      } as never,
      credential: "sess_1",
      connection: conn,
      accessVersion: 1,
    }),
    runList,
    { options: { signal: ac.signal } },
  );
  expect(abortedRes).toEqual({ kind: "aborted" });

  // Mid-flight accessVersion switch invalidates non-stale HTTP reply.
  let version = 1;
  const switchedRes = await runFencedSnapshotOp(
    () => ({
      view: makeProfileView(true),
      scope: {
        request: async () => {
          version = 2;
          return { snapshots: [] } as never;
        },
      } as never,
      credential: "sess_1",
      connection: conn,
      accessVersion: version,
    }),
    runList,
  );
  expect(switchedRes).toEqual({ kind: "stale_scope" });

  // 401 triggers onCredentialRejected when scope remained current.
  let rejectedCalls = 0;
  const authFailRes = await runFencedSnapshotOp(
    () => ({
      view: makeProfileView(true),
      scope: {
        request: async () => {
          throw new HttpRefusal(401, {});
        },
      } as never,
      credential: "sess_1",
      connection: conn,
      accessVersion: 1,
    }),
    runList,
    {
      onCredentialRejected: () => {
        rejectedCalls += 1;
      },
    },
  );
  expect(authFailRes).toEqual({ kind: "stale_scope" });
  expect(rejectedCalls).toBe(1);

  // Live restore (allowReset: true) succeeds across transient choosing/reset view and calls onLiveRestore.
  let viewAfterReset = makeProfileView(true);
  let liveRestores = 0;
  const restoreReport = { id: snapId, dry_run: false };
  const restoreRes = await runFencedSnapshotOp(
    () => ({
      view: viewAfterReset,
      scope: {
        request: async () => {
          viewAfterReset = {
            kind: "choosing",
            profiles: [],
            loading: true,
          } as unknown as SnapshotOpContext["view"];
          return restoreReport as never;
        },
      } as never,
      credential: "sess_1",
      connection: conn,
      accessVersion: 1,
    }),
    (scope) => scope.request(restoreSnapshotCall(snapId, false) as never),
    {
      allowReset: true,
      onLiveRestore: () => {
        liveRestores += 1;
      },
    },
  );
  expect(restoreRes).toEqual({ kind: "ok", value: restoreReport });
  expect(liveRestores).toBe(1);
});

it("wires all 5 snapshot HTTP call wrappers with exact params and payloads", () => {
  const calls: Array<{ readonly op: string; readonly arg: unknown }> = [];
  const api = {
    snapshots: {
      list: () => {
        calls.push({ op: "list", arg: undefined });
        return "list" as never;
      },
      create: (arg: unknown) => {
        calls.push({ op: "create", arg });
        return "create" as never;
      },
      show: (arg: unknown) => {
        calls.push({ op: "show", arg });
        return "show" as never;
      },
      restore: (arg: unknown) => {
        calls.push({ op: "restore", arg });
        return "restore" as never;
      },
      prune: (arg: unknown) => {
        calls.push({ op: "prune", arg });
        return "prune" as never;
      },
    },
  };

  listSnapshotsCall(api as never);
  createSnapshotCall("before cleanup")(api as never);
  showSnapshotCall(snapId)(api as never);
  restoreSnapshotCall(snapId, true)(api as never);
  restoreSnapshotCall(snapId, false)(api as never);
  pruneSnapshotsCall(true)(api as never);
  pruneSnapshotsCall(false)(api as never);

  expect(calls).toEqual([
    { op: "list", arg: undefined },
    { op: "create", arg: { payload: { reason: "before cleanup" } } },
    { op: "show", arg: { params: { snapshot: snapId } } },
    {
      op: "restore",
      arg: { params: { snapshot: snapId }, payload: { dry_run: true } },
    },
    {
      op: "restore",
      arg: { params: { snapshot: snapId }, payload: { dry_run: false } },
    },
    { op: "prune", arg: { payload: { dry_run: true } } },
    { op: "prune", arg: { payload: { dry_run: false } } },
  ]);
});

it("creates a fresh admin scope when connection swaps with the same credential (reconnect)", async () => {
  const oldPayload = { snapshots: [], last_snapshot_at: null };
  const nextPayload = {
    snapshots: [
      {
        id: snapId,
        created_at: "2030-01-01T00:00:00.000Z",
        schema_version: 2,
        seq: 5,
        size: 1024,
        reason: "reconnect-check",
        sha256: "a".repeat(64),
        path: "/tmp/snap.db",
        task_counts: [],
      },
    ],
    last_snapshot_at: "2030-01-01T00:00:00.000Z",
  };

  let oldClosed = false;
  let oldSetScopeCalls = 0;
  const oldConn = {
    close() {
      oldClosed = true;
    },
    admin: {
      setScope() {
        oldSetScopeCalls += 1;
        return {
          async request() {
            if (oldClosed) {
              throw new ClientFailure(
                { code: "stale_scope", exitCode: 1 },
                "Signed out",
              );
            }
            return oldPayload;
          },
        };
      },
    },
  };

  let nextSetScopeCalls = 0;
  const nextConn = {
    close() {},
    admin: {
      setScope() {
        nextSetScopeCalls += 1;
        return {
          async request() {
            return nextPayload;
          },
        };
      },
    },
  };

  let connection: unknown = oldConn;
  const credential = "sess_1";
  const adminScope = createAdminScopeStore();

  const bridge = createSnapshotBridge({
    getState: () => ({
      view: makeProfileView(true),
      connection: connection as never,
      credential,
      accessVersion: 1,
    }),
    adminScope,
    onCredentialRejected: () => {},
    onProfilesUpdated: () => {},
  });

  expect(await bridge.listSnapshots()).toEqual({
    kind: "ok",
    value: oldPayload,
  });
  expect(oldSetScopeCalls).toBe(1);
  // Cached scope is reused while connection and credential match.
  expect(await bridge.listSnapshots()).toEqual({
    kind: "ok",
    value: oldPayload,
  });
  expect(oldSetScopeCalls).toBe(1);

  // Reconnect closes oldConn and swaps to nextConn with the same credential,
  // intentionally leaving adminScope populated so resolveScope checks connection identity.
  oldConn.close();
  connection = nextConn;

  expect(await bridge.listSnapshots()).toEqual({
    kind: "ok",
    value: nextPayload,
  });
  expect(nextSetScopeCalls).toBe(1);
  expect(adminScope.current()?.connection).toBe(nextConn as never);
});
