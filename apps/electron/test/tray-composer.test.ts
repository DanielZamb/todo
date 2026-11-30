import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "@effect/vitest";
import type { QuickAddDraft } from "@todo/contract";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import type { DesktopBridge } from "../desktop/bridge.ts";
import {
  computeTrayComposerBounds,
  createTrayComposerController,
  type DesktopTrayLike,
  MAX_TRAY_ID_UNITS,
  TRAY_COMPOSER_HASH,
  TRAY_COMPOSER_HEIGHT,
  TRAY_COMPOSER_TITLE,
  TRAY_COMPOSER_WIDTH,
  TRAY_TITLE,
  TRAY_TOOLTIP,
  type TrayComposerBridge,
  type TrayComposerBrowserWindow,
  type TrayHandoffTarget,
  type TrayRect,
  trayComposerChannels,
  trayComposerWebPreferences,
  validateTrayHandoffInput,
} from "../desktop/tray-composer.ts";
import type { ProfileId, View } from "../src/session/session-types.ts";

function addSetListener<K extends string, F>(
  map: Map<K, Set<F>>,
  event: K,
  fn: F,
) {
  const set = map.get(event) ?? new Set<F>();
  set.add(fn);
  map.set(event, set);
}

function fakeTray(
  initialBounds: TrayRect = { x: 1120, y: 0, width: 28, height: 24 },
) {
  let title = "";
  let tooltip = "";
  let destroyed = false;
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  const tray: DesktopTrayLike = {
    setTitle: (next) => {
      title = next;
    },
    setToolTip: (next) => {
      tooltip = next;
    },
    getBounds: () => ({ ...initialBounds }),
    on(event, listener) {
      addSetListener(listeners, event, listener);
      return tray;
    },
    isDestroyed: () => destroyed,
    destroy() {
      destroyed = true;
      listeners.clear();
    },
  };

  return {
    tray,
    get title() {
      return title;
    },
    get tooltip() {
      return tooltip;
    },
    get destroyed() {
      return destroyed;
    },
    click(bounds?: TrayRect) {
      for (const fn of [...(listeners.get("click") ?? [])]) fn({}, bounds);
    },
  };
}

function fakeComposerWindow(
  id: number,
  entryUrl: string,
  initialBounds: TrayRect = {
    x: 0,
    y: 0,
    width: TRAY_COMPOSER_WIDTH,
    height: TRAY_COMPOSER_HEIGHT,
  },
) {
  let wcDestroyed = false;
  const wcListeners = new Map<string, Set<() => void>>();
  const sent: Array<{ channel: string; args: unknown[] }> = [];
  let destroyed = false;
  let minimized = false;
  let shown = false;
  let focused = 0;
  let bounds: TrayRect = { ...initialBounds };
  const listeners = new Map<string, Set<() => void>>();
  const onceListeners = new Map<string, Set<() => void>>();
  const loads: Array<{ filePath: string; hash?: string | undefined }> = [];

  function emitWindow(event: string) {
    for (const fn of [...(listeners.get(event) ?? [])]) fn();
    const once = onceListeners.get(event);
    if (once) {
      onceListeners.delete(event);
      for (const fn of [...once]) fn();
    }
  }

  const win: TrayComposerBrowserWindow = {
    isDestroyed: () => destroyed,
    isMinimized: () => minimized,
    restore: () => {
      minimized = false;
    },
    show: () => {
      shown = true;
    },
    focus: () => {
      focused++;
    },
    close() {
      if (destroyed) return;
      emitWindow("close");
      destroyed = true;
      wcDestroyed = true;
      emitWindow("closed");
    },
    setBounds: (next) => {
      bounds = { ...bounds, ...next };
    },
    getBounds: () => ({ ...bounds }),
    on(event, listener) {
      addSetListener(listeners, event, listener);
      return win;
    },
    once(event, listener) {
      addSetListener(onceListeners, event, listener);
      return win;
    },
    async loadFile(filePath, options) {
      loads.push({ filePath, hash: options?.hash });
      for (const fn of [...(wcListeners.get("did-finish-load") ?? [])]) fn();
    },
    webContents: {
      id,
      mainFrame: { url: entryUrl },
      isDestroyed: () => wcDestroyed,
      send: (channel, ...args) => {
        if (!wcDestroyed) sent.push({ channel, args });
      },
      on(event, listener) {
        addSetListener(wcListeners, event, listener);
        return this;
      },
    } as TrayComposerBrowserWindow["webContents"],
  };

  return {
    win,
    sent,
    loads,
    get shown() {
      return shown;
    },
    get focused() {
      return focused;
    },
    get destroyed() {
      return destroyed;
    },
    emitWindow,
  };
}

