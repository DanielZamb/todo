import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "@effect/vitest";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { isPrivate } from "../../../scripts/test-files.ts";
import type { DesktopAppearance, DesktopBridge } from "../desktop/bridge.ts";
import {
  clampSettingsBounds,
  createSettingsWindowController,
  DEFAULT_SETTINGS_BOUNDS,
  loadSettingsBounds,
  MAX_SETTINGS_DIM,
  MIN_SETTINGS_HEIGHT,
  MIN_SETTINGS_WIDTH,
  parseSettingsBounds,
  SETTINGS_WINDOW_BOUNDS_FILE,
  SETTINGS_WINDOW_HASH,
  SETTINGS_WINDOW_TITLE,
  type SettingsBrowserWindow,
  type SettingsWindowBridge,
  saveSettingsBounds,
  settingsWindowChannels,
  settingsWindowWebPreferences,
  validateDesktopAppearance,
} from "../desktop/settings-window.ts";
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

function fakeWebContents(id: number, entryUrl: string) {
  let destroyed = false;
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const sent: Array<{ channel: string; args: unknown[] }> = [];

  return {
    contents: {
      id,
      mainFrame: { url: entryUrl },
      isDestroyed: () => destroyed,
      send(channel: string, ...args: unknown[]) {
        if (!destroyed) sent.push({ channel, args });
      },
      on(event: string, listener: (...args: unknown[]) => void) {
        addSetListener(listeners, event, listener);
        return this;
      },
    },
    sent,
    emit(event: string, ...args: unknown[]) {
      for (const fn of [...(listeners.get(event) ?? [])]) fn(...args);
    },
    destroy: () => {
      destroyed = true;
    },
  };
}

function fakeSettingsWindow(
  id: number,
  entryUrl: string,
  initialBounds = { x: 40, y: 50, width: 880, height: 680 },
) {
  const wc = fakeWebContents(id, entryUrl);
  let destroyed = false;
  let minimized = false;
  let shown = false;
  let focused = 0;
  let restored = 0;
  let bounds = { ...initialBounds };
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

  const win: SettingsBrowserWindow = {
    isDestroyed: () => destroyed,
    isMinimized: () => minimized,
    restore() {
      restored++;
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
      wc.destroy();
      emitWindow("closed");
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
      wc.emit("did-finish-load");
    },
    webContents: wc.contents,
  };

  return {
    win,
    wc,
    loads,
    get shown() {
      return shown;
    },
    get focused() {
      return focused;
    },
    get restored() {
      return restored;
    },
    setMinimized: (next: boolean) => {
      minimized = next;
    },
    setBounds: (next: typeof initialBounds) => {
      bounds = { ...next };
    },
    emitWindow,
  };
}

it("validates, clamps, persists bounds and builds webPreferences", () => {
  const scratch = createScratchDirectory("settings-bounds-");
  try {
    const filePath = join(scratch.path, SETTINGS_WINDOW_BOUNDS_FILE);
    expect(loadSettingsBounds(filePath)).toEqual(DEFAULT_SETTINGS_BOUNDS);
    expect(parseSettingsBounds(null)).toBeUndefined();
    expect(parseSettingsBounds([])).toBeUndefined();
    expect(
      parseSettingsBounds({ width: MIN_SETTINGS_WIDTH - 1, height: 600 }),
    ).toBeUndefined();
    expect(
      parseSettingsBounds({ width: 800, height: MIN_SETTINGS_HEIGHT - 1 }),
    ).toBeUndefined();
    expect(
      parseSettingsBounds({ width: 800, height: MAX_SETTINGS_DIM + 1 }),
    ).toBeUndefined();
    expect(
      parseSettingsBounds({ width: 800, height: 600, x: 50_000, y: 10 }),
    ).toEqual({ width: 800, height: 600 });
    expect(
      clampSettingsBounds({ x: 24.4, y: 36.6, width: 100, height: 9999 }),
    ).toEqual({
      width: MIN_SETTINGS_WIDTH,
      height: MAX_SETTINGS_DIM,
      x: 24,
      y: 37,
    });

    saveSettingsBounds(filePath, { width: 920, height: 700, x: 80, y: 60 });
    expect(isPrivate(filePath)).toBe(true);
    expect(loadSettingsBounds(filePath)).toEqual({
      width: 920,
      height: 700,
      x: 80,
      y: 60,
    });

    writeFileSync(filePath, "{bad json");
    expect(loadSettingsBounds(filePath)).toEqual(DEFAULT_SETTINGS_BOUNDS);

    expect(settingsWindowWebPreferences("/app/preload.cjs", false)).toEqual({
      partition: "todo-window",
      preload: "/app/preload.cjs",
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
      devTools: true,
      spellcheck: true,
      navigateOnDragDrop: false,
    });
    const scratchPrefs = settingsWindowWebPreferences("/app/preload.cjs", true);
    expect(scratchPrefs.devTools).toBe(false);
    expect(scratchPrefs.spellcheck).toBe(false);
    expect(validateDesktopAppearance("light")).toBe("light");
    expect(() => validateDesktopAppearance("system")).toThrow(
      "Todo bridge received an invalid appearance.",
    );
  } finally {
    scratch.remove();
  }
});

