import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "@effect/vitest";
import { work } from "../../../packages/client-core/test/sync-fixture.ts";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { isPrivate } from "../../../scripts/test-files.ts";
import { assetPolicy } from "../desktop/asset-policy.ts";
import { channels } from "../desktop/bridge.ts";
import {
  DESKTOP_CONTENT_SECURITY_POLICY,
  installBrowserPolicy,
} from "../desktop/browser-policy.ts";
import { memoryCredentials } from "../desktop/credentials.ts";
import { createDesktopStateStore } from "../desktop/desktop-state.ts";
import {
  DIAGNOSTICS_WINDOW_BOUNDS_FILE,
  diagnosticsWindowWebPreferences,
  saveDiagnosticsBounds,
} from "../desktop/diagnostics-window.ts";
import { installBridge } from "../desktop/ipc.ts";
import { createDesktopNativeRuntime } from "../desktop/native-runtime.ts";
import {
  SETTINGS_WINDOW_BOUNDS_FILE,
  saveSettingsBounds,
  settingsWindowWebPreferences,
} from "../desktop/settings-window.ts";
import { trayComposerWebPreferences } from "../desktop/tray-composer.ts";
import { createDesktopSession } from "../src/session/session.ts";
import { at, setup, source } from "./auth-session-cases.ts";

type HeadersCallback = (
  details: {
    resourceType: string;
    responseHeaders?: Record<string, string[]>;
  },
  callback: (res: { responseHeaders?: Record<string, string[]> }) => void,
) => void;

type FakeSession = {
  sessionEvents: string[];
  counts: () => {
    beforeRequestCount: number;
    headersReceivedCount: number;
    willDownloadCount: number;
  };
  triggerHeadersReceived: (details: {
    resourceType: string;
    responseHeaders?: Record<string, string[]>;
  }) => { responseHeaders?: Record<string, string[]> } | undefined;
  webRequest: {
    onBeforeRequest: () => void;
    onHeadersReceived: (fn: HeadersCallback) => void;
  };
  on: (event: string) => void;
  setPermissionCheckHandler: () => void;
  setPermissionRequestHandler: () => void;
};

function createFakeSession(): FakeSession {
  const sessionEvents: string[] = [];
  let beforeRequestCount = 0;
  let headersReceivedCount = 0;
  let willDownloadCount = 0;
  let headersListener: HeadersCallback | undefined;
  return {
    sessionEvents,
    counts: () => ({
      beforeRequestCount,
      headersReceivedCount,
      willDownloadCount,
    }),
    triggerHeadersReceived(details) {
      let result: { responseHeaders?: Record<string, string[]> } | undefined;
      headersListener?.(details, (res) => {
        result = res;
      });
      return result;
    },
    webRequest: {
      onBeforeRequest: () => {
        beforeRequestCount += 1;
      },
      onHeadersReceived: (fn) => {
        headersReceivedCount += 1;
        headersListener = fn;
      },
    },
    on: (event: string) => {
      sessionEvents.push(event);
      if (event === "will-download") willDownloadCount += 1;
    },
    setPermissionCheckHandler: () => {},
    setPermissionRequestHandler: () => {},
  };
}

function fakeWebContents(
  id: number,
  entryUrl: string,
  sharedSession?: FakeSession,
) {
  let destroyed = false;
  const ipcHandlers = new Map<
    string,
    (event: unknown, value: unknown) => unknown
  >();
  const contentListeners = new Map<
    string,
    Array<(...args: unknown[]) => void>
  >();
  const onceListeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const sent: Array<{ channel: string; args: unknown[] }> = [];

  const session = sharedSession ?? createFakeSession();

  const contents = {
    id,
    mainFrame: { url: entryUrl },
    isDestroyed: () => destroyed,
    send(channel: string, ...args: unknown[]) {
      sent.push({ channel, args });
    },
    ipc: {
      handle(channel: string, fn: (event: unknown, value: unknown) => unknown) {
        ipcHandlers.set(channel, fn);
      },
    },
    session,
    setWindowOpenHandler: () => {},
    on(event: string, fn: (...args: unknown[]) => void) {
      const list = contentListeners.get(event) ?? [];
      list.push(fn);
      contentListeners.set(event, list);
      return contents;
    },
    once(event: string, fn: (...args: unknown[]) => void) {
      const list = onceListeners.get(event) ?? [];
      list.push(fn);
      onceListeners.set(event, list);
      return contents;
    },
  };

  return {
    contents,
    sent,
    session,
    invoke(channel: string, value?: unknown) {
      const handler = ipcHandlers.get(channel);
      if (!handler) throw new Error(`Missing handler for ${channel}`);
      return handler(
        { sender: contents, senderFrame: contents.mainFrame },
        value,
      );
    },
    emitContent(event: string, ...args: unknown[]) {
      for (const fn of contentListeners.get(event) ?? []) fn(...args);
      if (event === "destroyed") destroyed = true;
      const once = onceListeners.get(event);
      if (once) {
        onceListeners.delete(event);
        for (const fn of once) fn(...args);
      }
    },
  };
}

