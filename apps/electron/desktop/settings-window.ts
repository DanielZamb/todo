import { randomUUID } from "node:crypto";
import {
  closeSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { replaceFile } from "@todo/private-files/replace";
import type { BrowserWindowConstructorOptions } from "electron";
import type { DesktopAppearance } from "./bridge.ts";
import { validateDesktopAppearance } from "./diagnostics-window.ts";
import { loadDesktopWindow } from "./window-load.ts";

export { validateDesktopAppearance };

export const SETTINGS_WINDOW_BOUNDS_FILE = "settings-window-bounds.json";
export const SETTINGS_WINDOW_HASH = "settings";
export const SETTINGS_WINDOW_TITLE = "Settings — Todo";
export const MIN_SETTINGS_WIDTH = 560;
export const MIN_SETTINGS_HEIGHT = 460;
export const MAX_SETTINGS_DIM = 4096;

export const settingsWindowChannels = {
  open: "todo:settings:open",
  close: "todo:settings:close",
  appearanceSet: "todo:settings:appearance-set",
  appearanceChanged: "todo:settings:appearance-changed",
  authCleared: "todo:settings:auth-cleared",
} as const;

export type SettingsWindowBounds = {
  readonly width: number;
  readonly height: number;
  readonly x?: number;
  readonly y?: number;
};

export const DEFAULT_SETTINGS_BOUNDS: SettingsWindowBounds = {
  width: 880,
  height: 680,
};

export interface SettingsWindowBridge {
  openWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  setAppearance(appearance: DesktopAppearance): Promise<void>;
  onAppearanceChanged(
    listener: (appearance: DesktopAppearance) => void,
  ): () => void;
  notifyAuthCleared(): Promise<void>;
  onAuthCleared(listener: () => void): () => void;
}

export interface SettingsWindowBridgeHost {
  open(): Promise<void>;
  close(): void;
  getAppearance(): DesktopAppearance | undefined;
  setAppearance(appearance: DesktopAppearance, sourceId?: number): void;
  subscribeAppearance(
    listener: (appearance: DesktopAppearance, sourceId?: number) => void,
  ): () => void;
  notifyAuthCleared(sourceId?: number): void;
  subscribeAuthCleared(listener: (sourceId?: number) => void): () => void;
}

export interface SettingsWindowWebContents {
  readonly id: number;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
  on(event: "did-finish-load", listener: () => void): unknown;
}

export interface SettingsBrowserWindow {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  close(): void;
  getBounds(): { x: number; y: number; width: number; height: number };
  on(event: "resized" | "moved" | "close", listener: () => void): unknown;
  once(event: "closed", listener: () => void): unknown;
  loadFile(filePath: string, options?: { hash?: string }): Promise<void>;
  readonly webContents: SettingsWindowWebContents;
}

export function parseSettingsBounds(
  raw: unknown,
): SettingsWindowBounds | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const record = raw as Record<string, unknown>;
  const width = record.width;
  const height = record.height;
  if (
    typeof width !== "number" ||
    !Number.isInteger(width) ||
    width < MIN_SETTINGS_WIDTH ||
    width > MAX_SETTINGS_DIM ||
    typeof height !== "number" ||
    !Number.isInteger(height) ||
    height < MIN_SETTINGS_HEIGHT ||
    height > MAX_SETTINGS_DIM
  ) {
    return undefined;
  }
  const x = record.x;
  const y = record.y;
  const hasPosition =
    typeof x === "number" &&
    Number.isInteger(x) &&
    Math.abs(x) <= 16_384 &&
    typeof y === "number" &&
    Number.isInteger(y) &&
    Math.abs(y) <= 16_384;
  return hasPosition ? { width, height, x, y } : { width, height };
}

