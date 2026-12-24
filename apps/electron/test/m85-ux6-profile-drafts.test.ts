import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import type { ProfileSnapshot } from "@todo/client-core";
import { Task } from "@todo/contract";
import {
  type ComponentType,
  createElement,
  type ReactNode,
  type Ref,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import { work } from "../../../packages/client-core/test/sync-fixture.ts";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { isPrivate } from "../../../scripts/test-files.ts";
import { assetPolicy } from "../desktop/asset-policy.ts";
import {
  channels,
  type DesktopBridge,
  type DesktopEditorDraft,
  type DesktopProfileDraftSummary,
} from "../desktop/bridge.ts";
import { memoryCredentials } from "../desktop/credentials.ts";
import {
  createDesktopStateStore,
  createMemoryDesktopStateStore,
  DESKTOP_STATE_FILE,
  DESKTOP_STATE_VERSION,
  parseDesktopState,
} from "../desktop/desktop-state.ts";
import { installBridge } from "../desktop/ipc.ts";
import { createDesktopNativeRuntime } from "../desktop/native-runtime.ts";
import { createDesktopSession } from "../src/session/session.ts";
import { DEFAULT_PROFILE_STORAGE_KEY } from "../src/session/session-profile-selection.ts";
import type { Profile, ProfileId } from "../src/session/session-types.ts";
import { fixtureTask } from "../src/tasks/task-fixture.ts";
import { at, setup, source } from "./auth-session-cases.ts";

type HookInstance = {
  states: unknown[];
  refs: Array<{ current: unknown }>;
  callbacks: Array<{ fn: unknown; deps: readonly unknown[] | undefined }>;
  memos: Array<{ value: unknown; deps: readonly unknown[] | undefined }>;
  effects: Array<{
    deps: readonly unknown[] | undefined;
    cleanup: (() => void) | undefined;
  }>;
};

let hookCtx: {
  inst: HookInstance;
  stateIdx: number;
  refIdx: number;
  cbIdx: number;
  memoIdx: number;
  effIdx: number;
  rerender: () => void;
} | null = null;

function sameDeps(
  prev: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  if (!prev || !next) return false;
  if (prev.length !== next.length) return false;
  return prev.every((item, i) => Object.is(item, next[i]));
}

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const delegate = {
    state: actual.useState,
    ref: actual.useRef,
    callback: actual.useCallback,
    memo: actual.useMemo,
    effect: actual.useEffect,
    layoutEffect: actual.useLayoutEffect,
    syncStore: actual.useSyncExternalStore,
  };
  return {
    ...actual,
    useState: (initial: unknown) => {
      if (!hookCtx) return delegate.state(initial);
      const ctx = hookCtx;
      const idx = ctx.stateIdx++;
      if (!(idx in ctx.inst.states)) {
        ctx.inst.states[idx] =
          typeof initial === "function"
            ? (initial as () => unknown)()
            : initial;
      }
      const setState = (updater: unknown) => {
        const prev = ctx.inst.states[idx];
        const next =
          typeof updater === "function"
            ? (updater as (v: unknown) => unknown)(prev)
            : updater;
        if (!Object.is(prev, next)) {
          ctx.inst.states[idx] = next;
          ctx.rerender();
        }
      };
      return [ctx.inst.states[idx], setState];
    },
    useRef: (initial: unknown) => {
      if (!hookCtx) return delegate.ref(initial);
      const ctx = hookCtx;
      const idx = ctx.refIdx++;
      ctx.inst.refs[idx] ??= { current: initial };
      return ctx.inst.refs[idx];
    },
    useCallback: (fn: unknown, deps?: readonly unknown[]) => {
      if (!hookCtx) return delegate.callback(fn as never, deps ?? []);
      const ctx = hookCtx;
      const idx = ctx.cbIdx++;
      const existing = ctx.inst.callbacks[idx];
      if (existing && sameDeps(existing.deps, deps)) return existing.fn;
      ctx.inst.callbacks[idx] = { fn, deps };
      return fn;
    },
    useMemo: (factory: () => unknown, deps?: readonly unknown[]) => {
      if (!hookCtx) return delegate.memo(factory, deps ?? []);
      const ctx = hookCtx;
      const idx = ctx.memoIdx++;
      const existing = ctx.inst.memos[idx];
      if (existing && sameDeps(existing.deps, deps)) return existing.value;
      const value = factory();
      ctx.inst.memos[idx] = { value, deps };
      return value;
    },
    useEffect: (
      effect: () => undefined | (() => void),
      deps?: readonly unknown[],
    ) => {
      if (!hookCtx) return delegate.effect(effect, deps);
      const ctx = hookCtx;
      const idx = ctx.effIdx++;
      const prev = ctx.inst.effects[idx];
      if (!prev || !sameDeps(prev.deps, deps)) {
        prev?.cleanup?.();
        const cleanup = effect();
        ctx.inst.effects[idx] = {
          deps,
          cleanup: typeof cleanup === "function" ? cleanup : undefined,
        };
      }
    },
    useLayoutEffect: (
      effect: () => undefined | (() => void),
      deps?: readonly unknown[],
    ) => {
      if (!hookCtx) return delegate.layoutEffect(effect, deps);
    },
    useSyncExternalStore: (
      subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => unknown,
      getServerSnapshot?: () => unknown,
    ) => {
      if (!hookCtx) {
        return delegate.syncStore(subscribe, getSnapshot, getServerSnapshot);
      }
      return getSnapshot();
    },
  };
});

