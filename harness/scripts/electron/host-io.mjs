import { execFileSync } from "node:child_process";
import { readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, session } from "electron";
import { withCleanup } from "../../src/cleanup-error.mjs";

const boundary =
  "candidate 15 verification host: in-memory credential, host main";

function receipt(fields) {
  process.stdout.write(`${JSON.stringify({ boundary, ...fields })}\n`);
}

export function observeProcessExits() {
  app.on("render-process-gone", (_event, contents, { reason, exitCode }) => {
    receipt({
      kind: "process-gone",
      type: "renderer",
      webContentsId: contents.id,
      reason,
      exitCode,
    });
  });
  app.on("child-process-gone", (_event, { type, reason, exitCode }) => {
    receipt({ kind: "process-gone", type, reason, exitCode });
  });
  app.on("web-contents-created", (_event, contents) => {
    const progress = (event, extra = {}) =>
      receipt({
        kind: "loading",
        event,
        time: execFileSync("/bin/date", ["-Iseconds"], {
          encoding: "utf8",
          timeout: 1000,
        }).trim(),
        webContentsId: contents.id,
        ...extra,
      });
    for (const event of ["did-start-loading", "dom-ready", "did-finish-load"]) {
      contents.once(event, () => progress(event));
    }
    contents.once(
      "did-fail-load",
      (_event, code, _description, _url, mainFrame) =>
        progress("did-fail-load", { code, mainFrame }),
    );
  });
}

export function checkElectronIsolation() {
  const { command, args } = JSON.parse(
    process.env.TODO_ELECTRON_CONTROLS ?? "",
  );
  const flags = [
    "no-sandbox",
    "disable-gpu",
    "remote-debugging-pipe",
    "use-mock-keychain",
  ];
  if (!flags.every((flag) => app.commandLine.hasSwitch(flag)))
    throw new Error("Required verification host flags missing");
  const controls = execFileSync(command, args, {
    encoding: "utf8",
    timeout: 15000,
  });
  receipt({
    kind: "electron-main-controls",
    pid: process.pid,
    flags,
    controls: controls.trim(),
  });
}

function appFiles(root) {
  const files = new Set();
  for (const entry of readdirSync(root, {
    withFileTypes: true,
    recursive: true,
  })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    if (realpathSync(path) === path) files.add(path);
  }
  return files;
}

export function protectApp(origin, page, graph) {
  const server = new URL(origin);
  if (
    server.protocol !== "http:" ||
    server.hostname !== "127.0.0.1" ||
    !server.port ||
    ["4310", "14310"].includes(server.port)
  ) {
    throw new Error("Expected an owned ephemeral Todo server origin");
  }
  const files = new Set([...appFiles(page), ...appFiles(graph)]);
  function allowed(raw, local = true) {
    try {
      const url = new URL(raw);
      if (url.username || url.password) return false;
      if (url.origin === origin) return true;
      return local && url.protocol === "file:" && files.has(fileURLToPath(url));
    } catch {
      return false;
    }
  }
  function deny(source, raw) {
    // Never write URL credentials or parameters to evidence.
    let destination = "malformed URL";
    try {
      const url = new URL(raw);
      destination =
        url.protocol === "file:"
          ? "unapproved file"
          : `${url.protocol}//${url.host}`;
    } catch {}
    receipt({ kind: "blocked-destination", source, destination });
    app.exit(78);
  }
  const ses = session.defaultSession;
  ses.webRequest.onBeforeRequest(({ url }, reply) => {
    const cancel = !allowed(url);
    reply({ cancel });
    if (cancel) deny("request", url);
  });
  function redirect(raw, from) {
    try {
      return new URL(raw, from).href;
    } catch {
      return "";
    }
  }
  ses.webRequest.onHeadersReceived(
    ({ url, statusCode, responseHeaders }, reply) => {
      if (statusCode < 300 || statusCode >= 400) return reply({});
      const location = Object.entries(responseHeaders ?? {}).find(
        ([name]) => name.toLowerCase() === "location",
      )?.[1];
      const blocked = location
        ?.map((target) => redirect(target, url))
        .find((target) => !allowed(target));
      reply({ cancel: blocked !== undefined });
      if (blocked !== undefined) deny("redirect", blocked);
    },
  );
  ses.on("will-download", (event, item) => {
    event.preventDefault();
    deny("download", item.getURL());
  });
  return {
    fetch: async (url, options) => {
      const address = url instanceof Request ? url.url : String(url);
      if (!allowed(address, false)) {
        deny("host request", address);
        throw new Error("Refused host request");
      }
      const response = await fetch(url, { ...options, redirect: "manual" });
      if (response.status >= 300 && response.status < 400) {
        const target = response.headers.get("location");
        if (target !== null && !allowed(redirect(target, address), false))
          deny("host redirect", redirect(target, address));
      }
      return response;
    },
    navigation(contents) {
      const check = (event) => {
        if (allowed(event.url)) return;
        event.preventDefault();
        deny("navigation", event.url);
      };
      contents.on("will-frame-navigate", check);
      contents.on("will-redirect", check);
      contents.on("will-attach-webview", (event) => {
        event.preventDefault();
        deny("webview", "");
      });
      contents.setWindowOpenHandler(({ url }) => {
        setImmediate(() => deny("window", url));
        return { action: "deny" };
      });
    },
  };
}

let text = "";
export const clipboard = {
  async writeText(value) {
    text = value;
  },
  async read() {
    return text ? [{ types: ["text/plain"] }] : [];
  },
};

export async function loadProtectedWindow(window, page, policy) {
  const contents = window.webContents;
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.setPermissionRequestHandler(
    (_contents, _permission, answer) => answer(false),
  );
  policy.navigation(contents);
  contents.on("before-input-event", (event, input) => {
    if (
      ((input.meta || input.control) && /^[cvx]$/i.test(input.key)) ||
      (input.shift && /^(Insert|Delete)$/.test(input.key))
    ) {
      event.preventDefault();
    }
  });
  // A trusted click can enable legacy execCommand("copy") despite a denied permission.
  contents.debugger.attach();
  await withCleanup(
    async () => {
      await contents.debugger.sendCommand(
        "Page.addScriptToEvaluateOnNewDocument",
        {
          source: `(() => {
        Object.defineProperty(Navigator.prototype, "clipboard", {
          value: undefined, writable: false, configurable: false
        });
        const execCommand = Document.prototype.execCommand;
        Object.defineProperty(Document.prototype, "execCommand", {
          value(command, ...args) {
            if (/^(copy|cut|paste)$/i.test(String(command))) return false;
            return execCommand.call(this, command, ...args);
          },
          writable: false, configurable: false
        });
      })()`,
        },
      );
      await window.loadFile(page);
      receipt({ kind: "renderer-loaded", pid: contents.getOSProcessId() });
    },
    () => contents.debugger.detach(),
  );
}
