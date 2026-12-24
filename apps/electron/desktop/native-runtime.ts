import type { BrowserWindowConstructorOptions } from "electron";
import { type AppMenuApi, createAppMenuController } from "./app-menu.ts";
import { channels, type DesktopAppearance } from "./bridge.ts";
import {
  type ClipboardImageSource,
  createClipboardCopyHandler,
  createFileChooser,
  type FileChooserDialogAdapter,
  readClipboardImageFromSource,
} from "./clipboard-native.ts";
import {
  createDesktopStateStore,
  type DesktopStateStore,
} from "./desktop-state.ts";
import type { DiagnosticsWindowBridgeHost } from "./diagnostics-window.ts";
import type { NativeBridgeHost } from "./ipc-native.ts";
import type { NotificationController } from "./notifications.ts";
import { remoteHostFolder } from "./remote-hosts.ts";
import {
  createSettingsWindowController,
  type SettingsBrowserWindow,
} from "./settings-window.ts";
import {
  createTrayComposerController,
  type DesktopTrayLike,
  type TrayComposerBrowserWindow,
  type TrayHandoffTarget,
  type TrayRect,
} from "./tray-composer.ts";
import {
  createWindowLifecycleController,
  type LifecycleApp,
  type LifecycleMainWindow,
} from "./window-lifecycle.ts";

export interface RuntimeMainWindow extends LifecycleMainWindow {
  readonly webContents: {
    isDestroyed(): boolean;
    send(channel: string, ...args: unknown[]): void;
  };
}

export interface RuntimeDiagnosticsHost extends DiagnosticsWindowBridgeHost {
  getWindow(): unknown;
  dispose(): void;
}

export interface DesktopNativeRuntimeDeps<
  W extends RuntimeMainWindow &
    SettingsBrowserWindow &
    TrayComposerBrowserWindow,
> {
  readonly app: LifecycleApp;
  readonly appName: string;
  readonly clipboard: ClipboardImageSource;
  readonly dialog: FileChooserDialogAdapter;
  readonly menuApi: AppMenuApi;
  readonly platform: NodeJS.Platform;
  readonly entry: string;
  readonly preload: string;
  readonly userData: string;
  readonly scratch: boolean;
  /** The key of the remote host in use, or null for the server on this computer. */
  readonly hostKey?: () => string | null;
  readonly writeText: (text: string) => void;
  readonly mainWindow: W;
  readonly setMainCompact: (compact: boolean) => void;
  readonly createWindow: (options: BrowserWindowConstructorOptions) => W;
  readonly createTray?: () => DesktopTrayLike;
  readonly getWorkArea?: () => TrayRect | undefined;
  readonly onChildWindowCreated: (window: W) => void;
  readonly diagnosticsWindow: RuntimeDiagnosticsHost;
  readonly notifications: Pick<NotificationController, "dispose">;
  readonly observe?: (event: string, data?: Record<string, unknown>) => void;
}

/** Wires Wave 7 native desktop controllers, cross-window sync, menu, tray, and lifecycle. */
export function createDesktopNativeRuntime<
  W extends RuntimeMainWindow &
    SettingsBrowserWindow &
    TrayComposerBrowserWindow,