export function clampSettingsBounds(bounds: {
  x: number;
  y: number;
  width: number;
  height: number;
}): SettingsWindowBounds {
  const clampDim = (value: number, min: number) =>
    Number.isFinite(value)
      ? Math.min(MAX_SETTINGS_DIM, Math.max(min, Math.round(value)))
      : min;
  const width = clampDim(bounds.width, MIN_SETTINGS_WIDTH);
  const height = clampDim(bounds.height, MIN_SETTINGS_HEIGHT);
  const rx = Math.round(bounds.x);
  const ry = Math.round(bounds.y);
  const hasPosition =
    Number.isFinite(bounds.x) &&
    Number.isFinite(bounds.y) &&
    Math.abs(rx) <= 16_384 &&
    Math.abs(ry) <= 16_384;
  return hasPosition ? { width, height, x: rx, y: ry } : { width, height };
}

export function loadSettingsBounds(filePath: string): SettingsWindowBounds {
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    return parseSettingsBounds(parsed) ?? DEFAULT_SETTINGS_BOUNDS;
  } catch {
    return DEFAULT_SETTINGS_BOUNDS;
  }
}

export function saveSettingsBounds(
  filePath: string,
  bounds: SettingsWindowBounds,
): void {
  const valid = parseSettingsBounds(bounds);
  if (!valid) return;
  const temporary = `${filePath}.${randomUUID()}`;
  try {
    const fd = openSync(temporary, "wx", 0o600);
    try {
      writeFileSync(fd, `${JSON.stringify(valid)}\n`, "utf8");
    } finally {
      closeSync(fd);
    }
    replaceFile(temporary, filePath);
  } catch {
    rmSync(temporary, { force: true });
  }
}

export function settingsWindowWebPreferences(
  preload: string,
  scratch: boolean,
): NonNullable<BrowserWindowConstructorOptions["webPreferences"]> {
  return {
    partition: "todo-window",
    preload,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true,
    webviewTag: false,
    allowRunningInsecureContent: false,
    devTools: !scratch,
    spellcheck: !scratch,
    navigateOnDragDrop: false,
  };
}

export function createSettingsWindowController<
  W extends SettingsBrowserWindow = SettingsBrowserWindow,
