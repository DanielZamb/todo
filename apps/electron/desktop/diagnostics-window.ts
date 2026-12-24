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
import { channels, type DesktopAppearance } from "./bridge.ts";
import { loadDesktopWindow } from "./window-load.ts";

export const DIAGNOSTICS_WINDOW_BOUNDS_FILE = "diagnostics-window-bounds.json";
export const MIN_DIAGNOSTICS_WIDTH = 520;
export const MIN_DIAGNOSTICS_HEIGHT = 420;
export const MAX_DIAGNOSTICS_DIM = 4096;

export type DiagnosticsWindowBounds = {
  readonly width: number;
  readonly height: number;
  readonly x?: number;
  readonly y?: number;
};

export const DEFAULT_DIAGNOSTICS_BOUNDS: DiagnosticsWindowBounds = {
  width: 960,
  height: 720,
};

export interface DiagnosticsWindowBridgeHost {
  open(): Promise<void>;
  getAppearance(): DesktopAppearance | undefined;
  setAppearance(appearance: DesktopAppearance, sourceId?: number): void;
  subscribeAppearance(
    listener: (appearance: DesktopAppearance, sourceId?: number) => void,
  ): () => void;
  notifyAuthCleared(sourceId?: number): void;
  subscribeAuthCleared(listener: (sourceId?: number) => void): () => void;
}

export interface DiagnosticsWindowWebContents {
  readonly id: number;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
  on(event: "did-finish-load", listener: () => void): unknown;
}

export interface DiagnosticsBrowserWindow {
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
  readonly webContents: DiagnosticsWindowWebContents;
}

export function validateDesktopAppearance(value: unknown): DesktopAppearance {
  if (value === "light" || value === "dark") return value;
  throw new Error("Todo bridge received an invalid appearance.");
}

export function parseDiagnosticsBounds(
  raw: unknown,
): DiagnosticsWindowBounds | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return undefined;
  const record = raw as Record<string, unknown>;
  const width = record.width;
  const height = record.height;
  if (
    typeof width !== "number" ||
    !Number.isInteger(width) ||
    width < MIN_DIAGNOSTICS_WIDTH ||
    width > MAX_DIAGNOSTICS_DIM ||
    typeof height !== "number" ||
    !Number.isInteger(height) ||
    height < MIN_DIAGNOSTICS_HEIGHT ||
    height > MAX_DIAGNOSTICS_DIM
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

function clampBoundsForSave(bounds: {
  x: number;
  y: number;
  width: number;
  height: number;
}): DiagnosticsWindowBounds {
  const clampDim = (value: number, min: number) =>
    Math.min(MAX_DIAGNOSTICS_DIM, Math.max(min, Math.round(value)));
  return {
    width: clampDim(bounds.width, MIN_DIAGNOSTICS_WIDTH),
    height: clampDim(bounds.height, MIN_DIAGNOSTICS_HEIGHT),
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
  };
}

export function loadDiagnosticsBounds(
  filePath: string,
): DiagnosticsWindowBounds {
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    return parseDiagnosticsBounds(parsed) ?? DEFAULT_DIAGNOSTICS_BOUNDS;
  } catch {
    return DEFAULT_DIAGNOSTICS_BOUNDS;
  }
}

export function saveDiagnosticsBounds(
  filePath: string,
  bounds: DiagnosticsWindowBounds,
): void {
  const valid = parseDiagnosticsBounds(bounds);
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

export function diagnosticsWindowWebPreferences(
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

export function createDiagnosticsWindowController<
  W extends DiagnosticsBrowserWindow = DiagnosticsBrowserWindow,
>({
  entry,
  preload,
  userData,
  scratch,
  createWindow,
  loadWindow,
  onWindowCreated,
  observe,
}: {
  entry: string;
  preload: string;
  userData: string;
  scratch: boolean;
  createWindow(options: BrowserWindowConstructorOptions): W;
  loadWindow?: (window: W, filePath: string, hash: string) => Promise<void>;
  onWindowCreated(window: W): void;
  observe?: (event: string, data?: Record<string, unknown>) => void;
}) {
  const boundsFile = join(userData, DIAGNOSTICS_WINDOW_BOUNDS_FILE);
  let activeWindow: W | undefined;
  let opening: Promise<void> | undefined;
  let disposed = false;
  let appearance: DesktopAppearance | undefined;
  let memoryBounds: DiagnosticsWindowBounds = scratch
    ? DEFAULT_DIAGNOSTICS_BOUNDS
    : loadDiagnosticsBounds(boundsFile);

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
    const next = clampBoundsForSave(window.getBounds());
    memoryBounds = next;
    if (!scratch) saveDiagnosticsBounds(boundsFile, next);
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
      : loadDiagnosticsBounds(boundsFile);
    memoryBounds = currentBounds;

    const win = createWindow({
      width: currentBounds.width,
      height: currentBounds.height,
      ...(currentBounds.x !== undefined && currentBounds.y !== undefined
        ? { x: currentBounds.x, y: currentBounds.y }
        : {}),
      minWidth: MIN_DIAGNOSTICS_WIDTH,
      minHeight: MIN_DIAGNOSTICS_HEIGHT,
      title: "Diagnostics & Profiler — Todo",
      show: false,
      webPreferences: diagnosticsWindowWebPreferences(preload, scratch),
    });
    activeWindow = win;
    observe?.("diagnostics-window-created");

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
        win.webContents.send(channels.diagnosticsAppearanceChanged, appearance);
      }
    });

    onWindowCreated(win);

    const filePath = fileURLToPath(entry);
    const load = () =>
      loadWindow
        ? loadWindow(win, filePath, "diagnostics")
        : win.loadFile(filePath, { hash: "diagnostics" });

    let run!: Promise<void>;
    run = (async () => {
      try {
        const result = await loadDesktopWindow({ load, closed });
        if (result === "loaded" && !disposed && !win.isDestroyed()) {
          focusExisting(win);
          observe?.("diagnostics-window-loaded");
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

  return {
    open,
    getWindow: () =>
      activeWindow && !activeWindow.isDestroyed() ? activeWindow : undefined,
    getBoundsSnapshot: () => memoryBounds,
    getAppearance: () => appearance,
    setAppearance(next: DesktopAppearance, sourceId?: number) {
      appearance = next;
      for (const listener of appearanceListeners) listener(next, sourceId);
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
      if (activeWindow && !activeWindow.isDestroyed()) activeWindow.close();
      activeWindow = undefined;
    },
  };
}
