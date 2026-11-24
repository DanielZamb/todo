import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "@effect/vitest";
import type { DiagnosticsSnapshot } from "@todo/profiler";
import {
  frame,
  full,
  home,
  openFeed,
  refuse,
  unauthorized,
  work,
} from "../../../packages/client-core/test/sync-fixture.ts";
import { desktopHttpPipe } from "../desktop/http-pipe.ts";
import { connectDesktop } from "../src/session/connection.ts";
import { createDesktopSession } from "../src/session/session.ts";
import {
  createAdminScopeStore,
  type DiagnosticsAccess,
  readDesktopDiagnostics,
} from "../src/session/session-diagnostics.ts";
import { removals } from "./auth-rule-removals.ts";
import { at, setup, signedIn, source } from "./auth-session-cases.ts";
import { taskRuleRemovals } from "./task-rule-removals.ts";

function sampleSnapshot(
  overrides: Partial<DiagnosticsSnapshot> = {},
): DiagnosticsSnapshot {
  return {
    generated_at: "2026-11-24T12:00:00.000Z" as never,
    poll_interval_ms: 1000,
    runtime: {
      version: "1.0.0-test",
      started_at: "2026-11-24T11:00:00.000Z" as never,
      uptime_seconds: 3600,
      memory_bytes: 16_777_216,
    },
    profiles: [
      { id: "work" as never, name: "Work" },
      { id: "home" as never, name: "Home" },
    ],
    deleted_profiles: [],
    storage: {
      database_bytes: 65_536,
      wal_bytes: 4096,
      snapshot_bytes: 8192,
      external_id_tasks: 2,
      attachments: 1,
      attachment_store_bytes: 1024,
      last_snapshot: null,
      restore_generation: "G",
      journal_pending: false,
      tables: [{ name: "tasks", count: 4 }],
      entities: [
        {
          profile: "work" as never,
          tasks: 4,
          projects: 1,
          tags: 2,
          series: 0,
          occurrences: 0,
        },
      ],
    },
    operations: {
      total: 10,
      committed: 9,
      rejected: 1,
      window_seconds: 60,
      per_second: 0.15,
      samples: [0, 1],
      recent: [],
    },
    clients: [],
    credentials: [],
    errors: [],
    latency: {
      window_seconds: 300,
      capacity: 2048,
      routes: [],
      samples: [2.5],
    },
    scheduler: {
      next_wake_at: null,
      pending_reminders: 0,
      last_reminder_fired: null,
    },
    omitted: {},
    ...overrides,
  };
}

function diagnosticsResponse(snapshot: DiagnosticsSnapshot) {
  return Response.json(snapshot, {
    headers: {
      "X-Todo-Contract-Major": "1",
      "Cache-Control": "no-store",
    },
  });
}

it("keeps session.ts and all new/touched files under 600 lines, preserves all 17 removal markers, and follows CSS/ui-sdk rules", () => {
  const sessionUrl = new URL("../src/session/session.ts", import.meta.url);
  const text = readFileSync(sessionUrl, "utf8");
  const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  assert.ok(lines < 600, `Expected session.ts < 600 lines, got ${lines}`);
  const target = "apps/electron/src/session/session.ts";
  const all = [...removals, ...taskRuleRemovals].filter(
    (entry) => entry.source === target,
  );
  assert.equal(all.length, 17);
  for (const entry of all) {
    const matches = [...text.matchAll(new RegExp(entry.marker, "gu"))];
    assert.equal(
      matches.length,
      1,
      `Marker ${entry.name} expected 1 match, got ${matches.length}`,
    );
  }

  const css = readFileSync(
    new URL("../src/shell/diagnostics.css", import.meta.url),
    "utf8",
  );
  assert.equal(css.includes("--warning"), false);
  assert.equal(css.includes("--tint-warning"), false);

  for (const rel of [
    "../src/session/connection.ts",
    "../src/session/session-diagnostics.ts",
    "../src/session/session-types.ts",
    "../src/session/session.ts",
    "../src/shell/diagnostics-view.tsx",
    "../src/shell/diagnostics-panes.tsx",
    "../src/shell/diagnostics-profiler-pane.tsx",
    "../src/shell/diagnostics-pane-primitives.tsx",
    "../src/shell/diagnostics-state.ts",
    "../src/shell/diagnostics-format.ts",
    "../src/shell/diagnostics-interactions.ts",
    "../src/tasks/workspace.tsx",
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), "utf8");
    const count = src.split("\n").length - (src.endsWith("\n") ? 1 : 0);
    assert.ok(count < 600, `Expected ${rel} < 600 lines, got ${count}`);
    if (rel.includes("/shell/")) {
      assert.doesNotMatch(
        src,
        /role=["'](?:dialog|tablist|tab|tabpanel|switch)["']/u,
      );
    }
  }
});