function runHook<Args, Result>(
  hook: (args: Args) => Result,
  initialArgs: Args,
) {
  const inst: HookInstance = {
    states: [],
    refs: [],
    callbacks: [],
    memos: [],
    effects: [],
  };
  let args = initialArgs;
  let result!: Result;
  let rendering = false;
  let dirty = false;

  function render(nextArgs = args) {
    args = nextArgs;
    if (rendering) {
      dirty = true;
      return result;
    }
    rendering = true;
    const prev = hookCtx;
    try {
      do {
        dirty = false;
        hookCtx = {
          inst,
          stateIdx: 0,
          refIdx: 0,
          cbIdx: 0,
          memoIdx: 0,
          effIdx: 0,
          rerender: () => {
            dirty = true;
            if (!rendering) render(args);
          },
        };
        result = hook(args);
      } while (dirty);
    } finally {
      hookCtx = prev;
      rendering = false;
    }
    return result;
  }

  function unmount() {
    for (const eff of inst.effects) eff.cleanup?.();
  }

  render(initialArgs);
  return {
    get current() {
      return result;
    },
    rerender: render,
    unmount,
  };
}

const repoRoot = resolve(import.meta.dirname, "../../..");

function lineCount(relPath: string): number {
  const text = readFileSync(join(repoRoot, relPath), "utf8");
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

function fakeWebContents(id: number, url: string) {
  const handlers = new Map<string, (e: unknown, v: unknown) => unknown>();
  const contents = {
    id,
    mainFrame: { url },
    isDestroyed: () => false,
    send: () => {},
    ipc: {
      handle(channel: string, fn: (e: unknown, v: unknown) => unknown) {
        handlers.set(channel, fn);
      },
    },
    session: {
      webRequest: { onBeforeRequest: () => {} },
      on: () => {},
      setPermissionCheckHandler: () => {},
      setPermissionRequestHandler: () => {},
    },
    setWindowOpenHandler: () => {},
    on: () => contents,
    once: () => contents,
  };
  return {
    contents,
    invoke(channel: string, value?: unknown, frameOverride?: unknown) {
      const fn = handlers.get(channel);
      if (!fn) throw new Error(`Missing handler for ${channel}`);
      return fn(
        {
          sender: contents,
          senderFrame: frameOverride ?? contents.mainFrame,
        },
        value,
      );
    },
  };
}

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

function installMockLocalStorage(initial: Record<string, string> = {}) {
  const prevDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage",
  );
  const storage = createMemoryStorage(initial);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
  });
  return {
    storage,
    restore() {
      if (prevDescriptor) {
        Object.defineProperty(globalThis, "localStorage", prevDescriptor);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
    },
  };
}