it("validates tray composer bounds, handoff ids, and webPreferences", () => {
  expect(TRAY_TITLE).toBe("");
  expect(TRAY_TOOLTIP).toBe("Todo — Quick Add");
  expect(computeTrayComposerBounds(undefined)).toEqual({
    width: TRAY_COMPOSER_WIDTH,
    height: TRAY_COMPOSER_HEIGHT,
  });
  expect(
    computeTrayComposerBounds(
      { x: 1380, y: 0, width: 28, height: 24 },
      { x: 0, y: 25, width: 1440, height: 875 },
    ),
  ).toEqual({
    width: TRAY_COMPOSER_WIDTH,
    height: TRAY_COMPOSER_HEIGHT,
    x: 992,
    y: 33,
  });
  expect(
    computeTrayComposerBounds(
      { x: 1200, y: 860, width: 28, height: 24 },
      { x: 0, y: 0, width: 1440, height: 900 },
    ),
  ).toEqual({
    width: TRAY_COMPOSER_WIDTH,
    height: TRAY_COMPOSER_HEIGHT,
    x: 992,
    y: 580,
  });

  expect(validateTrayHandoffInput("task-1")).toEqual({ taskId: "task-1" });
  expect(
    validateTrayHandoffInput({ taskId: "task-1", profileId: "work" }),
  ).toEqual({
    taskId: "task-1",
    profileId: "work",
  });
  expect(() => validateTrayHandoffInput("")).toThrow();
  expect(() => validateTrayHandoffInput("task\n1")).toThrow();
  expect(() =>
    validateTrayHandoffInput("a".repeat(MAX_TRAY_ID_UNITS + 1)),
  ).toThrow();
  expect(() =>
    validateTrayHandoffInput({ taskId: "task-1", profileId: "bad\u0007id" }),
  ).toThrow();
  expect(trayComposerWebPreferences("/app/preload.cjs", false)).toMatchObject({
    partition: "todo-window",
    preload: "/app/preload.cjs",
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true,
    devTools: true,
  });
});

