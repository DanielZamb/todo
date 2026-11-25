import { expect, it } from "@effect/vitest";
import { createClient } from "@todo/client-core";
import { CONTRACT_MAJOR } from "@todo/contract";
import { StrictMode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { DesktopConnection } from "../session/connection.ts";
import {
  classifyCompatibilityError,
  createCompatibilityBridge,
  evaluateProfilesCompatibility,
} from "../session/session-compatibility.ts";
import { createAdminScopeStore } from "../session/session-diagnostics.ts";
import type { Profile, View } from "../session/session-types.ts";
import type { ShellProfiler } from "../shell/interaction.ts";
import {
  profileDisplayLabel,
  ReachabilitySettings,
} from "./reachability-settings.tsx";
import {
  createReachabilityController,
  DEFAULT_PROFILE_STORAGE_KEY,
  resolveDefaultProfileId,
  SERVER_URL_STORAGE_KEY,
  type SettingsStorage,
  validateServerUrl,
} from "./reachability-state.ts";
import { settingsReachabilityInteraction } from "./settings-interactions.ts";

function makeMemoryStorage(): SettingsStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

type Started = {
  readonly category: {
    readonly inventory_id: string;
    readonly subtype: string;
  };
  readonly committed: Array<{ readonly outcome?: string }>;
  readonly ended: string[];
};

function createTestProfiler(): {
  readonly profiler: ShellProfiler;
  readonly started: Started[];
} {
  const started: Started[] = [];
  const profiler = {
    startInteraction(category: {
      readonly inventory_id: string;
      readonly subtype: string;
    }) {
      const entry: Started = { category, committed: [], ended: [] };
      started.push(entry);
      return {
        request: (signal?: AbortSignal) => ({
          ...(signal === undefined ? {} : { signal }),
          trace: {
            trace_id: "trace-compat" as never,
            action_id: "action-compat" as never,
            request_id: "req-compat" as never,
          },
        }),
        startSpan: () => () => {},
        modelPublished: () => {},
        resultCommitted: (res: { readonly outcome?: string }) =>
          entry.committed.push(res),
        end: (reason: string) => entry.ended.push(reason),
      };
    },
    observeSpan: () => {},
    observeRequest: () => {},
  } as unknown as ShellProfiler;
  return { profiler, started };
}

const origin = "http://127.0.0.1:4100";
const timestamp = "2026-11-24T12:00:00Z";
const profiles: readonly Profile[] = [
  { id: "work" as Profile["id"], name: "Work" },
  { id: "home" as Profile["id"], name: "Home" },
];
const profileFixtures = [
  {
    id: "work",
    name: "Work",
    created_at: timestamp,
    updated_at: timestamp,
    open_task_count: 1,
    inbox_task_count: 0,
  },
  {
    id: "home",
    name: "Home",
    created_at: timestamp,
    updated_at: timestamp,
    open_task_count: 0,
    inbox_task_count: 0,
  },
];

function jsonReply(
  body: unknown,
  status = 200,
  major = String(CONTRACT_MAJOR),
) {
  return Response.json(body, {
    status,
    headers: { "X-Todo-Contract-Major": major },
  });
}

function makeBridgeFixture(
  http: Parameters<typeof createClient>[0]["http"],
  initial?: {
    accessVersion?: number;
    credential?: string;
    signingOut?: boolean;
    connected?: boolean;
  },
) {
  const client = createClient({ baseUrl: origin, http });
  const connection = {
    endpoint: { origin },
    admin: client,
    authority: client,
    data: client,
    close: () => client.signOut(),
  } as unknown as DesktopConnection;
  const adminScope = createAdminScopeStore();
  let state = {
    view: {
      kind: "choosing",
      profiles,
      signingOut: initial?.signingOut ?? false,
    } as unknown as View,
    connection: initial?.connected === false ? undefined : connection,
    credential:
      initial && "credential" in initial ? initial.credential : "ses_owner",
    accessVersion: initial?.accessVersion ?? 1,
  };
  const bridge = createCompatibilityBridge({
    getState: () => state,
    adminScope,
  });
  return {
    bridge,
    connection,
    setState(patch: Partial<typeof state>) {
      state = { ...state, ...patch };
    },
  };
}

it("validates I28 serverURL origins, clears prior compatibility, and aborts in-flight checks on save", async () => {
  expect(validateServerUrl("")).toEqual({ ok: true, url: "" });
  expect(validateServerUrl("http://127.0.0.1:4100/")).toEqual({
    ok: true,
    url: "http://127.0.0.1:4100",
  });
  expect(validateServerUrl("https://todo.example.com")).toEqual({
    ok: true,
    url: "https://todo.example.com",
  });
  expect(validateServerUrl("javascript:alert(1)")).toEqual({
    ok: false,
    error: "Server URL must use http:// or https://.",
  });
  expect(validateServerUrl("ftp://todo.example.com")).toEqual({
    ok: false,
    error: "Server URL must use http:// or https://.",
  });
  expect(validateServerUrl("http://user:pass@127.0.0.1:4100").ok).toBe(false);
  expect(validateServerUrl("http://127.0.0.1:4100/api").ok).toBe(false);
  expect(validateServerUrl("http://127.0.0.1:4100/?a=1").ok).toBe(false);
  expect(validateServerUrl("not a url").ok).toBe(false);

  const storage = makeMemoryStorage();
  const { profiler, started } = createTestProfiler();
  let abortObserved = false;
  let resolveSlow!: () => void;

  const controller = createReachabilityController({
    storage,
    profiles,
    activeOrigin: origin,
    profiler,
    checkCompatibility: (_target, opts) =>
      new Promise((resolve) => {
        opts?.signal?.addEventListener("abort", () => {
          abortObserved = true;
        });
        resolveSlow = () =>
          resolve({
            kind: "compatible",
            origin,
            contractMajor: CONTRACT_MAJOR,
            profileCount: 2,
          });
      }),
  });

  // Invalid URL records failed I28 serverURL without touching storage.
  expect(controller.saveServerUrl("http://bad/path", new Event("submit"))).toBe(
    false,
  );
  expect(storage.getItem(SERVER_URL_STORAGE_KEY)).toBeNull();
  expect(controller.getState().serverUrlError).toContain("origin");

  // Save valid URL -> start slow check -> change saved URL mid-flight -> aborts slow check.
  expect(
    controller.saveServerUrl("https://sync.example.com/", new Event("submit")),
  ).toBe(true);
  expect(storage.getItem(SERVER_URL_STORAGE_KEY)).toBe(
    "https://sync.example.com",
  );
  const checkPromise = controller.runCompatibilityCheck(new Event("click"));
  expect(controller.getState().checking).toBe(true);
  expect(started.map((s) => [s.category, s.ended[0]])).toEqual([
    [settingsReachabilityInteraction.serverURL, "failed"],
    [settingsReachabilityInteraction.serverURL, "completed"],
    [settingsReachabilityInteraction.checkCompatibility, undefined],
  ]);
  expect(controller.saveServerUrl("", new Event("click"))).toBe(true);
  expect(abortObserved).toBe(true);
  expect(controller.getState().checking).toBe(false);
  expect(controller.getState().compatibility).toBeUndefined();
  expect(storage.getItem(SERVER_URL_STORAGE_KEY)).toBeNull();
  resolveSlow();
  await checkPromise;
  expect(controller.getState().compatibility).toBeUndefined();

  expect(started.map((s) => [s.category, s.ended])).toEqual([
    [settingsReachabilityInteraction.serverURL, ["failed"]],
    [settingsReachabilityInteraction.serverURL, ["completed"]],
    [settingsReachabilityInteraction.checkCompatibility, ["superseded"]],
    [settingsReachabilityInteraction.serverURL, ["completed"]],
  ]);
});

it("persists and clears I28 defaultProfile safely and supports live profile updates", () => {
  expect(resolveDefaultProfileId("home", profiles)).toBe("home");
  expect(resolveDefaultProfileId("unknown", profiles)).toBe("");
  expect(resolveDefaultProfileId(null, profiles)).toBe("");

  const storage = makeMemoryStorage();
  const { profiler, started } = createTestProfiler();
  const changed: string[] = [];
  let dynamicProfiles = [...profiles];

  const controller = createReachabilityController({
    storage,
    profiles: () => dynamicProfiles,
    profiler,
    onDefaultProfileChange: (id) => changed.push(id),
  });

  controller.selectDefaultProfile("home", new Event("change"));
  expect(storage.getItem(DEFAULT_PROFILE_STORAGE_KEY)).toBe("home");
  expect(controller.getState().defaultProfileId).toBe("home");

  // Selecting an unknown ID clears storage rather than storing dangling id.
  controller.selectDefaultProfile("ghost", new Event("change"));
  expect(storage.getItem(DEFAULT_PROFILE_STORAGE_KEY)).toBeNull();
  expect(controller.getState().defaultProfileId).toBe("");

  // Dynamic profile getter notices newly added profile.
  dynamicProfiles = [...profiles, { id: "ops" as Profile["id"], name: "Work" }];
  controller.selectDefaultProfile("ops", new Event("change"));
  expect(controller.getState().defaultProfileId).toBe("ops");
  expect(changed).toEqual(["home", "", "ops"]);
  expect(started.map((s) => s.category)).toEqual([
    settingsReachabilityInteraction.defaultProfile,
    settingsReachabilityInteraction.defaultProfile,
    settingsReachabilityInteraction.defaultProfile,
  ]);
});

it("verifies I28 checkCompatibility over in-memory createClient (compatible, incompatible, unreachable, unpinned origin, fences)", async () => {
  // Compatible GET /profiles with matching X-Todo-Contract-Major header.
  const okFixture = makeBridgeFixture(async (request) => {
    expect(request.url).toBe(`${origin}/profiles`);
    return jsonReply(profileFixtures);
  });
  expect(okFixture.bridge.getEndpointOrigin()).toBe(origin);
  expect(await okFixture.bridge.checkCompatibility()).toEqual({
    kind: "compatible",
    origin,
    contractMajor: CONTRACT_MAJOR,
    profileCount: 2,
  });

  // Unpinned requested origin refuses without firing HTTP request.
  let called = 0;
  const unpinnedFixture = makeBridgeFixture(async () => {
    called += 1;
    return jsonReply(profileFixtures);
  });
  const unpinned = await unpinnedFixture.bridge.checkCompatibility(
    "https://other.invalid",
  );
  expect(called).toBe(0);
  expect(unpinned.kind).toBe("unreachable");

  // Missing connection or signingOut refuses cleanly with 0 HTTP calls.
  const noConn = makeBridgeFixture(async () => jsonReply(profileFixtures), {
    connected: false,
  });
  expect((await noConn.bridge.checkCompatibility()).kind).toBe("unreachable");
  const signingOut = makeBridgeFixture(async () => jsonReply(profileFixtures), {
    signingOut: true,
  });
  expect((await signingOut.bridge.checkCompatibility()).kind).toBe(
    "unreachable",
  );

  // Wrong contract major header or malformed response decodes as incompatible.
  const wrongMajor = makeBridgeFixture(async () =>
    jsonReply(profileFixtures, 200, String(CONTRACT_MAJOR + 1)),
  );
  expect((await wrongMajor.bridge.checkCompatibility()).kind).toBe(
    "incompatible",
  );

  const malformedBody = makeBridgeFixture(async () =>
    jsonReply({ unexpected: true }),
  );
  expect((await malformedBody.bridge.checkCompatibility()).kind).toBe(
    "incompatible",
  );

  // Transport error classifies as unreachable.
  const down = makeBridgeFixture(async () => {
    throw new Error("ECONNREFUSED");
  });
  expect(await down.bridge.checkCompatibility()).toEqual({
    kind: "unreachable",
    origin,
    message: "Could not reach the Todo server.",
  });

  // Evaluate direct payload edge cases + classifyCompatibilityError.
  expect(evaluateProfilesCompatibility(origin, null).kind).toBe("incompatible");
  const abortController = new AbortController();
  abortController.abort();
  expect(
    classifyCompatibilityError(
      origin,
      new Error("ignored"),
      abortController.signal,
    ).kind,
  ).toBe("aborted");

  // Post-request accessVersion fence aborts stale reply cleanly.
  const fenced = makeBridgeFixture(async () => {
    fenced.setState({ accessVersion: 2 });
    return jsonReply(profileFixtures);
  });
  expect((await fenced.bridge.checkCompatibility()).kind).toBe("aborted");

  // Concurrent runCompatibilityCheck starts I28 interaction before awaiting, forwards trace + signal, supersedes the slow first check once, and completes the second.
  const storage = makeMemoryStorage();
  const { profiler, started } = createTestProfiler();
  let callIndex = 0;
  let resolveFirst!: () => void;
  let firstAborted = false;
  const receivedOptions: Array<Record<string, unknown> | undefined> = [];
  const controller = createReachabilityController({
    storage,
    profiles,
    activeOrigin: origin,
    checkCompatibility: (target, options) => {
      callIndex += 1;
      receivedOptions.push(options as Record<string, unknown> | undefined);
      if (callIndex === 1) {
        return new Promise((resolve) => {
          options?.signal?.addEventListener("abort", () => {
            firstAborted = true;
          });
          resolveFirst = () =>
            resolve({
              kind: "unreachable",
              origin: target ?? origin,
              message: "stale slow error",
            });
        });
      }
      return okFixture.bridge.checkCompatibility(target, options);
    },
    profiler,
  });
  let notifications = 0;
  const unsub = controller.subscribe(() => {
    notifications += 1;
  });
  const slowFirst = controller.runCompatibilityCheck(new Event("click"));
  expect(started).toHaveLength(1);
  expect(started[0]?.ended).toEqual([]);
  expect(receivedOptions[0]).toMatchObject({
    trace: {
      trace_id: "trace-compat",
      action_id: "action-compat",
      request_id: "req-compat",
    },
  });
  expect(receivedOptions[0]?.signal).toBeInstanceOf(AbortSignal);
  await controller.runCompatibilityCheck(new Event("click"));
  expect(firstAborted).toBe(true);
  expect(started[0]?.ended).toEqual(["superseded"]);
  expect(started[1]?.ended).toEqual(["completed"]);
  resolveFirst();
  await slowFirst;
  expect(started[0]?.ended).toEqual(["superseded"]);
  expect(controller.getState().compatibility?.kind).toBe("compatible");

  // Simulate React StrictMode mount -> dispose -> remount: listeners stay active.
  controller.dispose();
  notifications = 0;
  await controller.runCompatibilityCheck(new Event("click"));
  expect(notifications).toBeGreaterThan(0);
  expect(controller.getState().compatibility?.kind).toBe("compatible");
  expect(started.at(-1)).toMatchObject({
    category: { inventory_id: "I28", subtype: "checkCompatibility" },
    ended: ["completed"],
  });
  unsub();

  // Invalid serverUrlInput early exit records checkCompatibility failed without calling checkCompatibility.
  const invalidProfiler = createTestProfiler();
  let invalidCalls = 0;
  const invalidCtrl = createReachabilityController({
    storage: makeMemoryStorage(),
    profiles,
    activeOrigin: origin,
    profiler: invalidProfiler.profiler,
    checkCompatibility: async () => {
      invalidCalls += 1;
      return {
        kind: "compatible",
        origin,
        contractMajor: CONTRACT_MAJOR,
        profileCount: 2,
      };
    },
  });
  invalidCtrl.setServerUrlInput("http://invalid.example/bad-path");
  await invalidCtrl.runCompatibilityCheck(new Event("click"));
  expect(invalidCalls).toBe(0);
  expect(invalidProfiler.started).toHaveLength(1);
  expect(invalidProfiler.started[0]?.ended).toEqual(["failed"]);

  // result.kind === "aborted" and dispose() while in-flight supersede cleanly without double-ending.
  const abortedProfiler = createTestProfiler();
  const abortedCtrl = createReachabilityController({
    storage: makeMemoryStorage(),
    profiles,
    activeOrigin: origin,
    profiler: abortedProfiler.profiler,
    checkCompatibility: async () => ({ kind: "aborted" }),
  });
  await abortedCtrl.runCompatibilityCheck(new Event("click"));
  expect(abortedProfiler.started).toHaveLength(1);
  expect(abortedProfiler.started[0]?.ended).toEqual(["superseded"]);

  const disposeProfiler = createTestProfiler();
  let resolveDispose!: () => void;
  const disposeCtrl = createReachabilityController({
    storage: makeMemoryStorage(),
    profiles,
    activeOrigin: origin,
    profiler: disposeProfiler.profiler,
    checkCompatibility: () =>
      new Promise((resolve) => {
        resolveDispose = () =>
          resolve({
            kind: "compatible",
            origin,
            contractMajor: CONTRACT_MAJOR,
            profileCount: 2,
          });
      }),
  });
  const disposedRun = disposeCtrl.runCompatibilityCheck(new Event("click"));
  expect(disposeProfiler.started[0]?.ended).toEqual([]);
  disposeCtrl.dispose();
  expect(disposeProfiler.started[0]?.ended).toEqual(["superseded"]);
  resolveDispose();
  await disposedRun;
  expect(disposeProfiler.started[0]?.ended).toEqual(["superseded"]);
});

it("renders ReachabilitySettings inside StrictMode with duplicate profile disambiguation and disabled guards", () => {
  const firstDuplicate: Profile = { id: "p-1" as Profile["id"], name: "Work" };
  const secondDuplicate: Profile = { id: "p-2" as Profile["id"], name: "Work" };
  const duplicateProfiles: readonly Profile[] = [
    firstDuplicate,
    secondDuplicate,
  ];
  const mockSession = {
    getEndpointOrigin: () => origin,
    checkCompatibility: async () => ({ kind: "aborted" as const }),
  } as unknown as DesktopSession;

  const html = renderToStaticMarkup(
    <StrictMode>
      <ReachabilitySettings
        session={mockSession}
        profiles={duplicateProfiles}
        storage={makeMemoryStorage()}
        initial={{
          serverUrlInput: "http://127.0.0.1:4100",
          savedServerUrl: "http://127.0.0.1:4100",
          defaultProfileId: "p-2",
          compatibility: {
            kind: "compatible",
            origin,
            contractMajor: CONTRACT_MAJOR,
            profileCount: 2,
          },
        }}
      />
    </StrictMode>,
  );
  expect(profileDisplayLabel(duplicateProfiles, firstDuplicate)).toBe(
    "Work (p-1)",
  );
  expect(profileDisplayLabel(duplicateProfiles, secondDuplicate)).toBe(
    "Work (p-2)",
  );
  expect(html).toContain('data-testid="reachability-settings"');
  expect(html).toContain('data-testid="settings-server-url-save"');
  expect(html).toContain('data-testid="settings-server-url-reset"');
  expect(html).toContain('data-slot="select-trigger"');
  expect(html).toContain('data-testid="settings-default-profile"');
  expect(html).not.toContain("<select");
  expect(html).not.toContain("shell-control");
  expect(html).toContain("Work (p-2)");
  expect(html).toContain('data-testid="settings-compatibility-status"');
  expect(html).toContain(`contract v${CONTRACT_MAJOR}`);
  expect(html).toContain("2 profiles");
  expect(typeof ({} as DesktopBridge).copyText).toBe("undefined");
});
