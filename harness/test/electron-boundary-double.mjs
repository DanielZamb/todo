import { EventEmitter } from "node:events";

export const exits = [];
export const app = { exit: (code) => exits.push(code) };
export const session = {
  defaultSession: Object.assign(new EventEmitter(), {
    webRequest: {
      onBeforeRequest(callback) {
        this.request = callback;
      },
      onHeadersReceived(callback) {
        this.headers = callback;
      },
    },
    setPermissionCheckHandler(callback) {
      this.checkPermission = callback;
    },
    setPermissionRequestHandler(callback) {
      this.requestPermission = callback;
    },
  }),
};
