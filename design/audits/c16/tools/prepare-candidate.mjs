import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const [argument] = process.argv.slice(2);
assert.ok(argument);
const root = realpathSync(argument);
const temp = realpathSync(execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
  encoding: "utf8", timeout: 1500,
}).trim());
assert.equal(dirname(dirname(root)), temp);
assert.ok(basename(dirname(root)).startsWith("todo-p1-c16-build."));
assert.equal(basename(root), "candidate");
const git = (...args) => execFileSync("/usr/bin/git", ["-C", root, ...args], {
  encoding: "utf8", timeout: 2500,
});
assert.equal(git("rev-parse", "--show-toplevel").trim(), root);
assert.equal(git("rev-parse", "HEAD").trim(), "1a4448eb9838989ac479eebe89021cf29548bdf0");
const electron = join(root, "apps/electron");
const harness = new URL("../../../../harness/", import.meta.url);

function replace(source, from, to) {
  assert.equal(source.split(from).length, 2, `Unexpected candidate host source around ${from}`);
  return source.replace(from, to);
}

function patch(path, edits) {
  let source = git("show", `HEAD:apps/electron/${path}`);
  for (const [from, to] of edits) source = replace(source, from, to);
  writeFileSync(join(electron, path), source);
}

copyFileSync(new URL("src/cleanup-error.mjs", harness), join(electron, "scripts/cleanup-error.mjs"));
let io = readFileSync(new URL("scripts/electron/host-io.mjs", harness), "utf8");
io = replace(io, '"../../src/cleanup-error.mjs"', '"./cleanup-error.mjs"');
io = replace(io, "candidate 15 verification host", "candidate 16 verification host");
io = replace(io, "  window.showInactive();", `  if (window.isVisible()) throw new Error("Scratch audit window is visible");
  receipt({ kind: "non-showing-window", visible: false });`);
io = replace(io, 'source: `(() => {', 'source: `(() => {\n        localStorage.setItem("theme", ${JSON.stringify(process.env.TODO_AUDIT_THEME)});');
writeFileSync(join(electron, "scripts/host-io.mjs"), io);

patch("src/preload.ts", [
  ["const desktop: Desktop = {", 'if (globalThis.location?.protocol === "file:") {\nconst desktop: Desktop = {'],
  ['contextBridge.exposeInMainWorld("desktop", desktop);', 'contextBridge.exposeInMainWorld("desktop", desktop);\n}'],
]);
patch("src/server-compatibility.ts", [
  ["checkServer = (origin: string)", "checkServer = (origin: string, fetch = globalThis.fetch)"],
  ["function serverCompatibility(origin: string)", "function serverCompatibility(origin: string, fetch = globalThis.fetch)"],
  ["checkServer(origin).pipe(", "checkServer(origin, fetch).pipe("],
]);
patch("src/attachment-native.ts", [
  ['import { clipboard, dialog, shell } from "electron";', 'import { dialog, shell } from "electron";\nimport { clipboard } from "../scripts/host-io.mjs";'],
]);
patch("scripts/write-host.ts", [
  [
    'import { app, BrowserWindow, ipcMain, Menu, shell } from "electron";',
    'import { app, BrowserWindow, ipcMain, Menu, shell } from "electron";\nimport { checkElectronIsolation, loadProtectedWindow, observeProcessExits, protectApp } from "./host-io.mjs";',
  ],
  [
    '  const compatibility = serverCompatibility(url.origin);\n  app.setPath("userData", process.env.TODO_ELECTRON_DATA);\n  await app.whenReady();',
    `  checkElectronIsolation();
  observeProcessExits();
  app.setPath("home", process.env.HOME);
  app.setPath("temp", process.env.TMPDIR);
  app.setPath("userData", process.env.TODO_ELECTRON_DATA);
  app.setPath("sessionData", process.env.TODO_ELECTRON_DATA);
  app.setAppLogsPath(join(process.env.TODO_ELECTRON_DATA, "logs"));
  await app.whenReady();
  const policy = protectApp(url.origin, join(import.meta.dirname, "../renderer"), join(import.meta.dirname, "../graph-browser"));
  const compatibility = serverCompatibility(url.origin, policy.fetch);`,
  ],
  ["Effect.runPromise(effect.pipe(Effect.provide(FetchHttpClient.layer)))",
    "Effect.runPromise(effect.pipe(Effect.provide(FetchHttpClient.layer), Effect.provideService(FetchHttpClient.Fetch, policy.fetch)))"],
  ["        Effect.provide(FetchHttpClient.layer),\n        Effect.onExit",
    "        Effect.provide(FetchHttpClient.layer),\n        Effect.provideService(FetchHttpClient.Fetch, policy.fetch),\n        Effect.onExit"],
  [`  if (!(await run(compatibility.check())))
    credential = (
      await run(
        client.signIn.signIn({
          payload: { passphrase: "scratch verification passphrase" },
        }),
      )
    ).credential;`, ""],
  [`  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Window",
        submenu: [
          {
            label: "Diagnostics",
            accelerator: "CommandOrControl+Shift+D",
            click: () => diagnosticsWindow.show(),
          },
        ],
      },
    ]),
  );`, "  Menu.setApplicationMenu(null);"],
  ['show: process.env.TODO_ELECTRON_VERIFY_BACKGROUND !== "1",', "show: false,"],
  ["      contextIsolation: true,", "      backgroundThrottling: false,\n      spellcheck: false,\n      contextIsolation: true,"],
  [
    "      if (isNativeAttachmentRequest(request))\n        return nativeAttachmentRequest(request);",
    `      if (isNativeAttachmentRequest(request)) {
        if (["copyMermaid", "copyTaskId", "attachmentClipboard", "pasteAttachment"].includes(request._tag))
          return nativeAttachmentRequest(request);
        return { _tag: "error", message: "Native action unavailable in the scratch host." };
      }
      if (request._tag === "snapshotReveal" || request._tag === "openDiagnostics")
        return { _tag: "error", message: "Native action unavailable in the scratch host." };`,
  ],
  ["  await window.loadFile(page);", "  await loadProtectedWindow(window, page, policy);"],
]);
