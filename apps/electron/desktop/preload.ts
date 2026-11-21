import { contextBridge, ipcRenderer } from "electron";
import { channels, type DesktopBridge } from "./bridge.ts";

const bridge: DesktopBridge = {
  endpoint: () => ipcRenderer.invoke(channels.endpoint),
  credential: {
    read: () => ipcRenderer.invoke(channels.readCredential),
    store: (value) => ipcRenderer.invoke(channels.storeCredential, value),
    clear: () => ipcRenderer.invoke(channels.clearCredential),
  },
  copyText: (value) => ipcRenderer.invoke(channels.copyText, value),
  http: {
    open: (request) => ipcRenderer.invoke(channels.httpOpen, request),
    read: (id) => ipcRenderer.invoke(channels.httpRead, id),
    cancel: (id) => ipcRenderer.invoke(channels.httpCancel, id),
  },
};

contextBridge.exposeInMainWorld("todo", bridge);
