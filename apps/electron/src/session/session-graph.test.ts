import { expect, it, vi } from "@effect/vitest";
import { ClientFailure, HttpRefusal } from "@todo/client-core";
import { cut, diamond, graphOf, id } from "../graph/graph-fixture.ts";
import type { DesktopConnection } from "./connection.ts";
import { readFencedTaskGraph, type TaskGraphContext } from "./session-graph.ts";
import type { ProfileId } from "./session-types.ts";

const profile = "profile-1" as ProfileId;
const snapshot = cut(diamond.tasks, diamond.waits);
const sampleReport = graphOf(diamond.tasks, diamond.waits, "top").report;

function contextOf(
  overrides: Partial<TaskGraphContext> = {},
): TaskGraphContext {
  const scope = {
    profile,
    request: vi.fn(async () => sampleReport),
    commit: vi.fn(() => true),
  } as unknown as NonNullable<TaskGraphContext["scope"]>;
  return {
    accessVersion: 1,
    connection: { id: "conn-1" } as unknown as DesktopConnection,
    scope,
    view: {
      kind: "profile",
      snapshot,
      profiles: [{ id: profile, name: "Work" }],
      reconnecting: false,
      pending: [],
      canWrite: true,
    } as TaskGraphContext["view"],
    ...overrides,
  };
}

const requestFn = (ctx: TaskGraphContext) =>
  ctx.scope?.request as ReturnType<typeof vi.fn>;
const commitFn = (ctx: TaskGraphContext) =>
  ctx.scope?.commit as ReturnType<typeof vi.fn>;

it("returns ok for both read-write and read-only authorized sessions", async () => {
  for (const canWrite of [true, false]) {
    const ctx = contextOf({
      view: {
        kind: "profile",
        snapshot,
        profiles: [{ id: profile, name: "Work" }],
        reconnecting: false,
        pending: [],
        canWrite,
      } as TaskGraphContext["view"],
    });
    const result = await readFencedTaskGraph(() => ctx, profile, id("top"));
    expect(result).toEqual({ kind: "ok", report: sampleReport });
    expect(requestFn(ctx)).toHaveBeenCalledTimes(1);
  }
});

it("refuses before sending when aborted or scope/state does not match", async () => {
  const controller = new AbortController();
  controller.abort();
  const base = contextOf();
  expect(
    await readFencedTaskGraph(() => base, profile, id("top"), {
      options: { signal: controller.signal },
    }),
  ).toEqual({ kind: "aborted" });
  expect(requestFn(base)).not.toHaveBeenCalled();

  for (const ctx of [
    contextOf({ scope: undefined }),
    contextOf({
      view: { ...base.view, reconnecting: true } as TaskGraphContext["view"],
    }),
    contextOf({
      view: { ...base.view, signingOut: true } as TaskGraphContext["view"],
    }),
    contextOf({
      view: { kind: "signedOut" } as TaskGraphContext["view"],
    }),
  ]) {
    expect(await readFencedTaskGraph(() => ctx, profile, id("top"))).toEqual({
      kind: "stale_scope",
    });
  }
  expect(
    await readFencedTaskGraph(
      () => base,
      "other-profile" as ProfileId,
      id("top"),
    ),
  ).toEqual({ kind: "stale_scope" });
});

it("fences post-await results on accessVersion, connection, scope, and commit", async () => {
  const initial = contextOf();
  let current = initial;
  requestFn(initial).mockImplementationOnce(async () => {
    current = { ...initial, accessVersion: initial.accessVersion + 1 };
    return sampleReport;
  });
  expect(await readFencedTaskGraph(() => current, profile, id("top"))).toEqual({
    kind: "stale_scope",
  });

  const initialConn = contextOf();
  let currentConn = initialConn;
  requestFn(initialConn).mockImplementationOnce(async () => {
    currentConn = {
      ...initialConn,
      connection: { id: "conn-2" } as unknown as DesktopConnection,
    };
    return sampleReport;
  });
  expect(
    await readFencedTaskGraph(() => currentConn, profile, id("top")),
  ).toEqual({ kind: "stale_scope" });

  const uncommit = contextOf();
  commitFn(uncommit).mockReturnValueOnce(false);
  expect(await readFencedTaskGraph(() => uncommit, profile, id("top"))).toEqual(
    { kind: "stale_scope" },
  );
});

it("maps 404 to not_found, 401 to onCredentialRejected + stale_scope, and 500/aborts properly", async () => {
  const notFound = contextOf();
  requestFn(notFound).mockRejectedValueOnce(
    new HttpRefusal(404, { message: "Task missing" }),
  );
  expect(await readFencedTaskGraph(() => notFound, profile, id("top"))).toEqual(
    { kind: "not_found", message: "Task missing" },
  );

  const serverError = contextOf();
  requestFn(serverError).mockRejectedValueOnce(
    new HttpRefusal(500, { message: "Database busy" }),
  );
  expect(
    await readFencedTaskGraph(() => serverError, profile, id("top")),
  ).toEqual({ kind: "failed", message: "Database busy" });

  const rejected = vi.fn();
  const unauth = contextOf();
  requestFn(unauth).mockRejectedValueOnce(
    new HttpRefusal(401, { message: "Expired" }),
  );
  expect(
    await readFencedTaskGraph(() => unauth, profile, id("top"), {
      onCredentialRejected: rejected,
    }),
  ).toEqual({ kind: "stale_scope" });
  expect(rejected).toHaveBeenCalledTimes(1);

  const staleRejected = vi.fn();
  const initialStale = contextOf();
  let currentStale = initialStale;
  requestFn(initialStale).mockImplementationOnce(async () => {
    currentStale = { ...initialStale, accessVersion: 99 };
    throw new HttpRefusal(401, { message: "Expired" });
  });
  expect(
    await readFencedTaskGraph(() => currentStale, profile, id("top"), {
      onCredentialRejected: staleRejected,
    }),
  ).toEqual({ kind: "stale_scope" });
  expect(staleRejected).not.toHaveBeenCalled();

  const abortedCtx = contextOf();
  requestFn(abortedCtx).mockRejectedValueOnce(
    new ClientFailure({ code: "cancelled", exitCode: 1 }, "Request aborted"),
  );
  expect(
    await readFencedTaskGraph(() => abortedCtx, profile, id("top")),
  ).toEqual({ kind: "aborted" });
});
