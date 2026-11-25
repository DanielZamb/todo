import { expect, it } from "@effect/vitest";
import {
  ClientFailure,
  createClient,
  type HttpHost,
  HttpRefusal,
} from "@todo/client-core";
import { exitStatus } from "@todo/contract";
import { fixtureTask } from "../tasks/task-fixture.ts";
import { createAdminScopeStore } from "./session-diagnostics.ts";
import {
  classifyProfileFailure,
  createProfileBridge,
  deleteProfileCall,
  lookupTasksCall,
  type ProfileId,
  type ProfileOpContext,
  runFencedProfileOp,
} from "./session-profiles.ts";

const conn1 = {
  id: 1,
  admin: { setScope: (arg: unknown) => ({ arg, scopeId: 1 }) },
} as never;

const conn2 = {
  id: 2,
  admin: { setScope: (arg: unknown) => ({ arg, scopeId: 2 }) },
} as never;

function makeContext(
  overrides: Partial<ProfileOpContext> & {
    readonly canWrite?: boolean;
    readonly reconnecting?: boolean;
    readonly signingOut?: boolean;
    readonly viewKind?: "profile" | "choosing" | "signedOut";
  } = {},
): ProfileOpContext {
  const view =
    overrides.viewKind === "choosing"
      ? ({
          kind: "choosing",
          profiles: [],
          signingOut: overrides.signingOut ?? false,
        } as unknown as ProfileOpContext["view"])
      : overrides.viewKind === "signedOut"
        ? ({
            kind: "signedOut",
            signingOut: overrides.signingOut ?? false,
          } as unknown as ProfileOpContext["view"])
        : ({
            kind: "profile",
            snapshot: { profile_id: "work" },
            profiles: [],
            reconnecting: overrides.reconnecting ?? false,
            signingOut: overrides.signingOut ?? false,
            pending: [],
            canWrite: overrides.canWrite ?? true,
          } as unknown as ProfileOpContext["view"]);
  return {
    view,
    scope: overrides.scope ?? ({ request: async () => [] } as never),
    credential:
      "credential" in overrides ? overrides.credential : "ses_owner_secret",
    connection: overrides.connection ?? conn1,
    accessVersion: overrides.accessVersion ?? 1,
  };
}

it("fences pre-request offline, reconnecting, signingOut, missing credential, and abort", async () => {
  let called = 0;
  const invoke = async () => {
    called += 1;
    return [];
  };

  expect(
    await runFencedProfileOp(() => makeContext({ canWrite: false }), invoke),
  ).toEqual({
    kind: "offline",
    message: "Offline (read only): reconnect to manage Profiles.",
  });
  expect(
    await runFencedProfileOp(() => makeContext({ reconnecting: true }), invoke),
  ).toEqual({ kind: "stale_scope" });
  expect(
    await runFencedProfileOp(() => makeContext({ signingOut: true }), invoke),
  ).toEqual({ kind: "stale_scope" });
  expect(
    await runFencedProfileOp(
      () => makeContext({ credential: undefined }),
      invoke,
    ),
  ).toEqual({ kind: "stale_scope" });

  const aborted = new AbortController();
  aborted.abort();
  expect(
    await runFencedProfileOp(() => makeContext(), invoke, {
      options: { signal: aborted.signal },
    }),
  ).toEqual({ kind: "aborted" });
  expect(called).toBe(0);
});

it("fences post-request accessVersion/connection/credential and permits allowProfileTransition on deleteProfile", async () => {
  let ctx = makeContext();
  expect(
    await runFencedProfileOp(
      () => ctx,
      async () => {
        ctx = makeContext({ accessVersion: 2 });
        return [];
      },
    ),
  ).toEqual({ kind: "stale_scope" });

  ctx = makeContext();
  expect(
    await runFencedProfileOp(
      () => ctx,
      async () => {
        ctx = makeContext({ viewKind: "choosing" });
        return "deleted";
      },
      { allowProfileTransition: true },
    ),
  ).toEqual({ kind: "ok", value: "deleted" });

  ctx = makeContext();
  expect(
    await runFencedProfileOp(
      () => ctx,
      async () => {
        ctx = makeContext({ connection: conn2 });
        return "deleted";
      },
      { allowProfileTransition: true },
    ),
  ).toEqual({ kind: "stale_scope" });
});

