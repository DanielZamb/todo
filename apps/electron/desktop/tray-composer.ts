import { fileURLToPath } from "node:url";
import type { BrowserWindowConstructorOptions } from "electron";
import type { DesktopAppearance } from "./bridge.ts";
import { validateDesktopAppearance } from "./diagnostics-window.ts";
import { loadDesktopWindow } from "./window-load.ts";

export const TRAY_TITLE = "";
export const TRAY_TOOLTIP = "Todo — Quick Add";
export const TRAY_COMPOSER_HASH = "tray-quick-add";
export const TRAY_COMPOSER_TITLE = "Quick add — Todo";
export const TRAY_COMPOSER_WIDTH = 440;
export const TRAY_COMPOSER_HEIGHT = 272;
export const MIN_TRAY_COMPOSER_WIDTH = 360;
export const MIN_TRAY_COMPOSER_HEIGHT = 200;
export const TRAY_EDGE_GAP = 8;
export const MAX_TRAY_ID_UNITS = 128;

export const trayComposerChannels = {
  open: "todo:tray:open",
  close: "todo:tray:close",
  handoffToMain: "todo:tray:handoff-to-main",
  openMainForSignIn: "todo:tray:open-main-for-sign-in",
  mainSelectTask: "todo:tray:main-select-task",
  appearanceChanged: "todo:tray:appearance-changed",
  authCleared: "todo:tray:auth-cleared",
} as const;

export type TrayRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type TrayComposerBounds = {
  readonly width: number;
  readonly height: number;
  readonly x?: number;
  readonly y?: number;
};

export type TrayHandoffTarget = {
  readonly taskId: string;
  readonly profileId?: string;
};

export interface DesktopTrayLike {
  setTitle?(title: string): void;
  setToolTip(toolTip: string): void;
  getBounds?(): TrayRect;
  on(event: "click", listener: (...args: unknown[]) => void): unknown;
  isDestroyed?(): boolean;
  destroy(): void;
}

export interface TrayComposerWebContents {
  readonly id: number;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
  on(event: "did-finish-load", listener: () => void): unknown;
}

export interface TrayComposerBrowserWindow {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  isVisible?(): boolean;
  restore(): void;
  show(): void;
  hide?(): void;
  focus(): void;
  close(): void;
  setBounds?(bounds: Partial<TrayRect>): void;
  getBounds(): TrayRect;
  on(event: "blur" | "close", listener: () => void): unknown;
  once(event: "closed", listener: () => void): unknown;
  loadFile(filePath: string, options?: { hash?: string }): Promise<void>;
  readonly webContents: TrayComposerWebContents;
}

export interface TrayComposerBridge {
  closeWindow(): Promise<void>;
  handoffToMain(taskId: string, profileId?: string): Promise<void>;
  openMainForSignIn(): Promise<void>;
  onAppearanceChanged?(
    listener: (appearance: DesktopAppearance) => void,
  ): () => void;
  onAuthCleared?(listener: () => void): () => void;
}

export interface TrayComposerBridgeHost {
  open(anchorBounds?: TrayRect): Promise<void>;
  close(): void;
  handoffToMain(taskId: string, profileId?: string): Promise<void>;
  openMainForSignIn(): Promise<void>;
  getAppearance(): DesktopAppearance | undefined;
  setAppearance(appearance: DesktopAppearance, sourceId?: number): void;
  subscribeAppearance(
    listener: (appearance: DesktopAppearance, sourceId?: number) => void,
  ): () => void;
  notifyAuthCleared(sourceId?: number): void;
  subscribeAuthCleared(listener: (sourceId?: number) => void): () => void;
}

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function validateTrayIdentifier(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`Todo tray composer received an invalid ${label}.`);
  }
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    value.length > MAX_TRAY_ID_UNITS ||
    hasControlCharacter(value)
  ) {
    throw new Error(`Todo tray composer received an invalid ${label}.`);
  }
  return trimmed;
}

export function validateTrayHandoffInput(value: unknown): TrayHandoffTarget {
  if (typeof value === "string") {
    return { taskId: validateTrayIdentifier(value, "taskId") };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Todo tray composer received an invalid handoff request.");
  }
  const record = value as Record<string, unknown>;
  const taskId = validateTrayIdentifier(record.taskId, "taskId");
  if (record.profileId === undefined) {
    return { taskId };
  }
  const profileId = validateTrayIdentifier(record.profileId, "profileId");
  return { taskId, profileId };
}