describe("M8-5 UX #6: Desktop state lastProfileId & editorDrafts", () => {
  it("persists lastProfileId and editorDrafts atomically, handles backward compatibility, and clears on sign-out/clearProfile", async () => {
    const scratch = createScratchDirectory("m85-ux6-state-");
    try {
      const userData = join(scratch.path, "user-data");
      const store = createDesktopStateStore({ userData, scratch: false });

      // Legacy state.json without lastProfileId or editorDrafts stays backward compatible.
      expect(
        parseDesktopState({
          version: DESKTOP_STATE_VERSION,
          profiles: {
            work: { quickAddDraft: "Legacy draft" },
          },
        }),
      ).toMatchObject({
        version: DESKTOP_STATE_VERSION,
        profiles: { work: { quickAddDraft: "Legacy draft" } },
      });

      expect(store.getLastProfileId()).toBeUndefined();
      store.setLastProfileId("work");
      store.setEditorDraft("home", {
        taskId: "t-1",
        title: "Book flights",
        updatedAt: "2026-11-30T10:00:00Z",
      });
      store.setQuickAddDraft("work", "Write release notes p1");
      expect(store.getLastProfileId()).toBe("work");

      const statePath = join(userData, DESKTOP_STATE_FILE);
      expect(existsSync(statePath)).toBe(true);
      expect(isPrivate(statePath)).toBe(true);

      const restarted = createDesktopStateStore({ userData, scratch: false });
      expect(restarted.getLastProfileId()).toBe("work");
      expect(restarted.getEditorDrafts("home")).toEqual({
        "t-1": {
          taskId: "t-1",
          title: "Book flights",
          updatedAt: "2026-11-30T10:00:00Z",
        },
      });
      expect(restarted.getDraftSummaries("work")).toEqual([
        {
          profileId: "home",
          hasQuickAddDraft: false,
          editorDraftCount: 1,
          editorDrafts: [
            {
              taskId: "t-1",
              title: "Book flights",
              updatedAt: "2026-11-30T10:00:00Z",
            },
          ],
        },
      ]);

      restarted.clearEditorDraft("home", "t-1");
      expect(restarted.getEditorDrafts("home")).toEqual({});

      // Clearing last active profile clears lastProfileId while preserving other profiles.
      restarted.clearProfile("work");
      expect(restarted.getLastProfileId()).toBeUndefined();

      // clearAll wipes profiles and lastProfileId cleanly.
      restarted.setEditorDraft("home", {
        taskId: "t-2",
        title: "Renew passport",
        updatedAt: "2026-11-30T11:00:00Z",
      });
      expect(restarted.getLastProfileId()).toBe("home");
      restarted.clearAll();
      expect(restarted.getLastProfileId()).toBeUndefined();
      expect(restarted.readState()).toEqual({
        version: DESKTOP_STATE_VERSION,
        profiles: {},
      });

      const mem = createMemoryDesktopStateStore();
      mem.setEditorDraft("home", {
        taskId: "t-mem",
        title: "Draft",
        updatedAt: "2026-11-30T11:00:00Z",
      });
      mem.clearAll();
      expect(mem.getLastProfileId()).toBeUndefined();
    } finally {
      scratch.remove();
    }
  });

  it("exposes validated IPC channels for lastProfileId, editorDrafts, and draftSummaries and clears on clearCredential", async () => {
    const scratch = createScratchDirectory("m85-ux6-ipc-");
    try {
      const appDir = join(scratch.path, "app");
      const userData = join(scratch.path, "user-data");
      mkdirSync(join(appDir, "dist/renderer"), { recursive: true });
      mkdirSync(userData, { recursive: true });
      const entry = pathToFileURL(
        join(appDir, "dist/renderer/index.html"),
      ).href;
      const policy = assetPolicy(entry, () => undefined);
      const runtime = createDesktopNativeRuntime({
        app: { on: () => {}, removeListener: () => {}, quit: () => {} },
        appName: "Todo",
        clipboard: {
          availableFormats: () => [],
          readBuffer: () => new Uint8Array(0),
        },
        dialog: {
          showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
        },
        menuApi: {
          buildFromTemplate: () => ({}),
          setApplicationMenu: () => {},
        },
        platform: "darwin",
        entry,
        preload: join(appDir, "preload.cjs"),
        userData,
        scratch: false,
        writeText: () => {},
        mainWindow: {
          isDestroyed: () => false,
          isMinimized: () => false,
          restore: () => {},
          show: () => {},
          hide: () => {},
          focus: () => {},
          on: () => {},
          removeListener: () => {},
        } as never,
        setMainCompact: () => {},
        createWindow: () => ({}) as never,
        onChildWindowCreated: () => {},
        diagnosticsWindow: {
          getWindow: () => undefined,
          open: async () => {},
          getAppearance: () => undefined,
          setAppearance: () => {},
          subscribeAppearance: () => () => {},
          notifyAuthCleared: () => {},
          subscribeAuthCleared: () => () => {},
          dispose: () => {},
        },
        notifications: { dispose: () => {} },
      });

      try {
        const wc = fakeWebContents(1, entry);
        installBridge({
          contents: wc.contents as never,
          policy,
          transport: {
            current: () => undefined,
            http: {
              open: async () => {
                throw new Error("unused");
              },
              read: async () => null,
              cancel: () => {},
              close: () => {},
            },
          } as never,
          credentials: memoryCredentials(),
          copyText: () => {},
          setCompact: () => {},
          observe: () => {},
          native: runtime.native,
        });

        expect(channels.stateGetLastProfileId).toBe(
          "todo:state:get-last-profile-id",
        );
        expect(channels.stateSetLastProfileId).toBe(
          "todo:state:set-last-profile-id",
        );
        expect(channels.stateSetEditorDraft).toBe(
          "todo:state:set-editor-draft",
        );
        expect(channels.stateClearEditorDraft).toBe(
          "todo:state:clear-editor-draft",
        );
        expect(channels.stateGetDraftSummaries).toBe(
          "todo:state:get-draft-summaries",
        );

        await wc.invoke(channels.stateSetLastProfileId, "home");
        expect(await wc.invoke(channels.stateGetLastProfileId)).toBe("home");

        await wc.invoke(channels.stateSetEditorDraft, {
          profileId: "work",
          draft: {
            taskId: "t-ipc",
            title: "Audit IPC",
            updatedAt: "2026-11-30T12:00:00Z",
          },
        });
        expect(await wc.invoke(channels.stateGetDraftSummaries)).toEqual([
          {
            profileId: "work",
            hasQuickAddDraft: false,
            editorDraftCount: 1,
            editorDrafts: [
              {
                taskId: "t-ipc",
                title: "Audit IPC",
                updatedAt: "2026-11-30T12:00:00Z",
              },
            ],
          },
        ]);

        await expect(
          wc.invoke(channels.stateSetLastProfileId, "__proto__"),
        ).rejects.toThrow();
        await expect(
          wc.invoke(channels.stateSetEditorDraft, {
            profileId: "work",
            draft: {
              taskId: "__proto__",
              title: "Bad",
              updatedAt: "2026-11-30T12:00:00Z",
            },
          }),
        ).rejects.toThrow();
        await expect(
          wc.invoke(channels.stateGetDraftSummaries, undefined, {
            url: "https://evil.invalid/",
          }),
        ).rejects.toThrow();

        await wc.invoke(channels.stateClearEditorDraft, {
          profileId: "work",
          taskId: "t-ipc",
        });
        expect(await wc.invoke(channels.stateGetDraftSummaries)).toEqual([]);

        await wc.invoke(channels.stateSetLastProfileId, "work");
        await wc.invoke(channels.clearCredential);
        expect(await wc.invoke(channels.stateGetLastProfileId)).toBeNull();
      } finally {
        runtime.dispose();
      }
    } finally {
      scratch.remove();
    }
  });
});