it("clicks Tray to open composer, handles handoff/sign-in and blur", async () => {
  const scratch = createScratchDirectory("tray-ctrl-");
  try {
    const appDir = join(scratch.path, "app");
    mkdirSync(appDir, { recursive: true });
    const entryFile = join(appDir, "index.html");
    writeFileSync(entryFile, "<!doctype html>");
    const entry = pathToFileURL(entryFile).href;

    let mainVisible = false;
    const handoffs: TrayHandoffTarget[] = [];
    let signInPrompts = 0;
    const trayRef = fakeTray({ x: 900, y: 0, width: 28, height: 24 });
    const windows: Array<ReturnType<typeof fakeComposerWindow>> = [];
    const observed: string[] = [];

    const controller = createTrayComposerController({
      entry,
      preload: join(appDir, "preload.cjs"),
      scratch: false,
      createTray: () => trayRef.tray,
      getWorkArea: () => ({ x: 0, y: 25, width: 1440, height: 875 }),
      createWindow(options) {
        expect(options.title).toBe(TRAY_COMPOSER_TITLE);
        expect(options.frame).toBe(false);
        expect(options.skipTaskbar).toBe(true);
        const fake = fakeComposerWindow(50 + windows.length, entry, {
          x: typeof options.x === "number" ? options.x : 0,
          y: typeof options.y === "number" ? options.y : 0,
          width: options.width ?? TRAY_COMPOSER_WIDTH,
          height: options.height ?? TRAY_COMPOSER_HEIGHT,
        });
        windows.push(fake);
        return fake.win;
      },
      onWindowCreated() {},
      onHandoffToMain(target) {
        mainVisible = true;
        handoffs.push(target);
      },
      onOpenMainForSignIn() {
        mainVisible = true;
        signInPrompts++;
      },
      observe: (event) => observed.push(event),
    });

    expect(controller.isEnabled()).toBe(true);
    expect(trayRef.title).toBe("");
    expect(trayRef.tooltip).toBe("Todo — Quick Add");

    controller.setAppearance("dark", 1);
    trayRef.click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mainVisible).toBe(false);
    expect(handoffs).toEqual([]);
    expect(signInPrompts).toBe(0);
    expect(windows).toHaveLength(1);

    const first = windows[0];
    if (!first) throw new Error("expected composer window");
    expect(first.loads).toEqual([
      { filePath: entryFile, hash: TRAY_COMPOSER_HASH },
    ]);
    expect(first.shown).toBe(true);
    expect(first.focused).toBe(1);
    expect(first.sent).toContainEqual({
      channel: trayComposerChannels.appearanceChanged,
      args: ["dark"],
    });

    await controller.open({ x: 1050, y: 0, width: 28, height: 24 });
    expect(windows).toHaveLength(1);
    expect(first.focused).toBe(2);
    expect(first.win.getBounds().x).toBe(
      Math.round(1050 + 14 - TRAY_COMPOSER_WIDTH / 2),
    );

    controller.setAppearance("light", 1);
    controller.setAppearance("dark", 50);
    const appMsgs = first.sent.filter(
      (m) => m.channel === trayComposerChannels.appearanceChanged,
    );
    expect(appMsgs.map((m) => m.args[0])).toEqual(["dark", "light"]);

    controller.notifyAuthCleared(1);
    controller.notifyAuthCleared(50);
    expect(
      first.sent.filter((m) => m.channel === trayComposerChannels.authCleared),
    ).toHaveLength(1);

    first.emitWindow("blur");
    expect(first.destroyed).toBe(true);
    expect(controller.getWindow()).toBeUndefined();
    expect(mainVisible).toBe(false);

    await controller.toggle();
    expect(windows).toHaveLength(2);
    await controller.toggle();
    expect(controller.getWindow()).toBeUndefined();

    await controller.open();
    const receivedHandoffs: TrayHandoffTarget[] = [];
    const unsub = controller.subscribeHandoff((t) => receivedHandoffs.push(t));
    await controller.handoffToMain("task-42", "work");
    expect(controller.getWindow()).toBeUndefined();
    expect(mainVisible).toBe(true);
    expect(handoffs).toEqual([{ taskId: "task-42", profileId: "work" }]);
    expect(receivedHandoffs).toEqual([
      { taskId: "task-42", profileId: "work" },
    ]);
    unsub();

    mainVisible = false;
    await controller.open();
    await controller.openMainForSignIn();
    expect(controller.getWindow()).toBeUndefined();
    expect(mainVisible).toBe(true);
    expect(signInPrompts).toBe(1);

    controller.dispose();
    expect(trayRef.destroyed).toBe(true);
    expect(controller.getTray()).toBeUndefined();
    expect(observed).toEqual([
      "tray-installed",
      "tray-composer-created",
      "tray-composer-loaded",
      "tray-composer-created",
      "tray-composer-loaded",
      "tray-composer-created",
      "tray-composer-loaded",
      "tray-handoff-to-main",
      "tray-composer-created",
      "tray-composer-loaded",
      "tray-open-main-for-sign-in",
    ]);

    let scratchCalls = 0;
    const scratchDisabled = createTrayComposerController({
      entry,
      preload: join(appDir, "preload.cjs"),
      scratch: true,
      createTray() {
        scratchCalls++;
        return fakeTray().tray;
      },
      createWindow() {
        scratchCalls++;
        return fakeComposerWindow(99, entry).win;
      },
      onWindowCreated() {},
    });
    expect(scratchDisabled.isEnabled()).toBe(false);
    await scratchDisabled.open();
    await scratchDisabled.handoffToMain("task-1");
    await scratchDisabled.openMainForSignIn();
    expect(scratchCalls).toBe(0);
    scratchDisabled.dispose();
  } finally {
    scratch.remove();
  }
});