export function isValidTrayRect(value: unknown): value is TrayRect {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const rect = value as Record<string, unknown>;
  return (
    typeof rect.x === "number" &&
    Number.isFinite(rect.x) &&
    typeof rect.y === "number" &&
    Number.isFinite(rect.y) &&
    typeof rect.width === "number" &&
    Number.isFinite(rect.width) &&
    rect.width >= 0 &&
    typeof rect.height === "number" &&
    Number.isFinite(rect.height) &&
    rect.height >= 0
  );
}

export function computeTrayComposerBounds(
  trayBounds?: TrayRect,
  workArea?: TrayRect,
  size: { readonly width: number; readonly height: number } = {
    width: TRAY_COMPOSER_WIDTH,
    height: TRAY_COMPOSER_HEIGHT,
  },
): TrayComposerBounds {
  if (
    !trayBounds ||
    !isValidTrayRect(trayBounds) ||
    (trayBounds.x === 0 &&
      trayBounds.y === 0 &&
      trayBounds.width === 0 &&
      trayBounds.height === 0)
  ) {
    return { width: size.width, height: size.height };
  }

  let x = Math.round(trayBounds.x + trayBounds.width / 2 - size.width / 2);
  let y = Math.round(trayBounds.y + trayBounds.height + TRAY_EDGE_GAP);

  if (workArea && isValidTrayRect(workArea)) {
    const minX = workArea.x + TRAY_EDGE_GAP;
    const maxX = Math.max(
      minX,
      workArea.x + workArea.width - size.width - TRAY_EDGE_GAP,
    );
    x = Math.min(maxX, Math.max(minX, x));

    const minY = workArea.y + TRAY_EDGE_GAP;
    const maxY = Math.max(
      minY,
      workArea.y + workArea.height - size.height - TRAY_EDGE_GAP,
    );
    if (y > maxY) {
      const above = Math.round(trayBounds.y - size.height - TRAY_EDGE_GAP);
      y = Math.min(maxY, Math.max(minY, above));
    } else {
      y = Math.max(minY, y);
    }
  }

  return { width: size.width, height: size.height, x, y };
}

