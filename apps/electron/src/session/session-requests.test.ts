import { expect, it } from "@effect/vitest";
import { ClientFailure, HttpRefusal } from "@todo/client-core";
import {
  type ProfileRequestContext,
  runFencedProfileRequest,
} from "./session-requests.ts";

const defaultConn = { id: 1 } as never;

function makeContext(
  overrides: Partial<ProfileRequestContext> & {
    readonly canWrite?: boolean;
    readonly reconnecting?: boolean;
    readonly signingOut?: boolean;
    readonly profileId?: string;
    readonly viewKind?: "profile" | "choosing";
    readonly commitOk?: boolean;
  } = {},
): ProfileRequestContext {
  const profileId = (overrides.profileId ?? "work") as never;
  const view =
    overrides.viewKind === "choosing"
      ? ({
          kind: "choosing",
          profiles: [],
          signingOut: overrides.signingOut ?? false,
        } as unknown as ProfileRequestContext["view"])
      : ({
          kind: "profile",
          snapshot: { profile_id: profileId },
          profiles: [],
          reconnecting: overrides.reconnecting ?? false,
          signingOut: overrides.signingOut ?? false,
          pending: [],
          canWrite: overrides.canWrite ?? true,
        } as unknown as ProfileRequestContext["view"]);
  return {
    view,
    scope:
      overrides.scope ??
      ({
        profile: profileId,
        commit: () => overrides.commitOk ?? true,
        request: async () => "ok",
      } as never),
    connection: overrides.connection ?? defaultConn,
    accessVersion: overrides.accessVersion ?? 1,
  };
}

const dummyCall = (() => ({}) as never) as Parameters<
  typeof runFencedProfileRequest
>[2];

it("fences pre-request offline, wrong profile, reconnecting, and signingOut states", async () => {
  let requests = 0;
  const countingScope = {
    profile: "work" as never,
    commit: () => true,
    request: async () => {
      requests += 1;
      return {};
    },
  } as never;

  expect(
    await runFencedProfileRequest(
      () => makeContext({ canWrite: false, scope: countingScope }),
      "work" as never,
      dummyCall,
    ),
  ).toEqual({
    kind: "offline",
    message: "Offline (read only): reconnect to continue.",
  });

  expect(
    await runFencedProfileRequest(
      () => makeContext({ scope: countingScope }),
      "home" as never,
      dummyCall,
    ),
  ).toEqual({ kind: "stale_scope" });

  let switchedRequests = 0;
  expect(
    await runFencedProfileRequest(
      () =>
        makeContext({
          profileId: "work",
          scope: {
            profile: "home" as never,
            commit: () => true,
            request: async () => {
              switchedRequests += 1;
              return {};
            },
          } as never,
        }),
      "home" as never,
      dummyCall,
    ),
  ).toEqual({ kind: "stale_scope" });
  expect(switchedRequests).toBe(0);

  expect(
    await runFencedProfileRequest(
      () => makeContext({ reconnecting: true, scope: countingScope }),
      "work" as never,
      dummyCall,
    ),
  ).toEqual({ kind: "stale_scope" });

  expect(
    await runFencedProfileRequest(
      () => makeContext({ signingOut: true, scope: countingScope }),
      "work" as never,
      dummyCall,
    ),
  ).toEqual({ kind: "stale_scope" });

  expect(requests).toBe(0);
});

it("decodes 409 Conflicts and 422 refusals while fencing abort, accessVersion, scope commit, and 401", async () => {
  const ac = new AbortController();
  expect(
    await runFencedProfileRequest(
      () =>
        makeContext({
          scope: {
            profile: "work" as never,
            commit: () => true,
            request: async () => {
              ac.abort();
              return {};
            },
          } as never,
        }),
      "work" as never,
      dummyCall,
      { options: { signal: ac.signal } },
    ),
  ).toEqual({ kind: "aborted" });

  let accessVersion = 1;
  expect(
    await runFencedProfileRequest(
      () =>
        makeContext({
          accessVersion,
          scope: {
            profile: "work" as never,
            commit: () => true,
            request: async () => {
              accessVersion = 2;
              return {};
            },
          } as never,
        }),
      "work" as never,
      dummyCall,
    ),
  ).toEqual({ kind: "stale_scope" });

  let commitOk = true;
  expect(
    await runFencedProfileRequest(
      () =>
        makeContext({
          commitOk,
          scope: {
            profile: "work" as never,
            commit: () => commitOk,
            request: async () => {
              commitOk = false;
              return {};
            },
          } as never,
        }),
      "work" as never,
      dummyCall,
    ),
  ).toEqual({ kind: "stale_scope" });

  // A change that was sent may be saved, although the window shows something else by now.
  commitOk = true;
  expect(
    await runFencedProfileRequest(
      () =>
        makeContext({
          commitOk,
          scope: {
            profile: "work" as never,
            commit: () => commitOk,
            request: async () => {
              commitOk = false;
              throw new ClientFailure(
                { code: "write_outcome_unknown", exitCode: 1 },
                "Look for it first.",
              );
            },
          } as never,
        }),
      "work" as never,
      dummyCall,
    ),
  ).toEqual({ kind: "failed", message: "Look for it first." });

  let rejectedCalls = 0;
  const authConn = { id: 401 } as never;
  expect(
    await runFencedProfileRequest(
      () =>
        makeContext({
          connection: authConn,
          scope: {
            profile: "work" as never,
            commit: () => true,
            request: async () => {
              throw new HttpRefusal(401, {});
            },
          } as never,
        }),
      "work" as never,
      dummyCall,
      {
        onCredentialRejected: () => {
          rejectedCalls += 1;
        },
      },
    ),
  ).toEqual({ kind: "stale_scope" });
  expect(rejectedCalls).toBe(1);

  const latest = {
    id: "t1" as never,
    profile_id: "work",
    title: "Latest",
    description: null,
    project_id: null,
    priority: "P2",
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "manual",
    tags: [],
    version: 3 as never,
    status: "open",
    occurrence: null,
    created_at: "2026-11-21T12:00:00Z",
    updated_at: "2026-11-21T12:00:00Z",
    completed_at: null,
    deleted_at: null,
  };
  const conflictRes = await runFencedProfileRequest(
    () =>
      makeContext({
        scope: {
          profile: "work" as never,
          commit: () => true,
          request: async () => {
            throw new HttpRefusal(409, {
              _tag: "Conflict",
              exit_code: 4,
              exit_meaning: "Conflict",
              latest,
            });
          },
        } as never,
      }),
    "work" as never,
    dummyCall,
  );
  expect(conflictRes).toMatchObject({
    kind: "refused",
    current: latest,
  });

  const refused422 = await runFencedProfileRequest(
    () =>
      makeContext({
        scope: {
          profile: "work" as never,
          commit: () => true,
          request: async () => {
            throw new HttpRefusal(422, {
              message: "Copy needs a different Profile.",
            });
          },
        } as never,
      }),
    "work" as never,
    dummyCall,
  );
  expect(refused422).toMatchObject({
    kind: "refused",
    current: null,
    reason: "Copy needs a different Profile.",
  });

  expect(
    await runFencedProfileRequest(
      () =>
        makeContext({
          scope: {
            profile: "work" as never,
            commit: () => true,
            request: async () => {
              throw new ClientFailure(
                { code: "server_required", exitCode: 1 },
                "Down",
              );
            },
          } as never,
        }),
      "work" as never,
      dummyCall,
    ),
  ).toEqual({ kind: "offline", message: "Down" });
});