type TrayAppModule = {
  readonly isTrayComposerLocation: (loc?: {
    readonly hash: string;
    readonly search: string;
  }) => boolean;
  readonly TrayComposerApp: ComponentType<{
    readonly bridge: DesktopBridge;
    readonly session: unknown;
    readonly tray?: TrayComposerBridge;
    readonly initialTitle?: string;
    readonly initialParsedDraft?: QuickAddDraft;
  }>;
};

function fakeSession(view: View) {
  return {
    getView: () => view,
    subscribe: () => () => {},
    takeReceipt: () => undefined,
    restore: async () => {},
    close() {},
    retry() {},
    choose() {},
    reconnect: async () => {},
    submitTaskIntent: () => undefined,
  };
}

const fakeBridge = {
  copyText: async () => {},
  diagnostics: {
    openWindow: async () => {},
    setAppearance: async () => {},
    onAppearanceChanged: () => () => {},
    notifyAuthCleared: async () => {},
    onAuthCleared: () => () => {},
  },
} as unknown as DesktopBridge;

const fakeTrayBridge: TrayComposerBridge = {
  closeWindow: async () => {},
  handoffToMain: async () => {},
  openMainForSignIn: async () => {},
  onAppearanceChanged: () => () => {},
  onAuthCleared: () => () => {},
};