it("manages single-instance Settings window, bounds, scratch, and sync", async () => {
  const scratch = createScratchDirectory("settings-ctrl-");
  try {
    const appDir = join(scratch.path, "app");
    const userData = join(scratch.path, "user-data");
    mkdirSync(appDir, { recursive: true });
    mkdirSync(userData, { recursive: true });
    const entryFile = join(appDir, "index.html");
    writeFileSync(entryFile, "<!doctype html>");
    const entry = pathToFileURL(entryFile).href;

    const windows: Array<ReturnType<typeof fakeSettingsWindow>> = [];
    const createdIds: number[] = [];
    const observed: string[] = [];

    const controller = createSettingsWindowController({
      entry,
      preload: join(appDir, "preload.cjs"),
      userData,
      scratch: false,
      createWindow(options) {
        expect(options.title).toBe(SETTINGS_WINDOW_TITLE);
        const fake = fakeSettingsWindow(20 + windows.length, entry, {
          x: typeof options.x === "number" ? options.x : 0,
          y: typeof options.y === "number" ? options.y : 0,
          width: options.width ?? DEFAULT_SETTINGS_BOUNDS.width,
          height: options.height ?? DEFAULT_SETTINGS_BOUNDS.height,
        });
        windows.push(fake);
        return fake.win;
      },
      onWindowCreated: (win) => createdIds.push(win.webContents.id),
      observe: (event) => observed.push(event),
    });

    controller.setAppearance("dark", 1);
    expect(controller.getAppearance()).toBe("dark");

    await controller.open();
    expect(windows).toHaveLength(1);
    const first = windows[0];
    if (!first) throw new Error("expected first settings window");
    expect(createdIds).toEqual([20]);
    expect(first.loads).toEqual([
      { filePath: entryFile, hash: SETTINGS_WINDOW_HASH },
    ]);
    expect(first.shown).toBe(true);
    expect(first.focused).toBe(1);
    expect(observed).toEqual([
      "settings-window-created",
      "settings-window-loaded",
    ]);
    expect(first.wc.sent).toContainEqual({
      channel: settingsWindowChannels.appearanceChanged,
      args: ["dark"],
    });

    first.setMinimized(true);
    await controller.open();
    expect(windows).toHaveLength(1);
    expect(first.restored).toBe(1);
    expect(first.focused).toBe(2);

    const seenAppearance: DesktopAppearance[] = [];
    const unsubApp = controller.subscribeAppearance((next) =>
      seenAppearance.push(next),
    );
    controller.setAppearance("light", 1);
    controller.setAppearance("dark", 20);
    expect(seenAppearance).toEqual(["light", "dark"]);
    expect(
      first.wc.sent.filter(
        (m) => m.channel === settingsWindowChannels.appearanceChanged,
      ),
    ).toHaveLength(2);
    unsubApp();

    controller.notifyAuthCleared(1);
    controller.notifyAuthCleared(20);
    expect(
      first.wc.sent.filter(
        (m) => m.channel === settingsWindowChannels.authCleared,
      ),
    ).toHaveLength(1);

    first.setBounds({ x: 140, y: 70, width: 980, height: 740 });
    first.emitWindow("resized");
    const boundsFile = join(userData, SETTINGS_WINDOW_BOUNDS_FILE);
    expect(JSON.parse(readFileSync(boundsFile, "utf8"))).toEqual({
      width: 980,
      height: 740,
      x: 140,
      y: 70,
    });

    controller.close();
    expect(controller.getWindow()).toBeUndefined();
    await controller.open();
    expect(windows).toHaveLength(2);
    expect(windows[1]?.win.getBounds()).toEqual({
      width: 980,
      height: 740,
      x: 140,
      y: 70,
    });

    controller.dispose();
    expect(controller.getWindow()).toBeUndefined();
    await controller.open();
    expect(windows).toHaveLength(2);

    const scratchUserData = join(scratch.path, "scratch-user");
    mkdirSync(scratchUserData, { recursive: true });
    let scratchWin: ReturnType<typeof fakeSettingsWindow> | undefined;
    const scratchCtrl = createSettingsWindowController({
      entry,
      preload: join(appDir, "preload.cjs"),
      userData: scratchUserData,
      scratch: true,
      createWindow() {
        scratchWin = fakeSettingsWindow(77, entry);
        return scratchWin.win;
      },
      onWindowCreated() {},
    });
    await scratchCtrl.open();
    scratchWin?.setBounds({ x: 32, y: 48, width: 900, height: 660 });
    scratchWin?.emitWindow("moved");
    expect(scratchCtrl.getBoundsSnapshot()).toEqual({
      width: 900,
      height: 660,
      x: 32,
      y: 48,
    });
    expect(existsSync(join(scratchUserData, SETTINGS_WINDOW_BOUNDS_FILE))).toBe(
      false,
    );
    scratchCtrl.dispose();
  } finally {
    scratch.remove();
  }
});