>({
  entry,
  preload,
  userData,
  scratch,
  createWindow,
  loadWindow,
  onWindowCreated,
  observe,
  appearanceChannel = settingsWindowChannels.appearanceChanged,
  authClearedChannel = settingsWindowChannels.authCleared,
  syncActiveWindow = true,
}: {
  entry: string;
  preload: string;
  userData: string;
  scratch: boolean;
  createWindow(options: BrowserWindowConstructorOptions): W;
  loadWindow?: (window: W, filePath: string, hash: string) => Promise<void>;
  onWindowCreated(window: W): void;
  observe?: (event: string, data?: Record<string, unknown>) => void;
  appearanceChannel?: string;
  authClearedChannel?: string;
  syncActiveWindow?: boolean;
}) {
  const boundsFile = join(userData, SETTINGS_WINDOW_BOUNDS_FILE);
  let activeWindow: W | undefined;
  let opening: Promise<void> | undefined;
  let disposed = false;
  let appearance: DesktopAppearance | undefined;
  let memoryBounds: SettingsWindowBounds = scratch
    ? DEFAULT_SETTINGS_BOUNDS
    : loadSettingsBounds(boundsFile);

  const appearanceListeners = new Set<
    (next: DesktopAppearance, sourceId?: number) => void
  >();
  const authClearedListeners = new Set<(sourceId?: number) => void>();

  function focusExisting(window: W) {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  function persistWindowBounds(window: W) {
    if (window.isDestroyed() || window.isMinimized()) return;
    const next = clampSettingsBounds(window.getBounds());
    memoryBounds = next;
    if (!scratch) saveSettingsBounds(boundsFile, next);
  }

  async function open() {
    if (disposed) return;
    if (activeWindow && !activeWindow.isDestroyed()) {
      focusExisting(activeWindow);
      if (opening) await opening;
      return;
    }
    if (opening) {
      await opening;
      return;
    }

    const currentBounds = scratch
      ? memoryBounds
      : loadSettingsBounds(boundsFile);
    memoryBounds = currentBounds;

    const win = createWindow({
      width: currentBounds.width,
      height: currentBounds.height,
      ...(currentBounds.x !== undefined && currentBounds.y !== undefined
        ? { x: currentBounds.x, y: currentBounds.y }
        : {}),
      minWidth: MIN_SETTINGS_WIDTH,
      minHeight: MIN_SETTINGS_HEIGHT,
      title: SETTINGS_WINDOW_TITLE,
      show: false,
      webPreferences: settingsWindowWebPreferences(preload, scratch),
    });
    activeWindow = win;
    observe?.("settings-window-created");

    const closed = new Promise<void>((done) =>
      win.once("closed", () => {
        if (activeWindow === win) activeWindow = undefined;
        done();
      }),
    );

    win.on("resized", () => persistWindowBounds(win));
    win.on("moved", () => persistWindowBounds(win));
    win.on("close", () => persistWindowBounds(win));

    win.webContents.on("did-finish-load", () => {
      if (appearance && !win.webContents.isDestroyed()) {
        win.webContents.send(appearanceChannel, appearance);
      }
    });

    onWindowCreated(win);

    const filePath = fileURLToPath(entry);
    const load = () =>
      loadWindow
        ? loadWindow(win, filePath, SETTINGS_WINDOW_HASH)
        : win.loadFile(filePath, { hash: SETTINGS_WINDOW_HASH });

    let run!: Promise<void>;
    run = (async () => {
      try {
        const result = await loadDesktopWindow({ load, closed });
        if (result === "loaded" && !disposed && !win.isDestroyed()) {
          focusExisting(win);
          observe?.("settings-window-loaded");
        }
      } catch (error) {
        if (!win.isDestroyed()) win.close();
        throw error;
      } finally {
        if (opening === run) opening = undefined;
      }
    })();

    opening = run;
    await run;
  }

  function close() {
    if (activeWindow && !activeWindow.isDestroyed()) {
      activeWindow.close();
    }
  }

  return {
    open,
    close,
    getWindow: () =>
      activeWindow && !activeWindow.isDestroyed() ? activeWindow : undefined,
    getBoundsSnapshot: () => memoryBounds,
    getAppearance: () => appearance,
    setAppearance(next: DesktopAppearance, sourceId?: number) {
      const valid = validateDesktopAppearance(next);
      appearance = valid;
      for (const listener of appearanceListeners) listener(valid, sourceId);
      if (
        syncActiveWindow &&
        activeWindow &&
        !activeWindow.isDestroyed() &&
        !activeWindow.webContents.isDestroyed() &&
        sourceId !== activeWindow.webContents.id
      ) {
        activeWindow.webContents.send(appearanceChannel, valid);
      }
    },
    subscribeAppearance(
      listener: (next: DesktopAppearance, sourceId?: number) => void,
    ) {
      appearanceListeners.add(listener);
      return () => {
        appearanceListeners.delete(listener);
      };
    },
    notifyAuthCleared(sourceId?: number) {
      for (const listener of authClearedListeners) listener(sourceId);
      if (
        syncActiveWindow &&
        activeWindow &&
        !activeWindow.isDestroyed() &&
        !activeWindow.webContents.isDestroyed() &&
        sourceId !== activeWindow.webContents.id
      ) {
        activeWindow.webContents.send(authClearedChannel);
      }
    },
    subscribeAuthCleared(listener: (sourceId?: number) => void) {
      authClearedListeners.add(listener);
      return () => {
        authClearedListeners.delete(listener);
      };
    },
    dispose() {
      disposed = true;
      appearanceListeners.clear();
      authClearedListeners.clear();
      close();
      activeWindow = undefined;
    },
  };
}