it("P1-1: handleExternalSignOut drops in-memory tok_ credential without clearing disk again", async () => {
  const ctx = setup("tok_scratch-model-credential");
  const session = createDesktopSession(ctx.bridge);
  try {
    await session.restore();
    session.choose(work.id, source);
    await at(session, "A-work");
    expect(session.getView().kind).toBe("profile");

    // Sibling window cleared disk credential first, then broadcast authCleared
    let clearCalls = 0;
    const realClear = ctx.bridge.credential.clear.bind(ctx.bridge.credential);
    await realClear();
    ctx.bridge.credential.clear = async () => {
      clearCalls += 1;
      await realClear();
    };

    session.handleExternalSignOut();
    expect(session.getView()).toEqual({ kind: "signedOut" });
    expect(clearCalls).toBe(0);

    // Subsequent restore cannot resurrect stale in-memory token
    await session.restore();
    expect(session.getView()).toEqual({ kind: "signedOut" });
  } finally {
    session.close();
  }
});

it("P1-2 & P2-5 & P2-6 & P2-7 & P3-1 & P2-1: child notifications, per-window HTTP exchanges, clipboard guard, state wipe, CSP, and session dedupe", async () => {
  const scratch = createScratchDirectory("m8-4-ipc-");
  try {
    const appDir = join(scratch.path, "app");
    const userData = join(scratch.path, "user-data");
    mkdirSync(appDir, { recursive: true });
    const entry = pathToFileURL(join(appDir, "index.html")).href;
    const policy = assetPolicy(entry, () => "http://127.0.0.1:59999");

    const openCalls: string[] = [];
    const cancelCalls: string[] = [];
    let closePipeCalls = 0;
    let streamingMode = false;
    const readReplies: Array<Uint8Array | null> = [null];
    const transport = {
      current: () => undefined,
      discover: vi.fn(),
      initialize: vi.fn(),
      resetPassphrase: vi.fn(async () => ({
        ok: true as const,
        sessionsRevoked: 1,
      })),
      http: {
        async open(value: unknown) {
          const id = (value as { id: string }).id;
          openCalls.push(id);
          return {
            kind: "response" as const,
            status: 200,
            statusText: "OK",
            headers: [] as [string, string][],
            streaming: streamingMode,
          };
        },
        async read() {
          return readReplies.shift() ?? null;
        },
        cancel(value: unknown) {
          cancelCalls.push((value as { id: string }).id);
        },
        close() {
          closePipeCalls += 1;
        },
      },
    };

    const clearNotifications = vi.fn();
    let openedListeners = 0;
    let statusListeners = 0;
    const notifications = {
      getStatus: vi.fn(async () => ({
        enabled: true,
        supported: true,
        permission: "granted" as const,
      })),
      setEnabled: vi.fn(async (enabled: boolean) => ({
        enabled,
        supported: true,
        permission: "granted" as const,
      })),
      showReminder: vi.fn(),
      showTest: vi.fn(async () => ({ kind: "shown" as const, id: "test-1" })),
      clear: clearNotifications,
      focus: vi.fn(),
      subscribeOpened: () => {
        openedListeners += 1;
        return () => {};
      },
      subscribeStatusChanged: () => {
        statusListeners += 1;
        return () => {};
      },
      dispose: vi.fn(),
    };

    const stateStore = createDesktopStateStore({ userData, scratch: false });
    stateStore.setQuickAddDraft("work", "unsaved secret draft");
    expect(stateStore.getQuickAddDraft("work")).toBe("unsaved secret draft");

    const copiedTexts: string[] = [];
    const mainWc = fakeWebContents(1, entry);
    const childWc = fakeWebContents(2, `${entry}#settings`, mainWc.session);

    installBridge({
      contents: mainWc.contents as never,
      policy,
      transport: transport as never,
      credentials: memoryCredentials(),
      copyText: (t) => copiedTexts.push(t),
      setCompact: () => {},
      notifications: notifications as never,
      native: { stateStore },
      observe: () => {},
    });
    installBridge({
      contents: childWc.contents as never,
      policy,
      transport: transport as never,
      credentials: memoryCredentials(),
      copyText: (t) => copiedTexts.push(t),
      setCompact: () => {},
      notifications: notifications as never,
      native: { stateStore },
      ownsTransport: false,
      observe: () => {},
    });

    // P3-1: session-wide hooks installed only once despite 3 windows sharing session (both via installBridge & direct installBrowserPolicy)
    const thirdWc = fakeWebContents(3, `${entry}#diag`, mainWc.session);
    installBrowserPolicy(thirdWc.contents as never, policy, () => {});
    expect(mainWc.session.counts()).toEqual({
      beforeRequestCount: 1,
      headersReceivedCount: 1,
      willDownloadCount: 1,
    });

    // P2-1: CSP injected on mainFrame only
    expect(
      mainWc.session.triggerHeadersReceived({
        resourceType: "mainFrame",
        responseHeaders: { "X-Test": ["1"] },
      }),
    ).toEqual({
      responseHeaders: {
        "X-Test": ["1"],
        "Content-Security-Policy": [DESKTOP_CONTENT_SECURITY_POLICY],
      },
    });
    expect(
      mainWc.session.triggerHeadersReceived({ resourceType: "xhr" }),
    ).toEqual({});

    // P1-2: Child settings window handles notifications, subscribes status only (no opened)
    expect(openedListeners).toBe(1);
    expect(statusListeners).toBe(2);
    await expect(
      childWc.invoke(channels.notificationStatus),
    ).resolves.toMatchObject({
      enabled: true,
    });
    await expect(
      childWc.invoke(channels.notificationSetEnabled, false),
    ).resolves.toMatchObject({ enabled: false });

    // P2-5: Non-streaming & EOF exchanges clean up; Main navigation only cancels Main's own open streams
    streamingMode = false;
    await mainWc.invoke(channels.httpOpen, { id: "inline-1", pin: "p" });
    streamingMode = true;
    await mainWc.invoke(channels.httpOpen, { id: "main-stream", pin: "p" });
    await childWc.invoke(channels.httpOpen, { id: "child-stream", pin: "p" });

    mainWc.emitContent("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: false,
    });
    expect(cancelCalls).toEqual(["main-stream"]);
    expect(closePipeCalls).toBe(0);
    expect(clearNotifications).toHaveBeenCalledTimes(1);

    // Child navigation does NOT call notifications.clear()
    childWc.emitContent("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: false,
    });
    expect(cancelCalls).toEqual(["main-stream", "child-stream"]);
    expect(clearNotifications).toHaveBeenCalledTimes(1);

    // P2-6: Control characters rejected cleanly in copyText (collapsed to bridge error), normal multiline allowed
    await expect(
      mainWc.invoke(channels.copyText, "bad\u0000text"),
    ).rejects.toThrow("Todo bridge operation failed.");
    await mainWc.invoke(channels.copyText, "line1\nline2\t");
    expect(copiedTexts).toEqual(["line1\nline2\t"]);

    // P2-7: clearCredential & resetPassphrase wipe stateStore
    await mainWc.invoke(channels.clearCredential);
    expect(stateStore.getQuickAddDraft("work")).toBe("");
    stateStore.setQuickAddDraft("work", "after-signin");
    await mainWc.invoke(channels.resetPassphrase, {
      accountPassword: "old",
      newPassphrase: "correct horse battery staple",
    });
    expect(stateStore.getQuickAddDraft("work")).toBe("");

    // Pipe closes only when Main is destroyed
    childWc.emitContent("destroyed");
    expect(closePipeCalls).toBe(0);
    expect(clearNotifications).toHaveBeenCalledTimes(1);
    mainWc.emitContent("destroyed");
    expect(closePipeCalls).toBe(1);
    expect(clearNotifications).toHaveBeenCalledTimes(2);
  } finally {
    scratch.remove();
  }
});