it("wires GET /diagnostics and ?detail=true on a dedicated admin client closed with connection", async () => {
  const seen: string[] = [];
  let aborted = false;
  const inflightStarted = Promise.withResolvers<void>();
  const holdInflight = Promise.withResolvers<Response>();
  const endpoint = {
    origin: "http://127.0.0.1:52301",
    pin: "diag",
    databaseIdentity: "same",
  };
  const pipe = desktopHttpPipe(
    () => endpoint,
    async (url, init) => {
      seen.push(`${init.method} ${url.pathname}${url.search}`);
      if (url.searchParams.get("detail") === "true") {
        init.signal?.addEventListener("abort", () => {
          aborted = true;
        });
        inflightStarted.resolve();
        return holdInflight.promise;
      }
      return diagnosticsResponse(sampleSnapshot());
    },
  );
  const bridge = {
    endpoint: async () => endpoint,
    credential: {
      read: async () => null,
      store: async () => {},
      clear: async () => {},
    },
    copyText: async () => {},
    setCompact: async () => {},
    http: {
      open: (req: unknown) => pipe.open(req),
      read: (ex: unknown) => pipe.read(ex),
      cancel: async (ex: unknown) => pipe.cancel(ex),
    },
  };
  const conn = connectDesktop(bridge as never, endpoint);
  const reply = await conn.admin
    .setScope({ credential: "tok_owner", profile: null })
    .request((api) => api.diagnostics.read({ query: {} }));
  assert.equal(reply.body.runtime.version, "1.0.0-test");
  const pending = conn.admin
    .setScope({ credential: "tok_owner", profile: null })
    .request((api) => api.diagnostics.read({ query: { detail: "true" } }));
  await inflightStarted.promise;
  conn.close();
  await assert.rejects(pending);
  assert.equal(aborted, true);
  assert.deepEqual(seen, ["GET /diagnostics", "GET /diagnostics?detail=true"]);
  holdInflight.resolve(diagnosticsResponse(sampleSnapshot()));
});

