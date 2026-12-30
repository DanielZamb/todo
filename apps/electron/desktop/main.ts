import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  clipboard,
  dialog,
  Menu,
  Notification,
  nativeImage,
  powerMonitor,
  safeStorage,
  screen,
  shell,
  Tray,
} from "electron";
import { assetPolicy } from "./asset-policy.ts";
import { type Credentials, memoryCredentials } from "./credentials.ts";
import { createMacLaunchServicesOpener } from "./desktop-shell-opener.ts";
import {
  createDesktopShellActions,
  isHeadlessOrTestShellEnv,
} from "./desktop-shell-paths.ts";
import { createDiagnosticsWindowController } from "./diagnostics-window.ts";
import { desktopTransport } from "./endpoint.ts";
import { forgetHostFolder, hostCredentials } from "./host-storage.ts";
import { installBridge } from "./ipc.ts";
import {
  createDesktopManagedServer,
  resolveManagedServerHome,
} from "./managed-server.ts";
import { createDesktopNativeRuntime } from "./native-runtime.ts";
import {
  createElectronNotificationAdapter,
  createNotificationController,
  createScratchNotificationAdapter,
} from "./notifications.ts";
import { desktopHosts, remoteHostFile, shellForHost } from "./remote-hosts.ts";
import { configureScratch, scratchRecord } from "./scratch.ts";
import { createTrayIconImage } from "./tray-icon.ts";
import {
  configureWindowsAppIdentity,
  resolveWindowIconPath,
} from "./window-icon.ts";
import { loadDesktopWindow } from "./window-load.ts";
import { windowMode } from "./window-mode.ts";

export const ELECTRON_USERDATA_NAME = "todo-v2";
export const TODO_ELECTRON_USER_DATA_DIR_ENV = "TODO_ELECTRON_USER_DATA_DIR";

function hasExplicitUserDataDirArg(argv: readonly string[]): boolean {
  return argv.some(
    (arg) => arg === "--user-data-dir" || arg.startsWith("--user-data-dir="),
  );
}

/**
 * Resolves the `userData` override (`todo-v2` under `appData`),
 * preserving `--scratch`, explicit `--user-data-dir`, and env overrides.
 */
export function resolveDesktopUserDataPath(input: {
  readonly scratch: boolean;
  readonly appDataPath: string;
  readonly argv?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly hasUserDataDirSwitch?: boolean;
  readonly userDataName?: string;
}): string | undefined {
  if (input.scratch) return undefined;
  const argv = input.argv ?? [];
  if (input.hasUserDataDirSwitch || hasExplicitUserDataDirArg(argv)) {
    return undefined;
  }
  const envOverride = input.env?.[TODO_ELECTRON_USER_DATA_DIR_ENV]?.trim();
  if (envOverride) {
    if (!isAbsolute(envOverride)) {
      throw new Error(`${TODO_ELECTRON_USER_DATA_DIR_ENV} must be absolute.`);
    }
    return resolve(envOverride);
  }
  const dirName = input.userDataName?.trim() || ELECTRON_USERDATA_NAME;
  return join(input.appDataPath, dirName);
}

export function configureDesktopUserData(
  desktopApp: {
    getPath(name: "appData"): string;
    setPath(name: "userData", path: string): void;
    readonly commandLine?: { hasSwitch(name: string): boolean };
  },
  options: {
    readonly scratch: boolean;
    readonly argv?: readonly string[];
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly userDataName?: string;
  },
): string | undefined {
  const resolved = resolveDesktopUserDataPath({
    scratch: options.scratch,
    appDataPath: desktopApp.getPath("appData"),
    ...(options.argv ? { argv: options.argv } : {}),
    ...(options.env ? { env: options.env } : {}),
    ...(options.userDataName ? { userDataName: options.userDataName } : {}),
    hasUserDataDirSwitch: Boolean(
      desktopApp.commandLine?.hasSwitch("user-data-dir"),
    ),
  });
  if (resolved !== undefined) {
    desktopApp.setPath("userData", resolved);
  }
  return resolved;
}

const scratchMode = process.argv.includes("--scratch");
let startupPhase = "configure";