>({
  app,
  appName,
  clipboard,
  dialog,
  menuApi,
  platform,
  entry,
  preload,
  userData,
  scratch,
  hostKey = () => null,
  writeText,
  mainWindow,
  setMainCompact,
  createWindow,
  createTray,
  getWorkArea,
  onChildWindowCreated,
  diagnosticsWindow,
  notifications,
  observe,
}: DesktopNativeRuntimeDeps<W>) {
  // Two hosts can have a Profile with the same id, so their drafts and Cursors never share a file.
  const stateStores = new Map<string | null, DesktopStateStore>();
  function stateStoreOf(key: string | null) {
    const stored = stateStores.get(key);
    if (stored) return stored;
    const store = createDesktopStateStore({
      userData: key === null ? userData : remoteHostFolder(userData, key),
      scratch,
    });
    stateStores.set(key, store);
    return store;
  }
  const clipboardHandler = createClipboardCopyHandler({ writeText });
  const effectiveClipboard: ClipboardImageSource = scratch
    ? {
        availableFormats: () => [],
        readBuffer: () => new Uint8Array(0),
      }
    : clipboard;
  const effectiveDialog: FileChooserDialogAdapter = scratch
    ? {
        showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      }
    : dialog;
  const readImage = () => readClipboardImageFromSource(effectiveClipboard);
  const fileChooser = createFileChooser(effectiveDialog, {
    title: "Attach files",
    buttonLabel: "Attach",
  });

  function sendToMain(channel: string, ...args: unknown[]) {
    if (mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) {
      return;
    }
    mainWindow.webContents.send(channel, ...args);
  }

  let disposed = false;

  const settingsWindow = createSettingsWindowController<W>({
    entry,
    preload,
    userData,
    scratch,
    syncActiveWindow: false,
    createWindow,
    onWindowCreated: onChildWindowCreated,
    ...(observe === undefined ? {} : { observe }),
  });

  let lifecycle!: ReturnType<typeof createWindowLifecycleController<W>>;

  const trayComposer = createTrayComposerController<W, DesktopTrayLike>({
    entry,
    preload,
    scratch,
    syncActiveWindow: false,
    ...(createTray === undefined ? {} : { createTray }),
    createWindow,
    ...(getWorkArea === undefined ? {} : { getWorkArea }),
    onWindowCreated: onChildWindowCreated,
    onHandoffToMain: async (target: TrayHandoffTarget) => {
      await lifecycle.showMainWindow();
      sendToMain(channels.trayMainSelectTask, target);
    },
    onOpenMainForSignIn: async () => {
      await lifecycle.showMainWindow();
    },
    ...(observe === undefined ? {} : { observe }),
  });

  let syncingAppearance = false;
  const syncAppearance = (
    origin: "diagnostics" | "settings" | "tray",
    next: DesktopAppearance,
    sourceId?: number,
  ) => {
    if (syncingAppearance) return;
    syncingAppearance = true;
    try {
      if (origin !== "diagnostics") {
        diagnosticsWindow.setAppearance(next, sourceId);
      }
      if (origin !== "settings") {
        settingsWindow.setAppearance(next, sourceId);
      }
      if (origin !== "tray") {
        trayComposer.setAppearance(next, sourceId);
      }
    } finally {
      syncingAppearance = false;
    }
  };

  let syncingAuthCleared = false;
  const syncAuthCleared = (
    origin: "diagnostics" | "settings" | "tray",
    sourceId?: number,
  ) => {
    if (syncingAuthCleared) return;
    syncingAuthCleared = true;
    try {
      if (origin !== "diagnostics") {
        diagnosticsWindow.notifyAuthCleared(sourceId);
      }
      if (origin !== "settings") {
        settingsWindow.notifyAuthCleared(sourceId);
      }
      if (origin !== "tray") {
        trayComposer.notifyAuthCleared(sourceId);
      }
    } finally {
      syncingAuthCleared = false;
    }
  };

  const syncSubscriptions = [
    diagnosticsWindow.subscribeAppearance((next, sourceId) =>
      syncAppearance("diagnostics", next, sourceId),
    ),
    settingsWindow.subscribeAppearance((next, sourceId) =>
      syncAppearance("settings", next, sourceId),
    ),
    trayComposer.subscribeAppearance((next, sourceId) =>
      syncAppearance("tray", next, sourceId),
    ),
    diagnosticsWindow.subscribeAuthCleared((sourceId) =>
      syncAuthCleared("diagnostics", sourceId),
    ),
    settingsWindow.subscribeAuthCleared((sourceId) =>
      syncAuthCleared("settings", sourceId),
    ),
    trayComposer.subscribeAuthCleared((sourceId) =>
      syncAuthCleared("tray", sourceId),
    ),
  ];

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const unsub of syncSubscriptions) unsub();
    syncSubscriptions.length = 0;
    lifecycle?.dispose();
    trayComposer.dispose();
    settingsWindow.dispose();
    diagnosticsWindow.dispose();
    notifications.dispose();
  }

  lifecycle = createWindowLifecycleController<W>({
    app,
    scratch,
    getMainWindow: () => (mainWindow.isDestroyed() ? undefined : mainWindow),
    onBeforeQuit: dispose,
    ...(observe === undefined ? {} : { observe }),
  });
  lifecycle.attachMainWindow(mainWindow);

  const appMenu = createAppMenuController({
    scratch,
    menuApi,
    appName,
    platform,
    compact: false,
    onOpenDiagnostics: () => diagnosticsWindow.open(),
    onOpenSettings: () => settingsWindow.open(),
    onQuickAdd: async () => {
      await lifecycle.showMainWindow();
      sendToMain(channels.menuQuickAdd);
    },
    onShowTodo: async () => {
      await lifecycle.showMainWindow();
    },
    onToggleCompact: async () => {
      await lifecycle.showMainWindow();
      sendToMain(channels.menuToggleCompact);
    },
    onToggleAppearance: (focusedWindow) => {
      if (focusedWindow && diagnosticsWindow.getWindow() === focusedWindow) {
        return;
      }
      sendToMain(channels.menuToggleAppearance);
    },
  });

  const native: NativeBridgeHost = {
    get stateStore() {
      return stateStoreOf(hostKey());
    },
    clipboard: clipboardHandler,
    readClipboardImage: readImage,
    fileChooser,
    settingsWindow,
    trayComposer,
  };

  return {
    native,
    settingsWindow,
    trayComposer,
    lifecycle,
    appMenu,
    setCompact(next: boolean) {
      setMainCompact(next);
      appMenu.setCompact(next);
    },
    showMainWindow: () => lifecycle.showMainWindow(),
    /** Drops what is held in memory for a remote host whose folder was removed. */
    forgetHost: (key: string) => {
      stateStores.delete(key);
    },
    dispose,
  };
}