describe("M8-5 UX #6: Session initial profile auto-select & persistence", () => {
  function attachStateStoreToFixture(
    baseBridge: DesktopBridge,
    store: ReturnType<typeof createMemoryDesktopStateStore>,
  ): DesktopBridge {
    return {
      ...baseBridge,
      state: {
        getInitialSnapshot: async () => null,
        saveSnapshot: async () => {},
        getQuickAddDraft: async (pid) => store.getQuickAddDraft(pid),
        setQuickAddDraft: async (pid, draft) =>
          store.setQuickAddDraft(pid, draft),
        clearProfile: async (pid) => store.clearProfile(pid),
        getLastProfileId: async () => store.getLastProfileId() ?? null,
        setLastProfileId: async (pid) => store.setLastProfileId(pid),
        setEditorDraft: async (pid, draft) => store.setEditorDraft(pid, draft),
        clearEditorDraft: async (pid, taskId) =>
          store.clearEditorDraft(pid, taskId),
        getDraftSummaries: async () => store.getDraftSummaries(),
      },
    };
  }

  it("resolves initial profile as lastProfileId -> DEFAULT_PROFILE_STORAGE_KEY -> chooser and remembers selections", async () => {
    const sel = await vi.importActual<{
      resolveInitialProfileId(
        profiles: readonly Pick<Profile, "id">[],
        lastProfileId?: string | null,
        storage?: ReturnType<typeof createMemoryStorage>,
      ): ProfileId | undefined;
    }>("../src/session/session-profile-selection.ts");

    const two = [
      { id: "work" as ProfileId },
      { id: "home" as ProfileId },
    ] as const;
    expect(
      sel.resolveInitialProfileId(
        two,
        "home",
        createMemoryStorage({ [DEFAULT_PROFILE_STORAGE_KEY]: "work" }),
      ),
    ).toBe("home");
    expect(
      sel.resolveInitialProfileId(
        two,
        "deleted",
        createMemoryStorage({ [DEFAULT_PROFILE_STORAGE_KEY]: "work" }),
      ),
    ).toBe("work");
    expect(
      sel.resolveInitialProfileId(
        two,
        "deleted",
        createMemoryStorage({ [DEFAULT_PROFILE_STORAGE_KEY]: "also-deleted" }),
      ),
    ).toBeUndefined();

    // Session integration: lastProfileId wins over DEFAULT_PROFILE_STORAGE_KEY on restore()
    const ls1 = installMockLocalStorage({
      [DEFAULT_PROFILE_STORAGE_KEY]: "work",
    });
    const store1 = createMemoryDesktopStateStore();
    store1.setLastProfileId("home");
    const fixture1 = setup("ses_owner");
    const session1 = createDesktopSession(
      attachStateStoreToFixture(fixture1.bridge, store1),
    );
    try {
      await session1.restore();
      const view = await at(session1, "A-home");
      expect(view.snapshot.profile_id).toBe("home");
      session1.choose(work.id, source);
      await at(session1, "A-work");
      expect(store1.getLastProfileId()).toBe("work");
    } finally {
      session1.close();
      ls1.restore();
    }

    // Stale lastProfileId falls back to DEFAULT_PROFILE_STORAGE_KEY
    const ls2 = installMockLocalStorage({
      [DEFAULT_PROFILE_STORAGE_KEY]: "work",
    });
    const store2 = createMemoryDesktopStateStore();
    store2.setLastProfileId("missing-profile");
    const fixture2 = setup("ses_owner");
    const session2 = createDesktopSession(
      attachStateStoreToFixture(fixture2.bridge, store2),
    );
    try {
      await session2.restore();
      const view = await at(session2, "A-work");
      expect(view.snapshot.profile_id).toBe("work");
    } finally {
      session2.close();
      ls2.restore();
    }

    // Neither lastProfileId nor DEFAULT_PROFILE_STORAGE_KEY -> chooser
    const ls3 = installMockLocalStorage({});
    const store3 = createMemoryDesktopStateStore();
    const fixture3 = setup("ses_owner");
    const session3 = createDesktopSession(
      attachStateStoreToFixture(fixture3.bridge, store3),
    );
    try {
      await session3.restore();
      expect(session3.getView().kind).toBe("choosing");
    } finally {
      session3.close();
      ls3.restore();
    }
  });
});