it("clears AdminScopeState on both reconnect paths and preserves session on 403 while clearing on 401", async () => {
  let diagMode: "ok" | "forbidden" | "unauthorized" | "offline" = "ok";
  let profileListEmpty = false;
  let currentPeer: "A" | "B" = "A";
  const diagRequests: string[] = [];
  let endpoint = {
    origin: "http://127.0.0.1:52310",
    pin: "first",
    databaseIdentity: "same",
  };
  const secondEndpoint = {
    ...endpoint,
    origin: "http://127.0.0.1:52311",
    pin: "second",
  };
  let saved: string | null = "tok_owner";
  const pipe = desktopHttpPipe(
    () => endpoint,
    async (url, init) => {
      const peer = url.origin === endpoint.origin ? currentPeer : "B";
      if (url.pathname === "/profiles") {
        if (profileListEmpty) {
          return Response.json([], {
            headers: { "X-Todo-Contract-Major": "1" },
          });
        }
        return Response.json(
          [
            { ...work, name: "Work", open_task_count: 1, inbox_task_count: 0 },
            { ...home, name: "Home", open_task_count: 1, inbox_task_count: 0 },
          ],
          { headers: { "X-Todo-Contract-Major": "1" } },
        );
      }
      if (url.pathname === "/diagnostics") {
        diagRequests.push(`${peer} ${url.pathname}${url.search}`);
        if (diagMode === "forbidden")
          return refuse(403, {
            _tag: "Forbidden",
            message: "Owner required",
            exit_code: 3,
            exit_meaning: "not found or auth missing",
          })();
        if (diagMode === "unauthorized") return unauthorized();
        if (diagMode === "offline") throw new Error("server down");
        return diagnosticsResponse(
          sampleSnapshot({
            runtime: {
              version: peer,
              started_at: "2026-11-24T11:00:00.000Z" as never,
              uptime_seconds: 100,
              memory_bytes: 2048,
            },
          }),
        );
      }
      if (url.pathname.endsWith("/patches")) {
        const profile = url.pathname.includes("/work/") ? work : home;
        return openFeed(
          frame(
            full({
              profile,
              cursor: `${peer}-cursor`,
              generation: "G",
              seq: 1,
              tasks: [],
            }),
          ),
        ).respond();
      }
      throw new Error(`Unexpected path ${init.method} ${url.pathname}`);
    },
  );
  const bridge = {
    async endpoint() {
      return endpoint;
    },
    credential: {
      read: async () => saved,
      store: async (value: string) => {
        saved = value;
      },
      clear: async () => {
        saved = null;
      },
    },
    copyText: async () => {},
    setCompact: async () => {},
    http: {
      open: (req: unknown) => pipe.open(req),
      read: (ex: unknown) => pipe.read(ex),
      cancel: async (ex: unknown) => pipe.cancel(ex),
    },
  };
  const model = createDesktopSession(bridge as never);
  try {
    await model.restore();
    model.choose(work.id, source);
    await at(model, "A-cursor");

    const ok = await model.readDiagnostics(true);
    assert.equal(ok.kind, "ok");
    if (ok.kind === "ok") assert.equal(ok.snapshot.runtime.version, "A");

    diagMode = "forbidden";
    const refused = await model.readDiagnostics(false);
    assert.deepEqual(refused, {
      kind: "forbidden",
      message: "Diagnostics requires an Owner session.",
    });
    assert.equal(model.getView().kind, "profile");
    assert.equal(saved, "tok_owner");

    diagMode = "ok";
    currentPeer = "B";
    endpoint = secondEndpoint;
    await model.reconnect(source);
    await at(model, "B-cursor");
    const afterReconnect = await model.readDiagnostics(false);
    assert.equal(afterReconnect.kind, "ok");
    if (afterReconnect.kind === "ok")
      assert.equal(afterReconnect.snapshot.runtime.version, "B");

    profileListEmpty = true;
    await model.reconnect(source);
    assert.equal(model.getView().kind, "choosing");
    const onChoosing = await model.readDiagnostics(false);
    assert.equal(onChoosing.kind, "ok");

    diagMode = "unauthorized";
    const expired = await model.readDiagnostics(false);
    assert.equal(expired.kind, "unauthorized");
    assert.equal(model.getView().kind, "signedOut");
    assert.equal(saved, null);
    const signedOutRead = await model.readDiagnostics(false);
    assert.equal(signedOutRead.kind, "unavailable");

    assert.deepEqual(diagRequests, [
      "A /diagnostics?detail=true",
      "A /diagnostics",
      "B /diagnostics",
      "B /diagnostics",
      "B /diagnostics",
    ]);
  } finally {
    model.close();
  }
});