type SettingsAppModule = {
  readonly isSettingsWindowLocation: (loc?: {
    readonly hash: string;
    readonly search: string;
  }) => boolean;
  readonly SettingsWindowApp: ComponentType<{
    readonly bridge: DesktopBridge;
    readonly session: unknown;
    readonly settingsWindow?: SettingsWindowBridge;
    readonly initialSection?:
      | "general"
      | "server"
      | "notifications"
      | "snapshots"
      | "tokens"
      | "diagnostics";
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
    retryLoad() {},
    choose() {},
    readDiagnostics: async () => ({
      kind: "forbidden" as const,
      message: "Owner session required.",
    }),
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

const fakeSettingsBridge: SettingsWindowBridge = {
  openWindow: async () => {},
  closeWindow: async () => {},
  setAppearance: async () => {},
  onAppearanceChanged: () => () => {},
  notifyAuthCleared: async () => {},
  onAuthCleared: () => () => {},
};

it("detects #settings location and renders SettingsWindowApp states", async () => {
  const { isSettingsWindowLocation, SettingsWindowApp } =
    await vi.importActual<SettingsAppModule>(
      "../src/shell/settings-window-app.tsx",
    );

  expect(isSettingsWindowLocation({ hash: "#settings", search: "" })).toBe(
    true,
  );
  expect(
    isSettingsWindowLocation({ hash: "", search: "?window=settings" }),
  ).toBe(true);
  expect(isSettingsWindowLocation({ hash: "#diagnostics", search: "" })).toBe(
    false,
  );
  expect(isSettingsWindowLocation(undefined)).toBe(false);

  const startingHtml = renderToStaticMarkup(
    createElement(SettingsWindowApp, {
      bridge: fakeBridge,
      session: fakeSession({ kind: "starting" }),
      settingsWindow: fakeSettingsBridge,
    }),
  );
  expect(startingHtml).toContain("Checking for a saved credential");
  expect(startingHtml).toContain('data-testid="settings-window-close"');

  const signedOutHtml = renderToStaticMarkup(
    createElement(SettingsWindowApp, {
      bridge: fakeBridge,
      session: fakeSession({ kind: "signedOut", error: "Session expired" }),
      settingsWindow: fakeSettingsBridge,
    }),
  );
  expect(signedOutHtml).toContain(
    "Sign in in the main Todo window to view Settings.",
  );
  expect(signedOutHtml).toContain("Session expired");
  expect(signedOutHtml).toContain("Check session");

  const unavailableHtml = renderToStaticMarkup(
    createElement(SettingsWindowApp, {
      bridge: fakeBridge,
      session: fakeSession({
        kind: "unavailable",
        error: "Server offline",
        canSignOut: true,
      }),
      settingsWindow: fakeSettingsBridge,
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
        tags: [],
        projects: [],
        counts: { all: 0, today: 0, overdue: 0, scheduled: 0, inbox: 0 },
        views: { all: [], today: [], overdue: [], scheduled: [], inbox: [] },
      },
      tasks: new Map(),
    } as never,
    pending: [],
    canWrite: true,
    reconnecting: false,
  };

  for (const [initialSection, expectedText] of [
    ["general", "Current Session"],
    ["server", "Server &amp; Profile Defaults"],
    ["notifications", "Desktop reminder notifications"],
    ["snapshots", "Snapshots"],
    ["tokens", "Access Tokens"],
    ["diagnostics", "Open Diagnostics"],
  ] as const) {
    const html = renderToStaticMarkup(
      createElement(SettingsWindowApp, {
        bridge: fakeBridge,
        session: fakeSession(profileView),
        settingsWindow: fakeSettingsBridge,
        initialSection,
      }),
    );
    expect(html).toContain('data-testid="settings-window-profile-select"');
    expect(html).toContain('data-testid="settings-window-close"');
    expect(html).toContain(expectedText);
  }
});

it("keeps Settings files under 600 lines with valid tokens and hygiene", () => {
  const root = join(import.meta.dirname, "../../..");
  const files = [
    "apps/electron/desktop/settings-window.ts",
    "apps/electron/src/shell/settings-window-app.tsx",
    "apps/electron/src/shell/settings-window.css",
    "apps/electron/test/settings-window.test.ts",
  ] as const;
  const machinePath = new RegExp(`/${"Users"}/|/${"home"}/`, "u");

  for (const rel of files) {
    const text = readFileSync(join(root, rel), "utf8");
    const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    expect(lines, `${rel} lines`).toBeLessThan(600);
    expect(text, `${rel} machine path`).not.toMatch(machinePath);
  }

  const tsx = readFileSync(
    join(root, "apps/electron/src/shell/settings-window-app.tsx"),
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
  const settingsCss = readFileSync(
    join(root, "apps/electron/src/shell/settings-window.css"),
    "utf8",
  );
  const used = new Set(
    [...settingsCss.matchAll(/var\(\s*(--[a-z0-9-]+)/giu)]
      .map((m) => m[1])
      .filter(
        (token): token is string =>
          token !== undefined && token !== "--anchor-width",
      ),
  );
  expect([...used].filter((t) => !defined.has(t))).toEqual([]);
  expect(settingsCss).not.toMatch(/--warning|--tint-warning|--popover/u);
});
