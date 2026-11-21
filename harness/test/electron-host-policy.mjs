import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import {
  clipboard,
  loadProtectedWindow,
  protectApp,
} from "../scripts/electron/host-io.mjs";
import { exits, session } from "./electron-boundary-double.mjs";

export async function exerciseHostPolicy(root) {
  const renderer = join(root, "renderer");
  const graph = join(root, "graph");
  const page = join(renderer, "index.html");
  mkdirSync(renderer);
  mkdirSync(graph);
  writeFileSync(page, "<main>Controlled fixture</main>");
  const origin = "http://127.0.0.1:54221";
  const external = "https://example.invalid/ignored";
  const wrongLoopback = "http://127.0.0.1:54222";
  const wrongFile = pathToFileURL(join(root, "unapproved.html")).href;
  const policy = protectApp(origin, renderer, graph);
  const { webRequest } = session.defaultSession;
  const request = (url, details = {}) => {
    let actual;
    webRequest.request({ url, ...details }, (result) => {
      actual = result;
    });
    return actual;
  };
  assert.deepEqual(request(pathToFileURL(page).href), { cancel: true });
  assert.deepEqual(request(`${origin}/health`), { cancel: true });
  assert.deepEqual(request("about:blank"), { cancel: true });
  for (const url of [external, wrongLoopback, wrongFile]) {
    assert.deepEqual(request(url), { cancel: true });
  }
  function redirect(location) {
    let actual;
    webRequest.headers(
      {
        url: `${origin}/health`,
        statusCode: 302,
        responseHeaders: { location: [location] },
      },
      (result) => {
        actual = result;
      },
    );
    return actual;
  }
  assert.deepEqual(redirect("/health"), { cancel: true });
  assert.deepEqual(redirect(external), { cancel: true });

  const forwarded = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    forwarded.push([String(url), options.redirect]);
    return new Response(null, { status: 302, headers: { location: external } });
  };
  try {
    await assert.rejects(policy.fetch(wrongLoopback), {
      message: "Refused host request",
    });
    await policy.fetch(`${origin}/health`);
    assert.deepEqual(forwarded, [[`${origin}/health`, "manual"]]);
  } finally {
    globalThis.fetch = realFetch;
  }

  const contents = new EventEmitter();
  contents.id = 42;
  contents.setWindowOpenHandler = (handle) => {
    contents.popup = handle;
  };
  contents.getOSProcessId = () => 123;
  let browserScript;
  let loadedURL;
  contents.getURL = () => loadedURL;
  const debuggerCalls = [];
  contents.debugger = {
    attach() {
      debuggerCalls.push("attach");
    },
    async sendCommand(command, options) {
      debuggerCalls.push(command);
      if (command === "Page.enable") return {};
      assert.equal(command, "Page.addScriptToEvaluateOnNewDocument");
      browserScript = options.source;
      return { identifier: "scratch guard" };
    },
    detach() {
      debuggerCalls.push("detach");
    },
  };
  const window = {
    webContents: contents,
    showInactive() {
      debuggerCalls.push("showInactive");
    },
    async loadURL(url) {
      assert.equal(url, "about:blank");
      const details = { webContentsId: contents.id, resourceType: "mainFrame" };
      assert.deepEqual(request(url, details), { cancel: false });
      assert.deepEqual(request(url, { ...details, webContentsId: 100 }), {
        cancel: true,
      });
      assert.deepEqual(request(url, { ...details, resourceType: "subFrame" }), {
        cancel: true,
      });
      debuggerCalls.push("blank");
      loadedURL = url;
    },
    async loadFile(path) {
      assert.equal(path, page);
      assert.equal(typeof browserScript, "string");
      debuggerCalls.push("load");
    },
  };
  await loadProtectedWindow(window, page, policy);
  assert.deepEqual(debuggerCalls, [
    "showInactive",
    "blank",
    "attach",
    "Page.enable",
    "Page.addScriptToEvaluateOnNewDocument",
    "load",
    "detach",
  ]);
  assert.deepEqual(request(pathToFileURL(page).href), { cancel: false });
  assert.deepEqual(request(`${origin}/health`), { cancel: false });
  assert.deepEqual(redirect("/health"), { cancel: false });

  const cancelled = [];
  contents.emit("will-frame-navigate", {
    url: external,
    preventDefault() {
      cancelled.push("frame");
    },
  });
  contents.emit("will-redirect", {
    url: wrongLoopback,
    preventDefault() {
      cancelled.push("redirect");
    },
  });
  contents.emit("will-attach-webview", {
    preventDefault() {
      cancelled.push("webview");
    },
  });
  session.defaultSession.emit(
    "will-download",
    {
      preventDefault() {
        cancelled.push("download");
      },
    },
    { getURL: () => external },
  );
  assert.deepEqual(contents.popup({ url: external }), { action: "deny" });
  await setImmediate();
  assert.deepEqual(cancelled, ["frame", "redirect", "webview", "download"]);
  assert.deepEqual(exits, Array(17).fill(78));

  for (const condition of ["blank", "enable", "guard", "acknowledgement"]) {
    const calls = [];
    const control = {
      ...policy,
      loadInertBlank: async (_contents, use) => use(),
      permitApplication: () => {
        calls.push("permit");
      },
    };
    const failing = {
      ...window,
      loadURL: async () => {
        loadedURL = condition === "blank" ? "other" : "about:blank";
      },
      loadFile: async () => {
        calls.push("load");
      },
    };
    const guard = Promise.withResolvers();
    contents.debugger = {
      attach: () => {
        calls.push("attach");
      },
      detach: () => {
        calls.push("detach");
      },
      sendCommand(command) {
        calls.push(command);
        if (command === "Page.enable")
          return condition === "enable"
            ? new Promise(() => {})
            : Promise.resolve({});
        return condition === "guard" ? guard.promise : Promise.resolve({});
      },
    };
    const errors = {
      blank: /did not commit an inert blank/,
      enable: /Page.enable exceeded/,
      guard: /clipboard guard exceeded/,
      acknowledgement: /Missing clipboard guard acknowledgement/,
    };
    await assert.rejects(
      loadProtectedWindow(failing, page, control, 25),
      errors[condition],
    );
    guard.resolve({ identifier: "too late" });
    await setImmediate();
    assert.equal(calls.includes("permit") || calls.includes("load"), false);
    assert.equal(calls.includes("detach"), condition !== "blank");
  }

  const ses = session.defaultSession;
  const permissions = [
    "clipboard-read",
    "clipboard-sanitized-write",
    "notifications",
    "media",
  ];
  const permissionChecks = permissions.map((permission) =>
    ses.checkPermission(null, permission),
  );
  const permissionRequests = [];
  for (const permission of permissions) {
    ses.requestPermission(null, permission, (allowed) =>
      permissionRequests.push(allowed),
    );
  }
  let blockedShortcut = false;
  contents.emit(
    "before-input-event",
    {
      preventDefault() {
        blockedShortcut = true;
      },
    },
    { key: "v", meta: true },
  );
  assert.equal(blockedShortcut, true);
  const editorCommands = [];
  let systemClipboardCalls = 0;
  class TestNavigator {
    get clipboard() {
      systemClipboardCalls++;
      return Symbol("system clipboard");
    }
  }
  class TestDocument {
    execCommand(command) {
      editorCommands.push(command);
      return true;
    }
  }
  const browser = { Navigator: TestNavigator, Document: TestDocument };
  runInNewContext(browserScript, browser);
  assert.equal(new TestNavigator().clipboard, undefined);
  const document = new TestDocument();
  for (const operation of ["copy", "cut", "paste"])
    assert.equal(document.execCommand(operation), false);
  assert.equal(document.execCommand("selectAll"), true);
  assert.deepEqual(editorCommands, ["selectAll"]);
  assert.deepEqual(await clipboard.read(), []);
  await clipboard.writeText("fixture memory clipboard");
  assert.deepEqual(await clipboard.read(), [{ types: ["text/plain"] }]);
  return {
    denied: exits.length,
    forwardedHostRequests: forwarded.length,
    permissionChecks,
    permissionRequests,
    systemClipboardCalls,
  };
}