async function main() {
  const entry = pathToFileURL(
    join(app.getAppPath(), "dist/renderer/index.html"),
  ).href;
  const noSandbox = app.commandLine.hasSwitch("no-sandbox");
  if (
    scratchMode
      ? !noSandbox ||
        !app.commandLine.hasSwitch("disable-gpu") ||
        !app.commandLine.hasSwitch("use-mock-keychain")
      : noSandbox
  )
    throw new Error("Chromium launch flags do not match Todo's launch mode.");
  const scratch = scratchMode ? configureScratch(app) : undefined;
  configureWindowsAppIdentity(app, process.platform, Boolean(scratch));
  configureDesktopUserData(app, {
    scratch: Boolean(scratch),
    argv: process.argv,
    env: process.env,
  });
  const database =
    scratch?.database ??
    process.env.TODO_DB ??
    join(app.getPath("home"), ".todo", "todo.db");
  if (!isAbsolute(database)) throw new Error("TODO_DB must be absolute.");
  const localTransport = desktopTransport(resolve(database), scratch?.ports);
  const observe = scratch ? scratchRecord : () => {};
  const signalQuit = () => app.quit();
  process.once("SIGTERM", signalQuit);
  process.once("SIGINT", signalQuit);

  startupPhase = "when-ready";
  await app.whenReady();
  const userData = app.getPath("userData");
  mkdirSync(userData, { recursive: true, mode: 0o700 });
  const databaseKey = createHash("sha256")
    .update(resolve(database))
    .digest("hex");
  let nativeRuntime: ReturnType<typeof createDesktopNativeRuntime> | undefined;
  // A scratch app reaches only the servers it started, so it has no remote hosts.
  const hosts = scratch
    ? undefined
    : desktopHosts({
        local: localTransport,
        storage: remoteHostFile(join(userData, "remotes.json")),
        useStored: process.env.TODO_DB === undefined,
        forget(key) {
          forgetHostFolder(userData, key);
          nativeRuntime?.forgetHost(key);
        },
      });
  const transport = hosts?.transport ?? localTransport;
  const policy = assetPolicy(entry, () => localTransport.current()?.origin);
  const hostKey = () => hosts?.key() ?? null;
  const credentials: Credentials = scratch
    ? memoryCredentials()
    : hostCredentials({
        userData,
        local: join(userData, `credential-${databaseKey}`),
        hostKey,
        storage: safeStorage,
      });
  // Routes that failed while the computer slept are asked again at once.
  powerMonitor.on("resume", () => void hosts?.check());
  // The scratch clipboard is write-only to callers, as the native clipboard is here.
  const scratchClipboard = memoryCredentials();
  startupPhase = "create-window";
  if (scratch) Menu.setApplicationMenu(null);

  const windowIcon = resolveWindowIconPath({
    platform: process.platform,
    appPath: app.getAppPath(),
    ...(process.resourcesPath ? { resourcesPath: process.resourcesPath } : {}),
  });
  const createDesktopWindow = (options: BrowserWindowConstructorOptions) =>
    new BrowserWindow({
      ...(windowIcon ? { icon: windowIcon } : {}),
      ...options,
    });

  const window = createDesktopWindow({
    width: 1100,
    height: 750,
    minWidth: 320,
    show: false,
    webPreferences: {
      partition: "todo-window",
      preload: join(app.getAppPath(), "dist/desktop/preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
      devTools: !scratch,
      spellcheck: !scratch,
      navigateOnDragDrop: false,
    },
  });
  observe("window-created", { pid: process.pid });
  const managedServer = createDesktopManagedServer({
    home: resolveManagedServerHome(process.env, app.getPath("home")),
    bundled:
      process.env.TODO_MANAGED_SERVER_BIN ??
      join(
        process.resourcesPath ?? resolve("."),
        "bin",
        process.platform === "win32" ? "todo-server.exe" : "todo-server",
      ),
  });
  const stubOsShell = isHeadlessOrTestShellEnv(Boolean(scratch), process.env);
  const recordDesktopShell = (action: string, target: string) => {
    observe("desktop-shell-action", {
      action,
      sha256: createHash("sha256").update(target).digest("hex"),
    });
  };
  const localShell = createDesktopShellActions({
    database: resolve(database),
    openPath: stubOsShell
      ? async (path) => {
          recordDesktopShell("openPath", path);
          return "";
        }
      : (path) => shell.openPath(path),
    showItemInFolder: stubOsShell
      ? (path) => {
          recordDesktopShell("showItemInFolder", path);
        }
      : (path) => shell.showItemInFolder(path),
    openExternal: stubOsShell
      ? async (url) => {
          recordDesktopShell("openExternal", url);
        }
      : (url) => shell.openExternal(url),
    bundleOpener:
      !stubOsShell && process.platform === "darwin"
        ? createMacLaunchServicesOpener()
        : undefined,
  });
  const desktopShell = shellForHost(localShell, () => hosts?.name());
  startupPhase = "load-window";
  const notifications = createNotificationController({
    adapter: scratch
      ? createScratchNotificationAdapter((event) =>
          observe("notification", event),
        )
      : createElectronNotificationAdapter(Notification),
    focusWindow() {
      if (window.isDestroyed()) return;
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    },
  });
  const copyText = scratch
    ? scratchClipboard.store
    : (value: string) => clipboard.writeText(value);
  const observePolicy = (
    decision: Parameters<Parameters<typeof installBridge>[0]["observe"]>[0],
  ) => {
    observe("browser-policy", decision);
    if (scratch && decision.kind === "blocked") setImmediate(() => app.exit(1));
  };
  const preloadPath = join(app.getAppPath(), "dist/desktop/preload.cjs");
  const diagnosticsWindow = createDiagnosticsWindowController({
    entry,
    preload: preloadPath,
    userData,
    scratch: Boolean(scratch),
    createWindow: createDesktopWindow,
    onWindowCreated(childWindow) {
      installBridge({
        contents: childWindow.webContents,
        credentials,
        policy,
        transport,
        hosts,
        managedServer,
        desktopShell,
        copyText,
        setCompact: () => {},
        diagnostics: diagnosticsWindow,
        native: nativeRuntime?.native,
        ownsTransport: false,
        observe: observePolicy,
      });
    },
    observe,
  });
  const installChildBridge = (childWindow: BrowserWindow) => {
    installBridge({
      contents: childWindow.webContents,
      credentials,
      policy,
      transport,
      hosts,
      managedServer,
      desktopShell,
      copyText,
      setCompact: () => {},
      notifications,
      diagnostics: diagnosticsWindow,
      native: nativeRuntime?.native,
      ownsTransport: false,
      observe: observePolicy,
    });
  };
  const runtimeClipboard = scratch
    ? {
        availableFormats: () => [],
        readBuffer: () => new Uint8Array(0),
      }
    : clipboard;
  const runtimeDialog = scratch
    ? {
        showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      }
    : dialog;
  nativeRuntime = createDesktopNativeRuntime({
    app,
    appName: app.name,
    clipboard: runtimeClipboard,
    dialog: runtimeDialog,
    menuApi: Menu,
    platform: process.platform,
    entry,
    preload: preloadPath,
    userData,
    scratch: Boolean(scratch),
    hostKey,
    writeText: copyText,
    mainWindow: window,
    setMainCompact: windowMode(window),
    createWindow: createDesktopWindow,
    createTray: () =>
      process.platform === "win32" && windowIcon
        ? new Tray(windowIcon)
        : new Tray(createTrayIconImage(nativeImage)),
    getWorkArea: () => screen.getPrimaryDisplay().workArea,
    onChildWindowCreated: installChildBridge,
    diagnosticsWindow,
    notifications,
    observe,
  });
  installBridge({
    contents: window.webContents,
    credentials,
    policy,
    transport,
    hosts,
    managedServer,
    desktopShell,
    copyText,
    setCompact: nativeRuntime.setCompact,
    notifications,
    diagnostics: diagnosticsWindow,
    native: nativeRuntime.native,
    observe: observePolicy,
  });
  window.webContents.on("did-start-loading", () =>
    observe("did-start-loading"),
  );
  window.webContents.on("dom-ready", () => observe("dom-ready"));
  window.webContents.on("did-finish-load", () => observe("did-finish-load"));
  window.webContents.on("did-stop-loading", () => observe("did-stop-loading"));
  if (scratch) {
    window.on("page-title-updated", (_event, title) =>
      observe("page-title", {
        sha256: createHash("sha256").update(title).digest("hex"),
      }),
    );
  }
  window.webContents.on(
    "did-fail-load",
    (_event, code, _description, _url, isMainFrame) =>
      observe("did-fail-load", { code, isMainFrame }),
  );
  window.webContents.on(
    "render-process-gone",
    (_event, { reason, exitCode }) => {
      observe("render-process-gone", { reason, exitCode });
      app.exit(1);
    },
  );

  app.on("window-all-closed", () => {});
  const closed = new Promise<void>((done) => window.once("closed", done));
  const input = scratch ? createInterface({ input: process.stdin }) : undefined;
  input?.on("line", (line) => {
    if (window.isDestroyed()) return;
    if (line === "close") window.close();
    if (line === "capture")
      void window.webContents.capturePage().then(
        (image) => {
          writeFileSync(
            join(app.getPath("home"), "capture.png"),
            image.toPNG(),
            { mode: 0o600 },
          );
          observe("capture", { ...image.getSize() });
        },
        () => observe("capture-failed"),
      );
  });
  try {
    const result = await loadDesktopWindow({
      load: () => window.loadFile(fileURLToPath(entry)),
      closed,
    });
    if (result === "loaded" && !window.isDestroyed()) {
      window.show();
      observe("renderer-loaded", {
        rendererPid: window.webContents.getOSProcessId(),
      });
      await closed;
    }
    observe("window-closed", { phase: result });
  } finally {
    input?.close();
    nativeRuntime?.dispose();
    hosts?.close();
    if (scratch) {
      credentials.clear();
      scratchClipboard.clear();
    }
  }
  app.quit();
}

if ("electron" in process.versions) {
  void main().catch((error: unknown) => {
    process.stderr.write("Todo Desktop failed to start or load its window.\n");
    if (scratchMode)
      scratchRecord("startup-failed", {
        phase: startupPhase,
        ...(error instanceof Error &&
          "code" in error &&
          typeof error.code === "string" && { code: error.code }),
      });
    app.exit(1);
  });
}