export function trayComposerWebPreferences(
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

export function createTrayComposerController<
  W extends TrayComposerBrowserWindow = TrayComposerBrowserWindow,
  T extends DesktopTrayLike = DesktopTrayLike,
>({
  entry,
  preload,
  scratch,
  allowInScratch = false,
  createTray,
  createWindow,
  loadWindow,
  getWorkArea,
  onWindowCreated,
  onHandoffToMain,
  onOpenMainForSignIn,
  alwaysOnTop = true,
  closeOnBlur = true,
  appearanceChannel = trayComposerChannels.appearanceChanged,
  authClearedChannel = trayComposerChannels.authCleared,
  syncActiveWindow = true,
  observe,
}: {
  entry: string;
  preload: string;
  scratch: boolean;
  allowInScratch?: boolean;
  createTray?: () => T;
  createWindow(options: BrowserWindowConstructorOptions): W;
  loadWindow?: (window: W, filePath: string, hash: string) => Promise<void>;
  getWorkArea?: (anchor: TrayRect) => TrayRect | undefined;
  onWindowCreated(window: W): void;
  onHandoffToMain?: (target: TrayHandoffTarget) => Promise<void> | void;
  onOpenMainForSignIn?: () => Promise<void> | void;
  alwaysOnTop?: boolean;
  closeOnBlur?: boolean;
  appearanceChannel?: string;
  authClearedChannel?: string;
  syncActiveWindow?: boolean;
  observe?: (event: string, data?: Record<string, unknown>) => void;
}) {
  const enabled = !scratch || allowInScratch;
  let tray: T | undefined;
  let activeWindow: W | undefined;
  let opening: Promise<void> | undefined;
  let disposed = false;
  let appearance: DesktopAppearance | undefined;

  const appearanceListeners = new Set<
    (next: DesktopAppearance, sourceId?: number) => void
  >();
  const authClearedListeners = new Set<(sourceId?: number) => void>();
  const handoffListeners = new Set<(target: TrayHandoffTarget) => void>();

  function focusExisting(window: W) {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  function close() {
    if (activeWindow && !activeWindow.isDestroyed()) {
      activeWindow.close();
    }
  }

  async function open(anchorBounds?: TrayRect) {
    if (!enabled || disposed) return;
    const trayAnchor =
      anchorBounds ??
      (tray && !tray.isDestroyed?.() ? tray.getBounds?.() : undefined);
    const workArea =
      trayAnchor && isValidTrayRect(trayAnchor)
        ? getWorkArea?.(trayAnchor)
        : undefined;
    const bounds = computeTrayComposerBounds(trayAnchor, workArea);

    if (activeWindow && !activeWindow.isDestroyed()) {
      if (bounds.x !== undefined && bounds.y !== undefined) {
        activeWindow.setBounds?.({
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
        });
      }
      focusExisting(activeWindow);
      if (opening) await opening;
      return;
    }
    if (opening) {
      await opening;
      return;
    }

    const win = createWindow({
      width: bounds.width,
      height: bounds.height,
      ...(bounds.x !== undefined && bounds.y !== undefined
        ? { x: bounds.x, y: bounds.y }
        : {}),
      minWidth: MIN_TRAY_COMPOSER_WIDTH,
      minHeight: MIN_TRAY_COMPOSER_HEIGHT,
      title: TRAY_COMPOSER_TITLE,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop,
      show: false,
      webPreferences: trayComposerWebPreferences(preload, scratch),
    });
    activeWindow = win;
    let loaded = false;
    observe?.("tray-composer-created");

    const closed = new Promise<void>((done) =>
      win.once("closed", () => {
        if (activeWindow === win) activeWindow = undefined;
        done();
      }),
    );

    win.on("blur", () => {
      if (closeOnBlur && loaded && !win.isDestroyed()) {
        win.close();
      }
    });

    win.webContents.on("did-finish-load", () => {
      if (appearance && !win.webContents.isDestroyed()) {
        win.webContents.send(appearanceChannel, appearance);
      }
    });

    onWindowCreated(win);

    const filePath = fileURLToPath(entry);
    const load = () =>
      loadWindow
        ? loadWindow(win, filePath, TRAY_COMPOSER_HASH)
        : win.loadFile(filePath, { hash: TRAY_COMPOSER_HASH });

    let run!: Promise<void>;
    run = (async () => {
      try {
        const result = await loadDesktopWindow({ load, closed });
        if (result === "loaded" && !disposed && !win.isDestroyed()) {
          loaded = true;
          focusExisting(win);
          observe?.("tray-composer-loaded");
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

  async function toggle(anchorBounds?: TrayRect) {
    if (!enabled || disposed) return;
    if (activeWindow && !activeWindow.isDestroyed()) {
      close();
      return;
    }
    await open(anchorBounds);
  }

  if (enabled && createTray) {
    tray = createTray();
    tray.setTitle?.(TRAY_TITLE);
    tray.setToolTip(TRAY_TOOLTIP);
    tray.on("click", (_event, clickedBounds) => {
      const anchor = isValidTrayRect(clickedBounds)
        ? clickedBounds
        : tray?.getBounds?.();
      void open(anchor);
    });
    observe?.("tray-installed");
  }

  return {
    open,
    toggle,
    close,
    isEnabled: () => enabled,
    getTray: () => (tray && !tray.isDestroyed?.() ? tray : undefined),
    getWindow: () =>
      activeWindow && !activeWindow.isDestroyed() ? activeWindow : undefined,
    async handoffToMain(taskId: string, profileId?: string) {
      const validTaskId = validateTrayIdentifier(taskId, "taskId");
      const validProfileId =
        profileId === undefined
          ? undefined
          : validateTrayIdentifier(profileId, "profileId");
      if (!enabled || disposed) return;
      close();
      const target: TrayHandoffTarget = {
        taskId: validTaskId,
        ...(validProfileId !== undefined ? { profileId: validProfileId } : {}),
      };
      observe?.("tray-handoff-to-main", {
        hasProfile: validProfileId !== undefined,
      });
      await onHandoffToMain?.(target);
      for (const listener of handoffListeners) listener(target);
    },
    async openMainForSignIn() {
      if (!enabled || disposed) return;
      close();
      observe?.("tray-open-main-for-sign-in");
      await onOpenMainForSignIn?.();
    },
    subscribeHandoff(listener: (target: TrayHandoffTarget) => void) {
      handoffListeners.add(listener);
      return () => {
        handoffListeners.delete(listener);
      };
    },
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
      handoffListeners.clear();
      close();
      activeWindow = undefined;
      if (tray && !tray.isDestroyed?.()) {
        tray.destroy();
      }
      tray = undefined;
    },
  };
}