it("fences late 401/200 replies across accessVersion switch, reconnect, abort, and signOut", async () => {
  let holdDiag: ReturnType<typeof Promise.withResolvers<Response>> | undefined;
  const diagStarted = Promise.withResolvers<void>();
  let holdReconnectProfiles:
    | ReturnType<typeof Promise.withResolvers<Response>>
    | undefined;
  const endpoint = {
    origin: "http://127.0.0.1:52320",
    pin: "fence",
    databaseIdentity: "same",
  };
  let saved: string | null = "tok_owner";
  const pipe = desktopHttpPipe(
    () => endpoint,
    async (url) => {
      if (url.pathname === "/profiles") {
        if (holdReconnectProfiles) return holdReconnectProfiles.promise;
        return Response.json(
          [
            { ...work, name: "Work", open_task_count: 1, inbox_task_count: 0 },
            { ...home, name: "Home", open_task_count: 1, inbox_task_count: 0 },
          ],
          { headers: { "X-Todo-Contract-Major": "1" } },
        );
      }
      if (url.pathname === "/diagnostics") {
        holdDiag = Promise.withResolvers<Response>();
        diagStarted.resolve();
        return holdDiag.promise;
      }
      if (url.pathname.endsWith("/patches")) {
        const profile = url.pathname.includes("/work/") ? work : home;
        return openFeed(
          frame(
            full({
              profile,
              cursor: `c-${profile.id}`,
              generation: "G",
              seq: 1,
              tasks: [],
            }),
          ),
        ).respond();
      }
      throw new Error(`Unexpected path ${url.pathname}`);
    },
  );
  const bridge = {
    endpoint: async () => endpoint,
    credential: {
      read: async () => saved,
      store: async (value: string) => {
        saved = value;
      },
      clear: async () => {
        saved = null;
      },
    },
    copyText: async () => {},
    setCompact: async () => {},
    http: {
      open: (req: unknown) => pipe.open(req),
      read: (ex: unknown) => pipe.read(ex),
      cancel: async (ex: unknown) => pipe.cancel(ex),
    },
  };
  const model = createDesktopSession(bridge as never);
  try {
    await model.restore();
    model.choose(work.id, source);
    await at(model, "c-work");

    const staleBySwitch = model.readDiagnostics(false);
    await diagStarted.promise;
    model.choose(home.id, source);
    await at(model, "c-home");
    holdDiag?.resolve(unauthorized());
    assert.deepEqual(await staleBySwitch, { kind: "stale" });
    assert.equal(model.getView().kind, "profile");
    assert.equal(saved, "tok_owner");

    holdReconnectProfiles = Promise.withResolvers<Response>();
    const reconnecting = model.reconnect(source);
    assert.deepEqual(await model.readDiagnostics(false), {
      kind: "unavailable",
      message: "Diagnostics is paused while reconnecting.",
    });
    holdReconnectProfiles.resolve(
      Response.json(
        [{ ...home, name: "Home", open_task_count: 1, inbox_task_count: 0 }],
        { headers: { "X-Todo-Contract-Major": "1" } },
      ),
    );
    await reconnecting;
  } finally {
    holdDiag?.resolve(diagnosticsResponse(sampleSnapshot()));
    model.close();
  }

  const fixture = setup();
  const model2 = createDesktopSession(fixture.bridge);
  try {
    await signedIn(model2);
    assert.equal((await model2.readDiagnostics()).kind, "error");
    const preAborted = new AbortController();
    preAborted.abort();
    assert.deepEqual(
      await model2.readDiagnostics(false, { signal: preAborted.signal }),
      { kind: "stale" },
    );

    const hold = fixture.holdClear();
    const signing = model2.signOut(source);
    assert.deepEqual(await model2.readDiagnostics(), {
      kind: "unavailable",
      message: "Diagnostics is unavailable while signed out.",
    });
    hold();
    await signing;
  } finally {
    model2.close();
  }
});

