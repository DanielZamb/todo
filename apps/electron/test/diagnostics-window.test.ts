import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { isPrivate } from "../../../scripts/test-files.ts";
import { buildAppMenuTemplate, installAppMenu } from "../desktop/app-menu.ts";
import { assetPolicy } from "../desktop/asset-policy.ts";
import { channels, type DesktopAppearance } from "../desktop/bridge.ts";
import { memoryCredentials } from "../desktop/credentials.ts";
import {
  createDiagnosticsWindowController,
  DEFAULT_DIAGNOSTICS_BOUNDS,
  DIAGNOSTICS_WINDOW_BOUNDS_FILE,
  type DiagnosticsBrowserWindow,
  diagnosticsWindowWebPreferences,
  loadDiagnosticsBounds,
  MAX_DIAGNOSTICS_DIM,
  MIN_DIAGNOSTICS_HEIGHT,
  MIN_DIAGNOSTICS_WIDTH,
  parseDiagnosticsBounds,
  saveDiagnosticsBounds,
  validateDesktopAppearance,
} from "../desktop/diagnostics-window.ts";
import { desktopTransport } from "../desktop/endpoint.ts";
import { installBridge } from "../desktop/ipc.ts";

function fakeWebContents(id: number, entryUrl: string) {
  let destroyed = false;
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const onceListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const handlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => Promise<unknown>
  >();
  const sent: Array<{ channel: string; args: unknown[] }> = [];
  const mainFrame = { url: entryUrl };

  function emit(event: string, ...args: unknown[]) {
    for (const fn of [...(listeners.get(event) ?? [])]) {
      fn(...args);
    }
    const once = onceListeners.get(event);
    if (once) {
      onceListeners.delete(event);
      for (const fn of [...once]) fn(...args);
    }
  }

  const contents = {
    id,
    mainFrame,
    isDestroyed: () => destroyed,
    send(channel: string, ...args: unknown[]) {
      if (!destroyed) sent.push({ channel, args });
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(listener);
      return contents;
    },
    once(event: string, listener: (...args: unknown[]) => void) {
      let set = onceListeners.get(event);
      if (!set) {
        set = new Set();
        onceListeners.set(event, set);
      }
      set.add(listener);
      return contents;
    },
    setWindowOpenHandler() {},
    ipc: {
      handle(
        channel: string,
        fn: (event: unknown, ...args: unknown[]) => Promise<unknown>,
      ) {
        handlers.set(channel, fn);
      },
    },
    session: {
      on() {},
      setPermissionCheckHandler() {},
      setPermissionRequestHandler() {},
      webRequest: { onBeforeRequest() {} },
    },
  };

  return {
    contents,
    mainFrame,
    handlers,
    sent,
    emit,
    destroy() {
      destroyed = true;
      emit("destroyed");
    },
  };
}