describe("M8-5 UX #6: Cross-profile draft UI, navigation badges, and workspace hygiene", () => {
  it("renders OtherProfileDraftBanner only for other visible profiles and preserves navigation accessible labels", async () => {
    const bannerMod = await vi.importActual<{
      selectOtherProfileDrafts(
        summaries: readonly DesktopProfileDraftSummary[],
        profiles: readonly Pick<Profile, "id" | "name">[],
        activeProfileId: ProfileId,
      ): readonly {
        readonly profileId: ProfileId;
        readonly profileName: string;
        readonly totalDraftCount: number;
      }[];
      OtherProfileDraftBanner: ComponentType<{
        readonly drafts: readonly {
          readonly profileId: ProfileId;
          readonly profileName: string;
          readonly hasQuickAddDraft: boolean;
          readonly quickAddPreview?: string;
          readonly editorDraftCount: number;
          readonly editorDrafts: readonly DesktopEditorDraft[];
          readonly totalDraftCount: number;
        }[];
        readonly onSwitch: (
          profileId: ProfileId,
          profileName: string,
          event: Event,
        ) => void;
      }>;
    }>("../src/shell/other-profile-draft-banner.tsx");

    const navMod = await vi.importActual<{
      Sidebar: ComponentType<{
        readonly page: "all";
        readonly profile: unknown;
        readonly select: () => void;
        readonly settingsRef: Ref<HTMLButtonElement>;
        readonly selectProject: () => void;
      }>;
      CompactNavigation: ComponentType<{
        readonly view: "all";
        readonly profile: unknown;
        readonly selectProject: () => void;
        readonly select: () => void;
        readonly expand: () => void;
        readonly triggerRef: Ref<HTMLButtonElement | null>;
        readonly heading: Ref<HTMLHeadingElement | null>;
      }>;
    }>("../src/shell/navigation.tsx");

    const profileBuilder = await vi.importActual<{
      buildWorkspaceProfileWithDrafts(input: {
        readonly snapshot: ProfileSnapshot;
        readonly profiles: readonly Profile[];
        readonly canWrite: boolean;
        readonly hasProvisioning: boolean;
        readonly signingOut: boolean;
        readonly draftProfileIds: ReadonlySet<string>;
        readonly onSelectProfile: (
          id: ProfileId,
          name: string,
          event: Event | undefined,
        ) => void;
        readonly onOpenProfilesProjects: () => void;
        readonly onOpenDiscovery: () => void;
        readonly onOpenCreateProfile: () => void;
        readonly onSignOut: (event: Event | undefined) => void;
        readonly onRequestDeleteProfile: (target: {
          readonly id: ProfileId;
          readonly name: string;
        }) => void;
      }): {
        readonly id: string;
        readonly name: string;
        readonly otherProfileDraftCount?: number;
        readonly profiles: readonly {
          readonly id: string;
          readonly name: string;
          readonly hasDraft?: boolean;
        }[];
      };
    }>("../src/tasks/workspace-profile.ts");

    const crossDraftsMod = await vi.importActual<{
      editorDraftMetadata(
        draft: {
          readonly base: ReturnType<typeof fixtureTask>;
          readonly values: { readonly title: string };
        },
        now?: () => string,
      ): DesktopEditorDraft;
    }>("../src/tasks/use-cross-profile-drafts.ts");

    const summaries: DesktopProfileDraftSummary[] = [
      {
        profileId: "work",
        hasQuickAddDraft: true,
        quickAddPreview: "Active draft",
        editorDraftCount: 0,
        editorDrafts: [],
      },
      {
        profileId: "home",
        hasQuickAddDraft: true,
        quickAddPreview: "Buy milk",
        editorDraftCount: 1,
        editorDrafts: [
          {
            taskId: "t-1",
            title: "Plan trip",
            updatedAt: "2026-11-30T12:00:00Z",
          },
        ],
      },
      {
        profileId: "deleted-profile",
        hasQuickAddDraft: true,
        quickAddPreview: "Stale",
        editorDraftCount: 0,
        editorDrafts: [],
      },
    ];
    const profiles: Profile[] = [
      { id: "work" as ProfileId, name: "Work" },
      { id: "home" as ProfileId, name: "Home" },
    ];

    const others = bannerMod.selectOtherProfileDrafts(
      summaries,
      profiles,
      "work" as ProfileId,
    );
    expect(others).toHaveLength(1);
    expect(others[0]).toMatchObject({
      profileId: "home",
      profileName: "Home",
      totalDraftCount: 2,
    });

    const emptyBannerHtml = renderToStaticMarkup(
      createElement(bannerMod.OtherProfileDraftBanner, {
        drafts: [],
        onSwitch: () => {},
      }),
    );
    expect(emptyBannerHtml).toBe("");

    const bannerHtml = renderToStaticMarkup(
      createElement(bannerMod.OtherProfileDraftBanner, {
        drafts: others as never,
        onSwitch: () => {},
      }),
    );
    expect(bannerHtml).toContain('data-testid="other-profile-draft-banner"');
    expect(bannerHtml).toContain("Unsaved draft in Home");
    expect(bannerHtml).toContain('data-testid="switch-draft-profile-home"');
    expect(bannerHtml).toContain("Switch");
    expect(bannerHtml).not.toContain("Work");

    const mockTask = fixtureTask({
      id: Task.fields.id.make("t-1"),
      profile_id: Task.fields.profile_id.make("work"),
      title: "Original title",
    });
    expect(
      crossDraftsMod.editorDraftMetadata(
        { base: mockTask, values: { title: "  Edited title  " } },
        () => "2026-11-30T12:00:00Z",
      ),
    ).toEqual({
      taskId: "t-1",
      title: "Edited title",
      updatedAt: "2026-11-30T12:00:00Z",
    });

    const snapshot = {
      profile_id: "work",
      catalog: { profile: { id: "work", name: "Work" } },
    } as unknown as ProfileSnapshot;
    const navProfile = profileBuilder.buildWorkspaceProfileWithDrafts({
      snapshot,
      profiles,
      canWrite: true,
      hasProvisioning: false,
      signingOut: false,
      draftProfileIds: new Set(["work", "home"]),
      onSelectProfile: () => {},
      onOpenProfilesProjects: () => {},
      onOpenDiscovery: () => {},
      onOpenCreateProfile: () => {},
      onSignOut: () => {},
      onRequestDeleteProfile: () => {},
    });
    expect(navProfile.otherProfileDraftCount).toBe(1);
    expect(navProfile.profiles.find((p) => p.id === "home")?.hasDraft).toBe(
      true,
    );

    const sidebarHtml = renderToStaticMarkup(
      createElement(navMod.Sidebar, {
        page: "all",
        profile: navProfile,
        select: () => {},
        settingsRef: { current: null },
        selectProject: () => {},
      }),
    );
    expect(sidebarHtml).toContain('aria-label="Profile: Work"');
    expect(sidebarHtml).toContain('data-testid="sidebar-other-draft-dot"');

    const compactHtml = renderToStaticMarkup(
      createElement(navMod.CompactNavigation, {
        view: "all",
        profile: navProfile,
        selectProject: () => {},
        select: () => {},
        expand: () => {},
        triggerRef: { current: null },
        heading: { current: null },
      }),
    );
    expect(compactHtml).toContain('aria-label="Navigate tasks"');
    expect(compactHtml).toContain('data-testid="compact-other-draft-dot"');

    // Verify all CSS/line/ARIA hygiene constraints across touched Electron files
    for (const rel of [
      "apps/electron/desktop/desktop-state.ts",
      "apps/electron/desktop/desktop-state-drafts.ts",
      "apps/electron/desktop/ipc-native.ts",
      "apps/electron/src/session/session.ts",
      "apps/electron/src/tasks/workspace.tsx",
      "apps/electron/src/tasks/workspace-profile.ts",
      "apps/electron/src/tasks/use-cross-profile-drafts.ts",
      "apps/electron/src/shell/navigation.tsx",
      "apps/electron/src/shell/other-profile-draft-banner.tsx",
      "apps/electron/src/App.tsx",
    ]) {
      const count = lineCount(rel);
      expect(count, `${rel} lines=${count}`).toBeLessThan(600);
      const src = readFileSync(join(repoRoot, rel), "utf8");
      expect(src, `${rel} machine path`).not.toMatch(/\/(?:Users|home)\//u);
      expect(src, `${rel} hand-rolled ARIA`).not.toMatch(
        /\brole\s*=\s*["'](?:dialog|tablist|tab|tabpanel|switch|menu|listbox|toolbar|tree)["']/u,
      );
    }
    for (const cssRel of [
      "apps/electron/src/shell/navigation.css",
      "apps/electron/src/shell/other-profile-draft-banner.css",
    ]) {
      const css = readFileSync(join(repoRoot, cssRel), "utf8");
      expect(css, cssRel).not.toMatch(/--(?:tint-)?warning|--popover/u);
    }
  });

  it("renders chooser Profile draft badges and aria-description only for Profiles with unsaved drafts", async () => {
    const crossDraftsMod = await vi.importActual<{
      useChooserDraftProfileIds(
        bridge: Pick<DesktopBridge, "state">,
        active: boolean,
      ): ReadonlySet<string>;
    }>("../src/tasks/use-cross-profile-drafts.ts");
    const appMod = await vi.importActual<{
      DesktopApp: (props: {
        bridge: DesktopBridge;
        session: ReturnType<typeof createDesktopSession>;
      }) => ReactNode;
    }>("../src/App.tsx");

    const chooserSummaries: DesktopProfileDraftSummary[] = [
      {
        profileId: "home",
        hasQuickAddDraft: false,
        editorDraftCount: 1,
        editorDrafts: [
          {
            taskId: "t-home-1",
            title: "Passport renewal",
            updatedAt: "2026-11-30T12:00:00Z",
          },
        ],
      },
    ];
    const mockBridge = {
      state: {
        getQuickAddDraft: async () => "",
        setQuickAddDraft: async () => {},
        getDraftSummaries: async () => chooserSummaries,
      },
    } as unknown as DesktopBridge;

    const chooserHook = runHook(
      ({ active }: { readonly active: boolean }) =>
        crossDraftsMod.useChooserDraftProfileIds(mockBridge, active),
      { active: true },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([...chooserHook.current]).toEqual(["home"]);
    chooserHook.rerender({ active: false });
    expect([...chooserHook.current]).toEqual([]);
    chooserHook.unmount();

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevObserver = globalThis.MutationObserver;
    const prevMatchMedia = globalThis.matchMedia;

    const fakeDoc = {
      documentElement: {
        dataset: {} as Record<string, string | undefined>,
      },
    };
    const fakeWin = {
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    };
    class FakeObserver {
      observe() {}
      disconnect() {}
    }

    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: fakeDoc,
    });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: fakeWin,
    });
    Object.defineProperty(globalThis, "MutationObserver", {
      configurable: true,
      value: FakeObserver,
    });
    Object.defineProperty(globalThis, "matchMedia", {
      configurable: true,
      value: fakeWin.matchMedia,
    });

    let renderedNode: ReactNode;
    try {
      const choosingState = {
        kind: "choosing" as const,
        loading: false,
        error: undefined,
        signingOut: false,
        signOutError: undefined,
        mismatch: undefined,
        profiles: [
          { id: "work" as ProfileId, name: "Work" },
          { id: "home" as ProfileId, name: "Home" },
        ],
      };
      const fakeSession = {
        subscribe: () => () => {},
        getView: () => choosingState,
        restore: async () => {},
        close: () => {},
        takeReceipt: () => undefined,
        choose: () => {},
        retryLoad: async () => {},
        retry: async () => {},
        signIn: async () => {},
        signOut: async () => {},
        handleExternalSignOut: () => {},
      } as unknown as ReturnType<typeof createDesktopSession>;

      const appHook = runHook(
        (props: {
          bridge: DesktopBridge;
          session: ReturnType<typeof createDesktopSession>;
        }) => appMod.DesktopApp(props) as ReactNode,
        { bridge: mockBridge, session: fakeSession },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      renderedNode = appHook.current;
      appHook.unmount();
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        Object.defineProperty(globalThis, "window", {
          configurable: true,
          value: prevWindow,
        });
      }
      if (prevDocument === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        Object.defineProperty(globalThis, "document", {
          configurable: true,
          value: prevDocument,
        });
      }
      if (prevObserver === undefined) {
        delete (globalThis as { MutationObserver?: unknown }).MutationObserver;
      } else {
        Object.defineProperty(globalThis, "MutationObserver", {
          configurable: true,
          value: prevObserver,
        });
      }
      if (prevMatchMedia === undefined) {
        delete (globalThis as { matchMedia?: unknown }).matchMedia;
      } else {
        Object.defineProperty(globalThis, "matchMedia", {
          configurable: true,
          value: prevMatchMedia,
        });
      }
    }

    const html = renderToStaticMarkup(renderedNode);
    expect(html).toContain('aria-label="Home"');
    expect(html).toContain('aria-description="Unsaved draft"');
    expect(html).toContain('class="access-profile-draft-badge"');
    expect(html).toContain('data-testid="chooser-draft-badge-home"');
    expect(html).toContain(">Draft<");
    expect(html).toContain('aria-label="Work"');
    expect(html).not.toContain("chooser-draft-badge-work");
    const workButtonMatch = html.match(/<button[^>]*aria-label="Work"[^>]*>/u);
    expect(workButtonMatch?.[0]).toBeDefined();
    expect(workButtonMatch?.[0]).not.toContain("aria-description");
  });

  it("tracks active Task editor drafts in useCrossProfileDrafts across keystrokes, parked drafts, profile-switch unmount, and discard/clean", async () => {
    const taskEditorMod = await vi.importActual<{
      draftValues(task: ReturnType<typeof fixtureTask>): {
        readonly title: string;
        readonly [k: string]: unknown;
      };
    }>("../src/tasks/task-editor-state.ts");
    const crossDraftsMod = await vi.importActual<{
      useCrossProfileDrafts(input: {
        readonly bridge: Pick<DesktopBridge, "state">;
        readonly profileId: ProfileId;
        readonly profiles: readonly Pick<Profile, "id" | "name">[];
        readonly quickOpen: boolean;
        readonly parked: ReadonlyMap<Task["id"], unknown>;
        readonly debounceMs?: number;
      }): {
        readonly otherProfileDrafts: readonly {
          readonly profileId: ProfileId;
          readonly profileName: string;
        }[];
        readonly draftProfileIds: ReadonlySet<string>;
        readonly reportDirtyDraft: (draft: unknown) => void;
        readonly clearEditorDraft: (taskId: Task["id"]) => void;
      };
    }>("../src/tasks/use-cross-profile-drafts.ts");

    const setCalls: Array<{
      readonly profileId: string;
      readonly draft: DesktopEditorDraft;
    }> = [];
    const clearCalls: Array<{
      readonly profileId: string;
      readonly taskId: string;
    }> = [];
    let serverSummaries: DesktopProfileDraftSummary[] = [
      {
        profileId: "home",
        hasQuickAddDraft: true,
        quickAddPreview: "Call Alice",
        editorDraftCount: 0,
        editorDrafts: [],
      },
      {
        profileId: "work",
        hasQuickAddDraft: false,
        editorDraftCount: 0,
        editorDrafts: [],
      },
    ];

    const bridge: Pick<DesktopBridge, "state"> = {
      state: {
        getInitialSnapshot: async () => null,
        saveSnapshot: async () => {},
        clearProfile: async () => {},
        getQuickAddDraft: async () => "",
        setQuickAddDraft: async () => {},
        setEditorDraft: async (profileId, draft) => {
          setCalls.push({ profileId, draft });
          serverSummaries = [
            ...serverSummaries.filter((s) => s.profileId !== profileId),
            {
              profileId,
              hasQuickAddDraft: false,
              editorDraftCount: 1,
              editorDrafts: [draft],
            },
          ];
        },
        clearEditorDraft: async (profileId, taskId) => {
          clearCalls.push({ profileId, taskId });
        },
        getDraftSummaries: async () => serverSummaries,
      },
    };

    const task1 = fixtureTask({
      id: Task.fields.id.make("task-1"),
      profile_id: Task.fields.profile_id.make("work"),
      title: "Original task",
    });
    const profiles: readonly Pick<Profile, "id" | "name">[] = [
      { id: "work" as ProfileId, name: "Work" },
      { id: "home" as ProfileId, name: "Home" },
    ];
    const parked = new Map<Task["id"], unknown>();

    const hook = runHook(
      (props: {
        readonly parked: ReadonlyMap<Task["id"], unknown>;
        readonly quickOpen: boolean;
      }) =>
        crossDraftsMod.useCrossProfileDrafts({
          bridge,
          profileId: "work" as ProfileId,
          profiles,
          quickOpen: props.quickOpen,
          parked: props.parked,
          debounceMs: 25,
        }),
      { parked, quickOpen: false },
    );

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hook.current.otherProfileDrafts.map((d) => d.profileId)).toEqual([
      "home",
    ]);
    expect(hook.current.draftProfileIds.has("home")).toBe(true);

    // 1. First dirty draft writes immediately
    const draft1 = {
      base: task1,
      values: { ...taskEditorMod.draftValues(task1), title: "Step 1" },
    };
    hook.current.reportDirtyDraft(draft1);
    expect(setCalls).toHaveLength(1);
    expect(setCalls[0]).toMatchObject({
      profileId: "work",
      draft: { taskId: "task-1", title: "Step 1" },
    });
    expect(clearCalls).toEqual([]);

    // 2. Subsequent keystrokes debounce to latest title and never clear
    const draft2 = {
      base: task1,
      values: { ...taskEditorMod.draftValues(task1), title: "Step 2" },
    };
    const draft3 = {
      base: task1,
      values: { ...taskEditorMod.draftValues(task1), title: "Step 3" },
    };
    hook.current.reportDirtyDraft(draft2);
    hook.current.reportDirtyDraft(draft3);
    await new Promise((resolve) => setTimeout(resolve, 45));
    expect(setCalls).toHaveLength(2);
    expect(setCalls[1]?.draft.title).toBe("Step 3");
    expect(clearCalls).toEqual([]);

    // 3. Reporting undefined while parked does NOT clear
    const parkedWithTask1 = new Map<Task["id"], unknown>([[task1.id, draft3]]);
    hook.rerender({ parked: parkedWithTask1, quickOpen: false });
    hook.current.reportDirtyDraft(undefined);
    await Promise.resolve();
    expect(clearCalls).toEqual([]);

    // 4. Re-dirty + pending keystroke + profile-switch unmount flushes pending write and does not clear
    hook.rerender({ parked: new Map(), quickOpen: false });
    const draft4 = {
      base: task1,
      values: { ...taskEditorMod.draftValues(task1), title: "Switch flush" },
    };
    hook.current.reportDirtyDraft(draft4);
    hook.unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(setCalls.at(-1)).toMatchObject({
      profileId: "work",
      draft: { taskId: "task-1", title: "Switch flush" },
    });
    expect(clearCalls).toEqual([]);

    // 5. Mounted and unparked: clean/discard clears after microtask, and explicit clearEditorDraft cancels pending timer
    const hook2 = runHook(
      () =>
        crossDraftsMod.useCrossProfileDrafts({
          bridge,
          profileId: "work" as ProfileId,
          profiles,
          quickOpen: false,
          parked: new Map(),
          debounceMs: 25,
        }),
      undefined,
    );
    const initialSetCount = setCalls.length;
    hook2.current.reportDirtyDraft(draft1);
    expect(setCalls.length).toBe(initialSetCount + 1);
    hook2.current.reportDirtyDraft(undefined);
    await Promise.resolve();
    expect(clearCalls).toContainEqual({ profileId: "work", taskId: "task-1" });

    // Schedule debounced edit then call clearEditorDraft explicitly before timer fires
    const setCountBeforeCancel = setCalls.length;
    hook2.current.reportDirtyDraft(draft1);
    hook2.current.reportDirtyDraft(draft2);
    hook2.current.clearEditorDraft(task1.id);
    await new Promise((resolve) => setTimeout(resolve, 45));
    // Only the immediate draft1 write fired before draft2 was cancelled by clearEditorDraft
    expect(setCalls.length).toBe(setCountBeforeCancel + 1);
    expect(clearCalls.at(-1)).toEqual({ profileId: "work", taskId: "task-1" });
    hook2.unmount();
  });
});