it("P1-3: scratch mode isolates native clipboard image reads and file chooser dialogs", async () => {
  const scratch = createScratchDirectory("m8-4-scratch-");
  try {
    const clipboardSpy = {
      availableFormats: vi.fn(() => ["image/png"]),
      readBuffer: vi.fn(() => Uint8Array.from([137, 80, 78, 71])),
    };
    const dialogSpy = {
      showOpenDialog: vi.fn(async () => ({
        canceled: false,
        filePaths: ["/sensitive/path.txt"],
      })),
    };
    const runtime = createDesktopNativeRuntime({
      app: { on: () => {}, once: () => {}, isReady: () => true } as never,
      appName: "Todo",
      clipboard: clipboardSpy,
      dialog: dialogSpy,
      menuApi: { buildFromTemplate: () => ({}), setApplicationMenu: () => {} },
      platform: "darwin",
      entry: "file:///app/index.html",
      preload: "/app/preload.cjs",
      userData: join(scratch.path, "user-data"),
      scratch: true,
      writeText: () => {},
      mainWindow: {
        isDestroyed: () => false,
        isMinimized: () => false,
        isVisible: () => false,
        show: () => {},
        focus: () => {},
        restore: () => {},
        hide: () => {},
        on: () => {},
        webContents: { isDestroyed: () => false, send: () => {} },
      } as never,
      setMainCompact: () => {},
      createWindow: () => {
        throw new Error("unused");
      },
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

    await expect(runtime.native.readClipboardImage?.()).resolves.toBeNull();
    await expect(runtime.native.fileChooser?.chooseFiles()).resolves.toEqual(
      [],
    );
    expect(clipboardSpy.availableFormats).not.toHaveBeenCalled();
    expect(clipboardSpy.readBuffer).not.toHaveBeenCalled();
    expect(dialogSpy.showOpenDialog).not.toHaveBeenCalled();
  } finally {
    scratch.remove();
  }
});

it("P3-3 & P3-4 & P2-1 index.html: atomic 0600 bounds persistence, explicit webPreferences, and CSP meta", () => {
  const scratch = createScratchDirectory("m8-4-bounds-");
  try {
    const settingsPath = join(scratch.path, SETTINGS_WINDOW_BOUNDS_FILE);
    const diagPath = join(scratch.path, DIAGNOSTICS_WINDOW_BOUNDS_FILE);
    saveSettingsBounds(settingsPath, { width: 880, height: 680, x: 10, y: 20 });
    saveDiagnosticsBounds(diagPath, { width: 960, height: 720, x: 30, y: 40 });

    expect(existsSync(settingsPath)).toBe(true);
    expect(existsSync(diagPath)).toBe(true);
    expect(isPrivate(settingsPath)).toBe(true);
    expect(isPrivate(diagPath)).toBe(true);
    expect(readdirSync(scratch.path).sort()).toEqual([
      DIAGNOSTICS_WINDOW_BOUNDS_FILE,
      SETTINGS_WINDOW_BOUNDS_FILE,
    ]);

    for (const prefs of [
      settingsWindowWebPreferences("/app/preload.cjs", false),
      diagnosticsWindowWebPreferences("/app/preload.cjs", false),
      trayComposerWebPreferences("/app/preload.cjs", false),
    ]) {
      expect(prefs.webviewTag).toBe(false);
      expect(prefs.allowRunningInsecureContent).toBe(false);
      expect(prefs.contextIsolation).toBe(true);
      expect(prefs.sandbox).toBe(true);
      expect(prefs.nodeIntegration).toBe(false);
      expect(prefs.webSecurity).toBe(true);
    }

    const html = readFileSync(
      join(import.meta.dirname, "../index.html"),
      "utf8",
    );
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain("object-src 'none'");
  } finally {
    scratch.remove();
  }
});

it("P3-2: delivers cross-window appearance and authCleared broadcasts once per window when wired through nativeRuntime", async () => {
  const scratch = createScratchDirectory("m8-4-broadcast-dedupe-");
  try {
    const appDir = join(scratch.path, "app");
    const userData = join(scratch.path, "user-data");
    mkdirSync(appDir, { recursive: true });
    mkdirSync(userData, { recursive: true });
    const entry = pathToFileURL(join(appDir, "index.html")).href;
    const policy = assetPolicy(entry, () => undefined);
    const transport = {
      current: () => undefined,
      http: {
        open: async () => {
          throw new Error("unused");
        },
        read: async () => null,
        cancel: () => {},
        close: () => {},
      },
    };

    const wrapWindow = (wcWrapper: ReturnType<typeof fakeWebContents>) => {
      let destroyed = false;
      const onceListeners = new Map<string, Array<() => void>>();
      return {
        id: wcWrapper.contents.id,
        isDestroyed: () => destroyed,
        isMinimized: () => false,
        isVisible: () => true,
        show: () => {},
        focus: () => {},
        restore: () => {},
        hide: () => {},
        on: () => {},
        once(event: string, fn: () => void) {
          const list = onceListeners.get(event) ?? [];
          list.push(fn);
          onceListeners.set(event, list);
        },
        close() {
          destroyed = true;
          wcWrapper.emitContent("destroyed");
          const once = onceListeners.get("closed");
          if (once) {
            onceListeners.delete("closed");
            for (const fn of once) fn();
          }
        },
        getBounds: () => ({ x: 0, y: 0, width: 880, height: 680 }),
        setBounds: () => {},
        loadFile: async () => {
          wcWrapper.emitContent("did-finish-load");
        },
        webContents: wcWrapper.contents,
      };
    };

    const mainWc = fakeWebContents(1, entry);
    const settingsWc = fakeWebContents(2, `${entry}#settings`, mainWc.session);
    const mainWin = wrapWindow(mainWc);
    let runtime!: ReturnType<typeof createDesktopNativeRuntime>;

    runtime = createDesktopNativeRuntime({
      app: {
        on: () => {},
        removeListener: () => {},
        quit: () => {},
      },
      appName: "Todo",
      clipboard: {
        availableFormats: () => [],
        readBuffer: () => new Uint8Array(0),
      },
      dialog: {
        showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      },
      menuApi: { buildFromTemplate: () => ({}), setApplicationMenu: () => {} },
      platform: "darwin",
      entry,
      preload: join(appDir, "preload.cjs"),
      userData,
      scratch: false,
      writeText: () => {},
      mainWindow: mainWin as never,
      setMainCompact: () => {},
      createWindow: () => wrapWindow(settingsWc) as never,
      onChildWindowCreated: (win) => {
        const w = win as ReturnType<typeof wrapWindow>;
        const childWc =
          w.webContents === settingsWc.contents ? settingsWc : mainWc;
        installBridge({
          contents: childWc.contents as never,
          policy,
          transport: transport as never,
          credentials: memoryCredentials(),
          copyText: () => {},
          setCompact: () => {},
          native: runtime.native,
          ownsTransport: false,
          observe: () => {},
        });
      },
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
      installBridge({
        contents: mainWc.contents as never,
        policy,
        transport: transport as never,
        credentials: memoryCredentials(),
        copyText: () => {},
        setCompact: () => {},
        native: runtime.native,
        observe: () => {},
      });

      await runtime.native.settingsWindow?.open();
      settingsWc.sent.length = 0;

      await mainWc.invoke(channels.settingsAppearanceSet, "dark");
      await mainWc.invoke(channels.settingsAuthCleared);

      expect(
        settingsWc.sent.filter(
          (m) => m.channel === channels.settingsAppearanceChanged,
        ),
      ).toEqual([
        { channel: channels.settingsAppearanceChanged, args: ["dark"] },
      ]);
      expect(
        settingsWc.sent.filter(
          (m) => m.channel === channels.settingsAuthCleared,
        ),
      ).toEqual([{ channel: channels.settingsAuthCleared, args: [] }]);
    } finally {
      runtime.dispose();
    }
  } finally {
    scratch.remove();
  }
});