function fakeBrowserWindow(
  id: number,
  entryUrl: string,
  initialBounds = { x: 40, y: 50, width: 960, height: 720 },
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

  const win: DiagnosticsBrowserWindow = {
    isDestroyed: () => destroyed,
    isMinimized: () => minimized,
    restore() {
      restored++;
      minimized = false;
    },
    show() {
      shown = true;
    },
    focus() {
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
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(listener);
      return win;
    },
    once(event, listener) {
      let set = onceListeners.get(event);
      if (!set) {
        set = new Set();
        onceListeners.set(event, set);
      }
      set.add(listener);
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
    setMinimized(next: boolean) {
      minimized = next;
    },
    setBounds(next: { x: number; y: number; width: number; height: number }) {
      bounds = { ...next };
    },
    emitWindow,
  };
}

it("validates, persists, and clamps Diagnostics window bounds and webPreferences safely", () => {
  const scratch = createScratchDirectory("diag-bounds-");
  try {
    const filePath = join(scratch.path, DIAGNOSTICS_WINDOW_BOUNDS_FILE);
    expect(loadDiagnosticsBounds(filePath)).toEqual(DEFAULT_DIAGNOSTICS_BOUNDS);

    expect(parseDiagnosticsBounds(null)).toBeUndefined();
    expect(parseDiagnosticsBounds([])).toBeUndefined();
    expect(
      parseDiagnosticsBounds({
        width: MIN_DIAGNOSTICS_WIDTH - 1,
        height: 600,
      }),
    ).toBeUndefined();
    expect(
      parseDiagnosticsBounds({
        width: 800,
        height: MIN_DIAGNOSTICS_HEIGHT - 1,
      }),
    ).toBeUndefined();
    expect(
      parseDiagnosticsBounds({
        width: 800,
        height: MAX_DIAGNOSTICS_DIM + 1,
      }),
    ).toBeUndefined();
    expect(
      parseDiagnosticsBounds({ width: 800.5, height: 600 }),
    ).toBeUndefined();
    expect(
      parseDiagnosticsBounds({ width: 800, height: 600, x: 50000, y: 10 }),
    ).toEqual({ width: 800, height: 600 });
    expect(
      parseDiagnosticsBounds({ width: 900, height: 680, x: 120, y: 80 }),
    ).toEqual({ width: 900, height: 680, x: 120, y: 80 });

    saveDiagnosticsBounds(filePath, {
      width: 1024,
      height: 760,
      x: 40,
      y: 60,
    });
    expect(isPrivate(filePath)).toBe(true);
    expect(loadDiagnosticsBounds(filePath)).toEqual({
      width: 1024,
      height: 760,
      x: 40,
      y: 60,
    });

    writeFileSync(filePath, "{bad json");
    expect(loadDiagnosticsBounds(filePath)).toEqual(DEFAULT_DIAGNOSTICS_BOUNDS);

    const standardPrefs = diagnosticsWindowWebPreferences(
      "/app/preload.mjs",
      false,
    );
    expect(standardPrefs).toEqual({
      partition: "todo-window",
      preload: "/app/preload.mjs",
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
    const scratchPrefs = diagnosticsWindowWebPreferences(
      "/app/preload.mjs",
      true,
    );
    expect(scratchPrefs.devTools).toBe(false);
    expect(scratchPrefs.spellcheck).toBe(false);

    expect(validateDesktopAppearance("light")).toBe("light");
    expect(validateDesktopAppearance("dark")).toBe("dark");
    expect(() => validateDesktopAppearance("system")).toThrow(
      "Todo bridge received an invalid appearance.",
    );
  } finally {
    scratch.remove();
  }
});

it("manages single-instance Diagnostics BrowserWindow, bounds persistence, scratch isolation, and broadcasts", async () => {
  const scratch = createScratchDirectory("diag-ctrl-");
  try {
    const appDir = join(scratch.path, "app");
    const userData = join(scratch.path, "user-data");
    mkdirSync(appDir, { recursive: true });
    mkdirSync(userData, { recursive: true });
    const entryFile = join(appDir, "index.html");
    writeFileSync(entryFile, "<!doctype html>");
    const entry = pathToFileURL(entryFile).href;

    const windows: Array<ReturnType<typeof fakeBrowserWindow>> = [];
    const createdHooks: number[] = [];
    const observed: string[] = [];

    const controller = createDiagnosticsWindowController({
      entry,
      preload: join(appDir, "preload.mjs"),
      userData,
      scratch: false,
      createWindow(options) {
        const fake = fakeBrowserWindow(10 + windows.length, entry, {
          x: typeof options.x === "number" ? options.x : 0,
          y: typeof options.y === "number" ? options.y : 0,
          width: options.width ?? 960,
          height: options.height ?? 720,
        });
        windows.push(fake);
        return fake.win;
      },
      onWindowCreated(win) {
        createdHooks.push(win.webContents.id);
      },
      observe(event) {
        observed.push(event);
      },
    });

    controller.setAppearance("dark", 1);
    expect(controller.getAppearance()).toBe("dark");

    await controller.open();
    expect(windows).toHaveLength(1);
    const first = windows[0];
    if (!first) throw new Error("expected first window");
    expect(createdHooks).toEqual([10]);
    expect(first.loads).toEqual([{ filePath: entryFile, hash: "diagnostics" }]);
    expect(first.shown).toBe(true);
    expect(first.focused).toBe(1);
    expect(observed).toEqual([
      "diagnostics-window-created",
      "diagnostics-window-loaded",
    ]);
    expect(first.wc.sent).toContainEqual({
      channel: channels.diagnosticsAppearanceChanged,
      args: ["dark"],
    });

    first.setMinimized(true);
    await controller.open();
    expect(windows).toHaveLength(1);
    expect(first.restored).toBe(1);
    expect(first.focused).toBe(2);

    first.setBounds({ x: 180, y: 90, width: 1120, height: 820 });
    first.emitWindow("resized");
    const boundsFile = join(userData, DIAGNOSTICS_WINDOW_BOUNDS_FILE);
    expect(JSON.parse(readFileSync(boundsFile, "utf8"))).toEqual({
      width: 1120,
      height: 820,
      x: 180,
      y: 90,
    });

    first.win.close();
    expect(controller.getWindow()).toBeUndefined();

    await controller.open();
    expect(windows).toHaveLength(2);
    const second = windows[1];
    if (!second) throw new Error("expected second window");
    expect(second.win.getBounds()).toEqual({
      width: 1120,
      height: 820,
      x: 180,
      y: 90,
    });

    const authEvents: Array<number | undefined> = [];
    const unsubAuth = controller.subscribeAuthCleared((sourceId) =>
      authEvents.push(sourceId),
    );
    controller.notifyAuthCleared(1);
    expect(authEvents).toEqual([1]);
    unsubAuth();

    controller.dispose();
    expect(controller.getWindow()).toBeUndefined();
    await controller.open();
    expect(windows).toHaveLength(2);

    const scratchUserData = join(scratch.path, "scratch-user-data");
    mkdirSync(scratchUserData, { recursive: true });
    let scratchWin: ReturnType<typeof fakeBrowserWindow> | undefined;
    const scratchController = createDiagnosticsWindowController({
      entry,
      preload: join(appDir, "preload.mjs"),
      userData: scratchUserData,
      scratch: true,
      createWindow() {
        scratchWin = fakeBrowserWindow(99, entry);
        return scratchWin.win;
      },
      onWindowCreated() {},
    });
    await scratchController.open();
    scratchWin?.setBounds({ x: 24, y: 36, width: 1080, height: 700 });
    scratchWin?.emitWindow("moved");
    expect(scratchController.getBoundsSnapshot()).toEqual({
      width: 1080,
      height: 700,
      x: 24,
      y: 36,
    });
    expect(
      existsSync(join(scratchUserData, DIAGNOSTICS_WINDOW_BOUNDS_FILE)),
    ).toBe(false);
    scratchController.dispose();
  } finally {
    scratch.remove();
  }
});

it("builds Window > Diagnostics menu with CmdOrCtrl+Shift+D and skips menu in scratch mode", () => {
  let opens = 0;
  const macTemplate = buildAppMenuTemplate({
    appName: "Todo",
    platform: "darwin",
    onOpenDiagnostics: () => {
      opens++;
    },
  });
  expect(macTemplate[0]).toMatchObject({ label: "Todo", role: "appMenu" });
  expect(macTemplate.some((item) => item.role === "editMenu")).toBe(true);
  const macWindow = macTemplate.find((item) => item.label === "Window");
  expect(macWindow).toMatchObject({ label: "Window", role: "windowMenu" });
  const submenu = Array.isArray(macWindow?.submenu) ? macWindow.submenu : [];
  expect(submenu.some((item) => item.role === "minimize")).toBe(true);
  expect(submenu.some((item) => item.role === "zoom")).toBe(true);
  expect(submenu.some((item) => item.role === "front")).toBe(true);
  const diagnosticsItem = submenu.find(
    (item) => typeof item === "object" && item.label === "Diagnostics",
  );
  expect(diagnosticsItem).toMatchObject({
    label: "Diagnostics",
    accelerator: "CommandOrControl+Shift+D",
  });
  if (
    diagnosticsItem &&
    typeof diagnosticsItem === "object" &&
    diagnosticsItem.click
  ) {
    diagnosticsItem.click({} as never, undefined, {} as never);
  }
  expect(opens).toBe(1);

  const linuxTemplate = buildAppMenuTemplate({
    appName: "Todo",
    platform: "linux",
    onOpenDiagnostics() {},
  });
  expect(linuxTemplate.some((item) => item.role === "appMenu")).toBe(false);
  expect(linuxTemplate.some((item) => item.role === "editMenu")).toBe(true);
  const linuxWindow = linuxTemplate.find((item) => item.label === "Window");
  expect(linuxWindow).toMatchObject({ label: "Window", role: "windowMenu" });
  const linuxWindowSubmenu = Array.isArray(linuxWindow?.submenu)
    ? linuxWindow.submenu
    : [];
  expect(linuxWindowSubmenu.some((item) => item.role === "minimize")).toBe(
    true,
  );
  expect(linuxWindowSubmenu.some((item) => item.role === "zoom")).toBe(true);
  expect(linuxWindowSubmenu.some((item) => item.role === "close")).toBe(true);
  expect(linuxWindowSubmenu.some((item) => item.role === "front")).toBe(false);

  const setCalls: unknown[] = [];
  let buildCalls = 0;
  const menuApi = {
    buildFromTemplate(template: unknown[]) {
      buildCalls++;
      return { template };
    },
    setApplicationMenu(menu: unknown) {
      setCalls.push(menu);
    },
  };

  expect(
    installAppMenu({
      scratch: true,
      menuApi,
      appName: "Todo",
      platform: "darwin",
      onOpenDiagnostics() {},
    }),
  ).toBeNull();
  expect(buildCalls).toBe(0);
  expect(setCalls).toEqual([null]);

  const installed = installAppMenu({
    scratch: false,
    menuApi,
    appName: "Todo",
    platform: "darwin",
    onOpenDiagnostics() {},
  });
  expect(buildCalls).toBe(1);
  expect(installed).not.toBeNull();
  expect(setCalls).toHaveLength(2);
});

it("allows #diagnostics and ?window=diagnostics in assetPolicy while rejecting foreign search or hosts", () => {
  const scratch = createScratchDirectory("diag-policy-");
  try {
    const appDir = join(scratch.path, "app");
    mkdirSync(appDir, { recursive: true });
    const entryFile = join(appDir, "index.html");
    writeFileSync(entryFile, "<!doctype html>");
    const entry = pathToFileURL(entryFile).href;
    const policy = assetPolicy(entry, () => "http://127.0.0.1:49999");

    expect(policy.entryPage(entry)).toBe(true);
    expect(policy.entryPage(`${entry}#diagnostics`)).toBe(true);
    expect(policy.entryPage(`${entry}?window=diagnostics`)).toBe(true);
    expect(policy.entryPage(`${entry}?window=other`)).toBe(false);
    expect(policy.entryPage("https://example.com/#diagnostics")).toBe(false);
  } finally {
    scratch.remove();
  }
});

it("wires diagnostics IPC channels without closing shared transport on secondary window destruction", async () => {
  const scratch = createScratchDirectory("diag-ipc-");
  try {
    const appDir = join(scratch.path, "app");
    mkdirSync(appDir, { recursive: true });
    const entryFile = join(appDir, "index.html");
    writeFileSync(entryFile, "<!doctype html>");
    const entry = pathToFileURL(entryFile).href;

    const transport = desktopTransport(join(scratch.path, "t.db"));
    const origClose = transport.http.close.bind(transport.http);
    let transportCloseCalls = 0;
    transport.http.close = () => {
      transportCloseCalls++;
      return origClose();
    };

    const policy = assetPolicy(entry, () => "http://127.0.0.1:49999");
    const credentials = memoryCredentials();
    let controllerOpens = 0;
    let currentAppearance: DesktopAppearance | undefined;
    const appearanceListeners = new Set<
      (appearance: DesktopAppearance, sourceId?: number) => void
    >();
    const authListeners = new Set<(sourceId?: number) => void>();

    const diagnosticsHost = {
      async open() {
        controllerOpens++;
      },
      getAppearance: () => currentAppearance,
      setAppearance(next: DesktopAppearance, sourceId?: number) {
        currentAppearance = next;
        for (const listener of appearanceListeners) listener(next, sourceId);
      },
      subscribeAppearance(
        listener: (appearance: DesktopAppearance, sourceId?: number) => void,
      ) {
        appearanceListeners.add(listener);
        return () => appearanceListeners.delete(listener);
      },
      notifyAuthCleared(sourceId?: number) {
        for (const listener of authListeners) listener(sourceId);
      },
      subscribeAuthCleared(listener: (sourceId?: number) => void) {
        authListeners.add(listener);
        return () => authListeners.delete(listener);
      },
    };

    const mainWc = fakeWebContents(1, entry);
    const diagWc = fakeWebContents(2, `${entry}#diagnostics`);

    installBridge({
      contents: mainWc.contents as never,
      policy,
      transport,
      credentials,
      copyText() {},
      setCompact() {},
      observe() {},
      diagnostics: diagnosticsHost,
      ownsTransport: true,
    });
    installBridge({
      contents: diagWc.contents as never,
      policy,
      transport,
      credentials,
      copyText() {},
      setCompact() {},
      observe() {},
      diagnostics: diagnosticsHost,
      ownsTransport: false,
    });

    const trustedMain = {
      sender: mainWc.contents,
      senderFrame: mainWc.mainFrame,
    };
    const untrusted = { sender: {}, senderFrame: mainWc.mainFrame };

    await expect(
      mainWc.handlers.get(channels.diagnosticsOpen)?.(untrusted),
    ).rejects.toThrow("Todo bridge refused an untrusted frame.");

    await mainWc.handlers.get(channels.diagnosticsOpen)?.(trustedMain);
    expect(controllerOpens).toBe(1);

    await expect(
      mainWc.handlers.get(channels.diagnosticsAppearanceSet)?.(
        trustedMain,
        "sepia",
      ),
    ).rejects.toThrow("Todo bridge operation failed.");
    expect(currentAppearance).toBeUndefined();

    await mainWc.handlers.get(channels.diagnosticsAppearanceSet)?.(
      trustedMain,
      "dark",
    );
    expect(currentAppearance).toBe("dark");
    expect(mainWc.sent).toEqual([]);
    expect(diagWc.sent).toContainEqual({
      channel: channels.diagnosticsAppearanceChanged,
      args: ["dark"],
    });

    await mainWc.handlers.get(channels.diagnosticsAuthCleared)?.(trustedMain);
    expect(
      mainWc.sent.filter((m) => m.channel === channels.diagnosticsAuthCleared),
    ).toHaveLength(0);
    expect(
      diagWc.sent.filter((m) => m.channel === channels.diagnosticsAuthCleared),
    ).toHaveLength(1);

    // Closing the secondary Diagnostics window must NOT close shared transport and must unsubscribe listeners.
    diagWc.destroy();
    expect(transportCloseCalls).toBe(0);
    expect(appearanceListeners.size).toBe(1);
    expect(authListeners.size).toBe(1);

    await mainWc.handlers.get(channels.diagnosticsAppearanceSet)?.(
      trustedMain,
      "light",
    );
    expect(
      diagWc.sent.filter(
        (m) =>
          m.channel === channels.diagnosticsAppearanceChanged &&
          m.args[0] === "light",
      ),
    ).toHaveLength(0);

    // Closing the main owning window closes the shared transport.
    mainWc.destroy();
    expect(transportCloseCalls).toBe(1);
    expect(appearanceListeners.size).toBe(0);
    expect(authListeners.size).toBe(0);
  } finally {
    scratch.remove();
  }
});
