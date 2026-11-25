import { contextBridge, ipcRenderer } from "electron";
import {
  channels,
  type DesktopAppearance,
  type DesktopBridge,
  type NotificationOpenEvent,
  type NotificationStatus,
} from "./bridge.ts";

const bridge: DesktopBridge = {
  endpoint: () => ipcRenderer.invoke(channels.endpoint),
  provisioning: {
    initialize: (input) => ipcRenderer.invoke(channels.initialize, input),
    resetPassphrase: (input) =>
      ipcRenderer.invoke(channels.resetPassphrase, input),
  },
  managedServer: {
    status: () => ipcRenderer.invoke(channels.serverStatus),
    install: (input) => ipcRenderer.invoke(channels.serverInstall, input),
    update: () => ipcRenderer.invoke(channels.serverUpdate),
    repair: () => ipcRenderer.invoke(channels.serverRepair),
    restart: () => ipcRenderer.invoke(channels.serverRestart),
    uninstall: () => ipcRenderer.invoke(channels.serverUninstall),
  },
  desktop: {
    openAttachment: (input) =>
      ipcRenderer.invoke(channels.openAttachment, input),
    revealAttachment: (input) =>
      ipcRenderer.invoke(channels.revealAttachment, input),
    revealSnapshot: (input) =>
      ipcRenderer.invoke(channels.revealSnapshot, input),
  },
  diagnostics: {
    openWindow: () => ipcRenderer.invoke(channels.diagnosticsOpen),
    setAppearance: (appearance) =>
      ipcRenderer.invoke(channels.diagnosticsAppearanceSet, appearance),
    onAppearanceChanged(listener) {
      const wrapped = (_event: unknown, appearance: DesktopAppearance) => {
        listener(appearance);
      };
      ipcRenderer.on(channels.diagnosticsAppearanceChanged, wrapped);
      return () => {
        ipcRenderer.removeListener(
          channels.diagnosticsAppearanceChanged,
          wrapped,
        );
      };
    },
    notifyAuthCleared: () =>
      ipcRenderer.invoke(channels.diagnosticsAuthCleared),
    onAuthCleared(listener) {
      const wrapped = () => {
        listener();
      };
      ipcRenderer.on(channels.diagnosticsAuthCleared, wrapped);
      return () => {
        ipcRenderer.removeListener(channels.diagnosticsAuthCleared, wrapped);
      };
    },
  },
  credential: {
    read: () => ipcRenderer.invoke(channels.readCredential),
    store: (value) => ipcRenderer.invoke(channels.storeCredential, value),
    clear: () => ipcRenderer.invoke(channels.clearCredential),
  },
  copyText: (value) => ipcRenderer.invoke(channels.copyText, value),
  setCompact: (compact) => ipcRenderer.invoke(channels.setCompact, compact),
  http: {
    open: (request) => ipcRenderer.invoke(channels.httpOpen, request),
    read: (exchange) => ipcRenderer.invoke(channels.httpRead, exchange),
    cancel: (exchange) => ipcRenderer.invoke(channels.httpCancel, exchange),
  },
  notifications: {
    status: () => ipcRenderer.invoke(channels.notificationStatus),
    setEnabled: (enabled) =>
      ipcRenderer.invoke(channels.notificationSetEnabled, enabled),
    showReminder: (input) =>
      ipcRenderer.invoke(channels.notificationShowReminder, input),
    showTest: (input) =>
      ipcRenderer.invoke(channels.notificationShowTest, input),
    clear: (generation) =>
      ipcRenderer.invoke(channels.notificationClear, generation),
    focus: () => ipcRenderer.invoke(channels.notificationFocus),
    onOpened(listener) {
      const wrapped = (_event: unknown, event: NotificationOpenEvent) => {
        listener(event);
      };
      ipcRenderer.on(channels.notificationOpened, wrapped);
      return () => {
        ipcRenderer.removeListener(channels.notificationOpened, wrapped);
      };
    },
    onStatusChanged(listener) {
      const wrapped = (_event: unknown, status: NotificationStatus) => {
        listener(status);
      };
      ipcRenderer.on(channels.notificationStatusChanged, wrapped);
      return () => {
        ipcRenderer.removeListener(channels.notificationStatusChanged, wrapped);
      };
    },
  },
};

contextBridge.exposeInMainWorld("todo", bridge);