it("detects #tray-quick-add location and renders TrayComposerApp", async () => {
  const { isTrayComposerLocation, TrayComposerApp } =
    await vi.importActual<TrayAppModule>("../src/tasks/tray-composer-app.tsx");

  expect(isTrayComposerLocation({ hash: "#tray-quick-add", search: "" })).toBe(
    true,
  );
  expect(
    isTrayComposerLocation({ hash: "", search: "?window=tray-quick-add" }),
  ).toBe(true);
  expect(isTrayComposerLocation({ hash: "#settings", search: "" })).toBe(false);
  expect(isTrayComposerLocation(undefined)).toBe(false);

  const signedOutHtml = renderToStaticMarkup(
    createElement(TrayComposerApp, {
      bridge: fakeBridge,
      session: fakeSession({ kind: "signedOut" }),
      tray: fakeTrayBridge,
    }),
  );
  expect(signedOutHtml).toContain(
    "Sign in to Todo to add Tasks from the menu bar.",
  );
  expect(signedOutHtml).toContain('data-testid="tray-open-sign-in"');
  expect(signedOutHtml).toContain("Open Todo to sign in");

  const unavailableHtml = renderToStaticMarkup(
    createElement(TrayComposerApp, {
      bridge: fakeBridge,
      session: fakeSession({
        kind: "unavailable",
        error: "Server offline",
        canSignOut: false,
      }),
      tray: fakeTrayBridge,
    }),
  );
  expect(unavailableHtml).toContain("Server offline");
  expect(unavailableHtml).toContain("Retry connection");

  const profileView: View = {
    kind: "profile",
    profiles: [
      { id: "work" as ProfileId, name: "Work" },
      { id: "home" as ProfileId, name: "Home" },
    ],
    snapshot: {
      profile_id: "work" as ProfileId,
      through: { generation: "gen-1" },
      catalog: {
        profile: { id: "work" as ProfileId, name: "Work" },
        tags: [{ name: "urgent" }],
        projects: [{ name: "Launch" }],
      },
      tasks: new Map(),
    } as never,
    pending: [],
    canWrite: true,
    reconnecting: false,
  };

  const draft: QuickAddDraft = {
    title: "Ship Wave 7" as QuickAddDraft["title"],
    priority: "P1" as QuickAddDraft["priority"],
    project: "Launch" as NonNullable<QuickAddDraft["project"]>,
    tags: ["urgent"] as unknown as QuickAddDraft["tags"],
    due_at: { kind: "date", date: "2026-12-01" } as QuickAddDraft["due_at"],
    scheduled_at: null,
  };

  const composerHtml = renderToStaticMarkup(
    createElement(TrayComposerApp, {
      bridge: fakeBridge,
      session: fakeSession(profileView),
      tray: fakeTrayBridge,
      initialTitle: "Ship Wave 7 p1 #urgent @Launch due:2026-12-01",
      initialParsedDraft: draft,
    }),
  );
  expect(composerHtml).toContain('id="tray-quick-title"');
  expect(composerHtml).toContain('data-testid="tray-profile-select"');
  expect(composerHtml).toContain("Add task");
  expect(composerHtml).toContain("Add and edit");
  expect(composerHtml).toContain("Priority: P1");
  expect(composerHtml).toContain("Project: Launch");
  expect(composerHtml).toContain("Tag: #urgent");
  expect(composerHtml).toContain("Due: December 1");
  expect(composerHtml).toContain('aria-label="Remove Priority P1"');

  const offlineHtml = renderToStaticMarkup(
    createElement(TrayComposerApp, {
      bridge: fakeBridge,
      session: fakeSession({ ...profileView, canWrite: false }),
      tray: fakeTrayBridge,
    }),
  );
  expect(offlineHtml).toContain("Offline (read only)");
  expect(offlineHtml).toContain("Reconnect");
});

it("keeps Tray Composer files under 600 lines with valid tokens and hygiene", () => {
  const root = join(import.meta.dirname, "../../..");
  const files = [
    "apps/electron/desktop/tray-composer.ts",
    "apps/electron/src/tasks/tray-composer-app.tsx",
    "apps/electron/src/tasks/tray-composer.css",
    "apps/electron/test/tray-composer.test.ts",
  ] as const;
  const machinePath = new RegExp(`/${"Users"}/|/${"home"}/`, "u");

  for (const rel of files) {
    const text = readFileSync(join(root, rel), "utf8");
    const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    expect(lines, `${rel} lines`).toBeLessThan(600);
    expect(text, `${rel} machine path`).not.toMatch(machinePath);
  }

  const tsx = readFileSync(
    join(root, "apps/electron/src/tasks/tray-composer-app.tsx"),
    "utf8",
  );
  expect(tsx).not.toMatch(
    /role="(?:dialog|tablist|tab|tabpanel|switch|menu|listbox|toolbar|tree)"/u,
  );

  const indexCss = readFileSync(
    join(root, "apps/electron/src/index.css"),
    "utf8",
  );
  const defined = new Set(
    [...indexCss.matchAll(/--([a-z0-9-]+)\s*:/giu)].map((m) => `--${m[1]}`),
  );
  const trayCss = readFileSync(
    join(root, "apps/electron/src/tasks/tray-composer.css"),
    "utf8",
  );
  const used = new Set(
    [...trayCss.matchAll(/var\(\s*(--[a-z0-9-]+)/giu)]
      .map((m) => m[1])
      .filter(
        (token): token is string =>
          token !== undefined && token !== "--anchor-width",
      ),
  );
  expect([...used].filter((t) => !defined.has(t))).toEqual([]);
  expect(trayCss).not.toMatch(/--warning|--tint-warning|--popover/u);
});