it("enforces individual AdminScopeState fence checks across connection, credential, version, flags, and abort", async () => {
  const endpointA = {
    origin: "http://127.0.0.1:52330",
    pin: "a",
    databaseIdentity: "same",
  };
  const endpointB = {
    origin: "http://127.0.0.1:52331",
    pin: "b",
    databaseIdentity: "same",
  };
  let nextReply: () => Promise<Response> = async () =>
    diagnosticsResponse(sampleSnapshot());
  const makePipe = (ep: typeof endpointA) =>
    desktopHttpPipe(
      () => ep,
      async () => nextReply(),
    );
  const pipeA = makePipe(endpointA);
  const pipeB = makePipe(endpointB);
  const makeBridge = (
    ep: typeof endpointA,
    pipe: ReturnType<typeof makePipe>,
  ) => ({
    endpoint: async () => ep,
    credential: {
      read: async () => null,
      store: async () => {},
      clear: async () => {},
    },
    copyText: async () => {},
    setCompact: async () => {},
    http: {
      open: (req: unknown) => pipe.open(req),
      read: (ex: unknown) => pipe.read(ex),
      cancel: async (ex: unknown) => pipe.cancel(ex),
    },
  });

  const connA = connectDesktop(
    makeBridge(endpointA, pipeA) as never,
    endpointA,
  );
  const connB = connectDesktop(
    makeBridge(endpointB, pipeB) as never,
    endpointB,
  );
  try {
    const adminScope = createAdminScopeStore();
    let access: DiagnosticsAccess = {
      accessVersion: 1,
      connection: connA,
      credential: "ses_a",
      signingOut: false,
      reconnecting: false,
    };
    let rejectedCount = 0;
    const ctx = {
      adminScope,
      readAccess: () => access,
      onRejectedCredential: async () => {
        rejectedCount++;
      },
    };

    const cases: Array<{
      name: string;
      mutate: () => void;
      controller?: AbortController;
    }> = [
      {
        name: "accessVersion",
        mutate: () => {
          access = { ...access, accessVersion: 2 };
        },
      },
      {
        name: "connection",
        mutate: () => {
          access = { ...access, connection: connB };
        },
      },
      {
        name: "credential",
        mutate: () => {
          access = { ...access, credential: "ses_b" };
        },
      },
      {
        name: "signingOut",
        mutate: () => {
          access = { ...access, signingOut: true };
        },
      },
      {
        name: "reconnecting",
        mutate: () => {
          access = { ...access, reconnecting: true };
        },
      },
      {
        name: "adminScope.clear",
        mutate: () => {
          adminScope.clear();
        },
      },
    ];

    for (const c of cases) {
      adminScope.clear();
      access = {
        accessVersion: 1,
        connection: connA,
        credential: "ses_a",
        signingOut: false,
        reconnecting: false,
      };
      const hold = Promise.withResolvers<Response>();
      const entered = Promise.withResolvers<void>();
      nextReply = () => {
        entered.resolve();
        return hold.promise;
      };
      const read = readDesktopDiagnostics(ctx, false);
      await entered.promise;
      c.mutate();
      hold.resolve(diagnosticsResponse(sampleSnapshot()));
      assert.deepEqual(await read, { kind: "stale" }, c.name);
      assert.equal(rejectedCount, 0, `${c.name} must not clearRejected`);
    }

    // Mid-flight AbortSignal returns stale even if signal aborted after request resolved
    adminScope.clear();
    access = {
      accessVersion: 1,
      connection: connA,
      credential: "ses_a",
      signingOut: false,
      reconnecting: false,
    };
    const abortCtrl = new AbortController();
    nextReply = async () => {
      const snap = sampleSnapshot();
      abortCtrl.abort();
      return diagnosticsResponse(snap);
    };
    const abortedRead = await readDesktopDiagnostics(ctx, false, {
      signal: abortCtrl.signal,
    });
    assert.deepEqual(abortedRead, { kind: "stale" });

    // Signing out with held DELETE /auth/session blocks pre-flight diagnostics
    const holdSignOut = Promise.withResolvers<Response>();
    const signOutStarted = Promise.withResolvers<void>();
    let savedSess: string | null = "ses_owner";
    const signOutPipe = desktopHttpPipe(
      () => endpointA,
      async (url, init) => {
        if (url.pathname === "/profiles")
          return Response.json(
            [
              {
                ...work,
                name: "Work",
                open_task_count: 1,
                inbox_task_count: 0,
              },
            ],
            { headers: { "X-Todo-Contract-Major": "1" } },
          );
        if (url.pathname === "/auth/session" && init.method === "DELETE") {
          signOutStarted.resolve();
          return holdSignOut.promise;
        }
        if (url.pathname.endsWith("/patches"))
          return openFeed(
            frame(
              full({
                profile: work,
                cursor: "s-work",
                generation: "G",
                seq: 1,
                tasks: [],
              }),
            ),
          ).respond();
        return unauthorized();
      },
    );
    const sBridge = {
      endpoint: async () => endpointA,
      credential: {
        read: async () => savedSess,
        store: async (v: string) => {
          savedSess = v;
        },
        clear: async () => {
          savedSess = null;
        },
      },
      copyText: async () => {},
      setCompact: async () => {},
      http: {
        open: (req: unknown) => signOutPipe.open(req),
        read: (ex: unknown) => signOutPipe.read(ex),
        cancel: async (ex: unknown) => signOutPipe.cancel(ex),
      },
    };
    const sModel = createDesktopSession(sBridge as never);
    try {
      await sModel.restore();
      await at(sModel, "s-work");
      const signingOutPromise = sModel.signOut(source);
      await signOutStarted.promise;
      assert.deepEqual(await sModel.readDiagnostics(false), {
        kind: "unavailable",
        message: "Diagnostics is paused while signing out.",
      });
      holdSignOut.resolve(
        new Response(null, {
          status: 204,
          headers: { "X-Todo-Contract-Major": "1" },
        }),
      );
      await signingOutPromise;
    } finally {
      sModel.close();
    }
  } finally {
    connA.close();
    connB.close();
  }
});
