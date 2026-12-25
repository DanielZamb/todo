import { contextBridge, ipcRenderer } from "electron";
import {
  channels,
  type DesktopAppearance,
  type DesktopBridge,
  type DesktopTrayHandoffTarget,
  type NotificationOpenEvent,
  type NotificationStatus,
  type RemoteHostsStatus,
} from "./bridge.ts";

function subscribeValue<T>(channel: string, listener: (value: T) => void) {
  const wrapped = (_event: unknown, value: T) => listener(value);
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

function subscribeEmpty(channel: string, listener: () => void) {
  const wrapped = () => listener();
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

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
    reject: () => ipcRenderer.invoke(channels.rejectCredential),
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
  state: {
    getInitialSnapshot: (profileId) =>
      ipcRenderer.invoke(channels.stateGetInitialSnapshot, profileId),
    saveSnapshot: (profileId, cursorState) =>
      ipcRenderer.invoke(channels.stateSaveSnapshot, {
        profileId,
        cursorState,
      }),
    getQuickAddDraft: (profileId) =>
      ipcRenderer.invoke(channels.stateGetQuickAddDraft, profileId),
    setQuickAddDraft: (profileId, draft) =>
      ipcRenderer.invoke(channels.stateSetQuickAddDraft, { profileId, draft }),
    clearProfile: (profileId) =>
      ipcRenderer.invoke(channels.stateClearProfile, profileId),
    getLastProfileId: () => ipcRenderer.invoke(channels.stateGetLastProfileId),
    setLastProfileId: (profileId) =>
      ipcRenderer.invoke(channels.stateSetLastProfileId, profileId),
    setEditorDraft: (profileId, draft) =>
      ipcRenderer.invoke(channels.stateSetEditorDraft, { profileId, draft }),
    clearEditorDraft: (profileId, taskId) =>
      ipcRenderer.invoke(channels.stateClearEditorDraft, { profileId, taskId }),
    getDraftSummaries: () =>
      ipcRenderer.invoke(channels.stateGetDraftSummaries),
  },
  clipboard: {
    copyTaskId: (taskId) =>
      ipcRenderer.invoke(channels.clipboardCopyTaskId, taskId),
    copyMermaid: (mermaid) =>
      ipcRenderer.invoke(channels.clipboardCopyMermaid, mermaid),
    readImage: () => ipcRenderer.invoke(channels.clipboardReadImage),
  },
  fileChooser: {
    chooseFiles: (options) =>
      ipcRenderer.invoke(channels.fileChooserChooseFiles, options),
  },
  menu: {
    onQuickAdd: (listener) => subscribeEmpty(channels.menuQuickAdd, listener),
    onToggleCompact: (listener) =>
      subscribeEmpty(channels.menuToggleCompact, listener),
    onToggleAppearance: (listener) =>
      subscribeEmpty(channels.menuToggleAppearance, listener),
  },
  settings: {
    openWindow: () => ipcRenderer.invoke(channels.settingsOpen),
    closeWindow: () => ipcRenderer.invoke(channels.settingsClose),
    setAppearance: (appearance) =>
      ipcRenderer.invoke(channels.settingsAppearanceSet, appearance),
    onAppearanceChanged: (listener) =>
      subscribeValue<DesktopAppearance>(
        channels.settingsAppearanceChanged,
        listener,
      ),
    notifyAuthCleared: () => ipcRenderer.invoke(channels.settingsAuthCleared),
    onAuthCleared: (listener) =>
      subscribeEmpty(channels.settingsAuthCleared, listener),
  },
  tray: {
    openWindow: () => ipcRenderer.invoke(channels.trayOpen),
    closeWindow: () => ipcRenderer.invoke(channels.trayClose),
    toggleWindow: () => ipcRenderer.invoke(channels.trayToggle),
    handoffToMain: (taskId, profileId) =>
      ipcRenderer.invoke(channels.trayHandoffToMain, {
        taskId,
        ...(profileId === undefined ? {} : { profileId }),
      }),
    openMainForSignIn: () => ipcRenderer.invoke(channels.trayOpenMainForSignIn),
    setAppearance: (appearance) =>
      ipcRenderer.invoke(channels.trayAppearanceSet, appearance),
    onAppearanceChanged: (listener) =>
      subscribeValue<DesktopAppearance>(
        channels.trayAppearanceChanged,
        listener,
      ),
    notifyAuthCleared: () => ipcRenderer.invoke(channels.trayAuthCleared),
    onAuthCleared: (listener) =>
      subscribeEmpty(channels.trayAuthCleared, listener),
    onMainSelectTask: (listener) =>
      subscribeValue<DesktopTrayHandoffTarget>(
        channels.trayMainSelectTask,
        listener,
      ),
  },
  remote: {
    status: () => ipcRenderer.invoke(channels.remoteStatus),
    change: (change) => ipcRenderer.invoke(channels.remoteChange, change),
    check: () => ipcRenderer.invoke(channels.remoteCheck),
    onStatusChanged: (listener) =>
      subscribeValue<RemoteHostsStatus>(channels.remoteStatusChanged, listener),
    onSelectionChanged: (listener) =>
      subscribeEmpty(channels.remoteSelectionChanged, listener),
  },
};

contextBridge.exposeInMainWorld("todo", bridge);
