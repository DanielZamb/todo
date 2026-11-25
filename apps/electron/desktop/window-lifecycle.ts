export interface LifecycleCloseEvent {
  preventDefault(): void;
}

export interface LifecycleMainWindow {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  hide(): void;
  focus(): void;
  close(): void;
  on(event: "close", listener: (event: LifecycleCloseEvent) => void): unknown;
  removeListener?(
    event: "close",
    listener: (event: LifecycleCloseEvent) => void,
  ): unknown;
}

export interface LifecycleApp {
  on(event: "before-quit", listener: () => void): unknown;
  on(event: "activate", listener: () => void): unknown;
  on(event: "window-all-closed", listener: () => void): unknown;
  removeListener?(event: "before-quit", listener: () => void): unknown;
  removeListener?(event: "activate", listener: () => void): unknown;
  removeListener?(event: "window-all-closed", listener: () => void): unknown;
  quit(): void;
}

export interface WindowLifecycleOptions<W extends LifecycleMainWindow> {
  readonly app: LifecycleApp;
  readonly scratch: boolean;
  readonly getMainWindow: () => W | undefined;
  readonly recreateMainWindow?: () => Promise<W | undefined> | W | undefined;
  readonly onBeforeQuit?: () => void;
  readonly observe?: (event: string, data?: Record<string, unknown>) => void;
}

export interface WindowLifecycleController<W extends LifecycleMainWindow> {
  attachMainWindow(window: W): () => void;
  showMainWindow(): Promise<W | undefined>;
  requestQuit(): void;
  isQuitting(): boolean;
  dispose(): void;
}

/**
 * Manages stock macOS window hiding on close, Dock `activate` reopen/focus,
 * `before-quit` stream cleanup, and direct close in `--scratch` mode.
 */
export function createWindowLifecycleController<W extends LifecycleMainWindow>({
  app,
  scratch,
  getMainWindow,
  recreateMainWindow,
  onBeforeQuit,
  observe,
}: WindowLifecycleOptions<W>): WindowLifecycleController<W> {
  let quitting = false;
  let cleanupRan = false;
  let disposed = false;
  let attachedWindow: W | undefined;
  let detachAttached: (() => void) | undefined;
  let recreating: Promise<W | undefined> | undefined;

  function focusWindow(window: W): void {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  function runBeforeQuit(): void {
    quitting = true;
    if (cleanupRan) return;
    cleanupRan = true;
    onBeforeQuit?.();
  }

  function attachMainWindow(window: W): () => void {
    if (disposed) return () => {};
    if (attachedWindow === window && detachAttached) {
      return detachAttached;
    }
    detachAttached?.();

    const handleClose = (event: LifecycleCloseEvent) => {
      if (scratch || quitting) return;
      event.preventDefault();
      if (!window.isDestroyed()) window.hide();
      observe?.("window-hidden");
    };

    window.on("close", handleClose);
    attachedWindow = window;
    const detach = () => {
      if (attachedWindow !== window) return;
      window.removeListener?.("close", handleClose);
      attachedWindow = undefined;
      detachAttached = undefined;
    };
    detachAttached = detach;
    return detach;
  }

  async function showMainWindow(): Promise<W | undefined> {
    if (disposed || quitting) return undefined;
    const existing = getMainWindow();
    if (existing && !existing.isDestroyed()) {
      attachMainWindow(existing);
      focusWindow(existing);
      observe?.("window-shown");
      return existing;
    }
    if (!recreateMainWindow) return undefined;

    if (!recreating) {
      recreating = Promise.resolve(recreateMainWindow()).finally(() => {
        recreating = undefined;
      });
    }
    const created = await recreating;
    if (disposed || quitting || !created || created.isDestroyed()) {
      return undefined;
    }
    attachMainWindow(created);
    focusWindow(created);
    observe?.("window-shown");
    return created;
  }

  const handleBeforeQuit = () => {
    runBeforeQuit();
  };
  const handleActivate = () => {
    void showMainWindow();
  };
  const handleWindowAllClosed = () => {};

  app.on("before-quit", handleBeforeQuit);
  app.on("activate", handleActivate);
  app.on("window-all-closed", handleWindowAllClosed);

  const initialWindow = getMainWindow();
  if (initialWindow && !initialWindow.isDestroyed()) {
    attachMainWindow(initialWindow);
  }

  return {
    attachMainWindow,
    showMainWindow,
    requestQuit() {
      if (disposed) return;
      runBeforeQuit();
      app.quit();
    },
    isQuitting: () => quitting,
    dispose() {
      if (disposed) return;
      disposed = true;
      detachAttached?.();
      app.removeListener?.("before-quit", handleBeforeQuit);
      app.removeListener?.("activate", handleActivate);
      app.removeListener?.("window-all-closed", handleWindowAllClosed);
    },
  };
}