it("classifies 401, 403, 404, 422 ProfileDeleteError, and offline failures", async () => {
  expect(
    classifyProfileFailure(
      new HttpRefusal(403, { _tag: "Forbidden", message: "owner_required" }),
    ),
  ).toEqual({
    authRejected: false,
    result: { kind: "forbidden", message: "owner_required" },
  });

  expect(
    classifyProfileFailure(
      new HttpRefusal(422, {
        code: "profile_not_empty",
        message: "Profile has 2 visible Tasks",
        details: { visible_task_count: 2 },
      }),
    ),
  ).toEqual({
    authRejected: false,
    result: {
      kind: "delete_refused",
      code: "profile_not_empty",
      message: "Profile has 2 visible Tasks",
      visibleTaskCount: 2,
    },
  });

  expect(
    classifyProfileFailure(
      new HttpRefusal(422, {
        code: "last_profile",
        message: "Last remaining Profile cannot be deleted",
        details: { visible_task_count: 0 },
      }),
    ),
  ).toEqual({
    authRejected: false,
    result: {
      kind: "delete_refused",
      code: "last_profile",
      message: "Last remaining Profile cannot be deleted",
      visibleTaskCount: 0,
    },
  });

  let rejectedCalls = 0;
  expect(
    await runFencedProfileOp(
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
    await runFencedProfileOp(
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

it("caches adminScope per connection+credential and wires lookup, preview/delete, and refreshProfiles", async () => {
  const scopes: Array<{ connId: number; cred: string }> = [];
  const updatedCounts: number[] = [];
  const selectedIds: string[] = [];
  let clearedCount = 0;
  const publishedViews: unknown[] = [];
  const adminScope = createAdminScopeStore();
  let profilesResponse: Array<{ id: string; name: string }> = [
    { id: "home", name: "Home" },
  ];

  const calls: Array<{ op: string; arg?: unknown }> = [];
  const mockApi = {
    reads: {
      lookup: (arg: unknown) => {
        calls.push({ op: "lookup", arg });
        return [];
      },
      deleteProfile: (arg: unknown) => {
        calls.push({ op: "deleteProfile", arg });
        return { dry_run: arg };
      },
      profiles: () => {
        calls.push({ op: "profiles" });
        return profilesResponse;
      },
    },
  };

  const makeMockConn = (connId: number) =>
    ({
      id: connId,
      admin: {
        setScope: ({ credential }: { credential: string }) => {
          scopes.push({ connId, cred: credential });
          return {
            request: async (call: (api: unknown) => unknown) => call(mockApi),
          };
        },
      },
    }) as never;

  let currentConn = makeMockConn(1);
  const currentCred: string | undefined = "ses_1";

  const bridge = createProfileBridge({
    getState: () => ({
      view: makeContext().view,
      connection: currentConn,
      credential: currentCred,
      accessVersion: 1,
    }),
    adminScope,
    onCredentialRejected: () => {},
    setProfiles: (list) => updatedCounts.push(list.length),
    selectProfile: (id) => selectedIds.push(id),
    clearActiveProfile: () => {
      clearedCount += 1;
    },
    publishView: (next) => publishedViews.push(next),
  });

  await bridge.lookupTasks("ab12");
  await bridge.previewDeleteProfile("work" as never, false);
  await bridge.deleteProfile("work" as never, true);
  expect(scopes).toEqual([{ connId: 1, cred: "ses_1" }]);
  expect(selectedIds).toEqual(["home"]);
  expect(clearedCount).toBe(0);

  profilesResponse = [];
  await bridge.deleteProfile("work" as never, true);
  expect(clearedCount).toBe(1);
  expect(publishedViews.at(-1)).toEqual({ kind: "choosing", profiles: [] });

  profilesResponse = [{ id: "home", name: "Home" }];
  currentConn = makeMockConn(2);
  await bridge.refreshProfiles();
  expect(scopes).toEqual([
    { connId: 1, cred: "ses_1" },
    { connId: 2, cred: "ses_1" },
  ]);
  expect(updatedCounts).toEqual([1, 0, 1]);

  lookupTasksCall("ff00")(mockApi as never);
  deleteProfileCall("work" as never, { with_tasks: true, dry_run: false })(
    mockApi as never,
  );
  expect(calls.slice(-2)).toEqual([
    { op: "lookup", arg: { query: { prefix: "ff00" } } },
    {
      op: "deleteProfile",
      arg: {
        params: { profile: "work" },
        payload: { with_tasks: true, dry_run: false },
      },
    },
  ]);
});

it("guards deleteProfile post-profilesCall try and catch paths when sign-out, reconnect, or accessVersion changes in flight", async () => {
  for (const mode of ["resolve", "reject"] as const) {
    for (const transition of [
      "signingOut",
      "signedOut",
      "reconnect",
      "accessVersion",
    ] as const) {
      let currentConn = conn1;
      let accessVersion = 1;
      let view = makeContext().view;
      const adminScope = createAdminScopeStore();
      let setProfilesCount = 0;
      let selectProfileCount = 0;
      let clearActiveCount = 0;
      let publishViewCount = 0;

      const makeMockConn = (id: number) =>
        ({
          id,
          admin: {
            setScope: () => ({
              request: async (call: (api: unknown) => unknown) => {
                const api = {
                  reads: {
                    deleteProfile: () => ({ dry_run: false }),
                    profiles: async () => {
                      if (transition === "signingOut") {
                        view = { ...view, signingOut: true };
                      } else if (transition === "signedOut") {
                        view = { kind: "signedOut" } as never;
                      } else if (transition === "reconnect") {
                        currentConn = conn2;
                      } else {
                        accessVersion += 1;
                      }
                      if (mode === "reject") {
                        throw new Error("profiles failed after transition");
                      }
                      return [{ id: "home", name: "Home" }];
                    },
                  },
                };
                return await call(api);
              },
            }),
          },
        }) as never;

      currentConn = makeMockConn(1);
      const bridge = createProfileBridge({
        getState: () => ({
          view,
          connection: currentConn,
          credential: "ses_1",
          accessVersion,
        }),
        adminScope,
        onCredentialRejected: () => {},
        setProfiles: () => {
          setProfilesCount += 1;
        },
        selectProfile: () => {
          selectProfileCount += 1;
        },
        clearActiveProfile: () => {
          clearActiveCount += 1;
        },
        publishView: () => {
          publishViewCount += 1;
        },
      });

      await bridge.deleteProfile("work" as never, true);
      expect(setProfilesCount, `${mode}:${transition}`).toBe(0);
      expect(selectProfileCount, `${mode}:${transition}`).toBe(0);
      expect(clearActiveCount, `${mode}:${transition}`).toBe(0);
      expect(publishViewCount, `${mode}:${transition}`).toBe(0);
    }
  }
});

it("sends previewDeleteProfile and deleteProfile through real createClient/createHttp adminScope transport", async () => {
  const seen: Array<{
    method: string;
    path: string;
    auth: string | null;
    body: unknown;
  }> = [];
  const home = {
    id: "home",
    name: "Home",
    created_at: "2030-01-01T00:00:00.000Z",
    updated_at: "2030-01-01T00:00:00.000Z",
    open_task_count: 0,
    inbox_task_count: 0,
    visible_task_count: 0,
  };
  let refuse = false;
  const http: HttpHost = async (request) => {
    const { pathname } = new URL(request.url);
    const body = request.method === "GET" ? null : await request.json();
    seen.push({
      method: request.method,
      path: pathname,
      auth: request.headers.get("authorization"),
      body,
    });
    if (request.method === "GET" && pathname === "/profiles") {
      return Response.json([home], {
        status: 200,
        headers: { "X-Todo-Contract-Major": "1" },
      });
    }
    if (request.method === "DELETE" && pathname.startsWith("/profiles/")) {
      if (refuse) {
        return Response.json(
          {
            ...exitStatus(2),
            generated_at: "2030-01-01T00:00:00.000Z",
            code: "profile_not_empty",
            message: "Profile has 2 visible Tasks",
            details: { visible_task_count: 2 },
          },
          { status: 422, headers: { "X-Todo-Contract-Major": "1" } },
        );
      }
      const id = decodeURIComponent(pathname.slice("/profiles/".length));
      const dryRun = Boolean((body as { dry_run: boolean }).dry_run);
      return Response.json(
        {
          operation_position: { generation: "gen-1", seq: 7 },
          generated_at: "2030-01-01T00:00:00.000Z",
          profile: {
            id,
            name: id,
            created_at: "2030-01-01T00:00:00.000Z",
            updated_at: "2030-01-01T00:00:00.000Z",
          },
          dry_run: dryRun,
          tasks_affected: 1,
          sessions_revoked: 0,
          access_tokens_revoked: 0,
        },
        { status: 200, headers: { "X-Todo-Contract-Major": "1" } },
      );
    }
    return Response.json(
      {},
      { status: 500, headers: { "X-Todo-Contract-Major": "1" } },
    );
  };

  const admin = createClient({ baseUrl: "http://fixture.invalid", http });
  const connection = { admin } as never;
  const view = makeContext().view;
  const adminScope = createAdminScopeStore();
  const updated: unknown[] = [];
  const selected: string[] = [];
  const bridge = createProfileBridge({
    getState: () => ({
      view,
      connection,
      credential: "ses_owner",
      accessVersion: 1,
    }),
    adminScope,
    onCredentialRejected: () => {},
    setProfiles: (profiles) => updated.push(profiles),
    selectProfile: (id) => selected.push(id),
    clearActiveProfile: () => {},
    publishView: () => {},
  });

  const preview = await bridge.previewDeleteProfile(
    "planning/Review + South" as ProfileId,
    false,
  );
  expect(preview).toMatchObject({
    kind: "ok",
    value: { dry_run: true, profile: { id: "planning/Review + South" } },
  });

  const removed = await bridge.deleteProfile("work" as ProfileId, true);
  expect(removed).toMatchObject({
    kind: "ok",
    value: { dry_run: false, profile: { id: "work" } },
  });
  expect(selected).toEqual(["home"]);
  expect(updated).toHaveLength(1);

  refuse = true;
  expect(await bridge.deleteProfile("home" as ProfileId, false)).toEqual({
    kind: "delete_refused",
    code: "profile_not_empty",
    message: "Profile has 2 visible Tasks",
    visibleTaskCount: 2,
  });

  expect(seen).toEqual([
    {
      method: "DELETE",
      path: "/profiles/planning%2FReview%20%2B%20South",
      auth: "Bearer ses_owner",
      body: { with_tasks: false, dry_run: true },
    },
    {
      method: "DELETE",
      path: "/profiles/work",
      auth: "Bearer ses_owner",
      body: { with_tasks: true, dry_run: false },
    },
    {
      method: "GET",
      path: "/profiles",
      auth: "Bearer ses_owner",
      body: null,
    },
    {
      method: "DELETE",
      path: "/profiles/home",
      auth: "Bearer ses_owner",
      body: { with_tasks: false, dry_run: false },
    },
  ]);
});

it("lists Profile directory with include_projects=true and reads one-shot Bootstrap snapshots using an isolated client", async () => {
  const adminScope = createAdminScopeStore();
  let signedOutCount = 0;
  let abortedInStream = false;
  let profilesQuery: unknown;
  const at = "2026-11-24T12:00:00Z";
  const task = fixtureTask({ id: "t-boot-1" as never, title: "Inspect load" });

  const mockConn = {
    admin: {
      setScope: () => ({
        request: async (call: (api: unknown) => unknown) =>
          call({
            reads: {
              profiles: (arg: unknown) => {
                profilesQuery = arg;
                return [
                  {
                    id: "work",
                    name: "Work",
                    created_at: at,
                    updated_at: at,
                    open_task_count: 1,
                    inbox_task_count: 0,
                    projects: [{ id: "p-1", name: "Ops" }],
                  },
                ];
              },
            },
          }),
      }),
    },
    openBootstrapClient: () => ({
      setScope: ({ profile }: { profile: string }) => ({
        patches: async function* ({ signal }: { signal: AbortSignal }) {
          yield {
            kind: "bootstrap",
            profile_id: profile,
            cursor: "G/1",
            through: { generation: "G", seq: 1 },
            view_clock: { now: at, day: "2026-11-24", time_zone: "UTC" },
            tasks: [task],
            dependencies: [],
            graph: [],
            series: [],
            catalog: {
              profile: {
                id: profile,
                name: "Personal",
                created_at: at,
                updated_at: at,
              },
              projects: [],
              tags: [],
              counts: { all: 1, today: 0, overdue: 0, scheduled: 0, inbox: 1 },
              views: {
                all: [{ name: "P1", task_ids: [task.id] }],
                today: [],
                overdue: [],
                scheduled: [],
                inbox: [],
              },
              dependency_order: [task.id],
              lightest_first: [task.id],
            },
          };
          abortedInStream = signal.aborted;
        },
      }),
      signOut: () => {
        signedOutCount += 1;
      },
    }),
  } as never;

  const bridge = createProfileBridge({
    getState: () => ({
      view: makeContext().view,
      connection: mockConn,
      credential: "ses_owner_secret",
      accessVersion: 1,
    }),
    adminScope,
    onCredentialRejected: () => {},
    setProfiles: () => {},
    selectProfile: () => {},
    clearActiveProfile: () => {},
    publishView: () => {},
  });

  const dir = await bridge.listProfilesDirectory();
  expect(dir.kind).toBe("ok");
  expect(profilesQuery).toEqual({ query: { include_projects: "true" } });

  const boot = await bridge.readProfileBootstrap("personal" as never);
  expect(boot.kind).toBe("ok");
  if (boot.kind === "ok") {
    expect(boot.value.profile_id).toBe("personal");
    expect(boot.value.tasks.get(task.id)?.title).toBe("Inspect load");
  }
  expect(signedOutCount).toBe(1);
  expect(abortedInStream).toBe(false);
});
