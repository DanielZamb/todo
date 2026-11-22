import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";

const [checkout] = process.argv.slice(2);
assert.ok(
  checkout && isAbsolute(checkout),
  "Pass the absolute scratch checkout",
);
const temp = realpathSync(
  execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
    encoding: "utf8",
    timeout: 1000,
  }).trim(),
);
assert.equal(realpathSync(checkout), checkout);
assert.equal(dirname(dirname(checkout)), temp);
assert.ok(basename(dirname(checkout)).startsWith("todo-m1-7-build."));
assert.equal(basename(checkout), "c15");
const git = (...args: string[]) =>
  execFileSync("/usr/bin/git", ["-C", checkout, ...args], {
    encoding: "utf8",
    timeout: 1000,
  });
assert.equal(git("rev-parse", "--show-toplevel").trim(), checkout);
assert.equal(
  git("rev-parse", "HEAD").trim(),
  "d9a9ef9a8f7f1c49ba309025d33016471389669f",
);
const electron = join(checkout, "apps/electron");

function patch(
  relative: string,
  edits: readonly (readonly [string, string])[],
) {
  let source = git("show", `HEAD:apps/electron/${relative}`);
  for (const [from, to] of edits) {
    assert.equal(
      source.split(from).length,
      2,
      `Unexpected source in ${relative}`,
    );
    source = source.replace(from, to);
  }
  writeFileSync(join(electron, relative), source);
}

copyFileSync(
  new URL("../../src/cleanup-error.mjs", import.meta.url),
  join(electron, "scripts/cleanup-error.mjs"),
);
writeFileSync(
  join(electron, "scripts/host-io.mjs"),
  readFileSync(new URL("./host-io.mjs", import.meta.url), "utf8").replace(
    '"../../src/cleanup-error.mjs"',
    '"./cleanup-error.mjs"',
  ),
);
patch("src/preload.ts", [
  [
    "const desktop: Desktop = {",
    'if (globalThis.location?.protocol === "file:") {\nconst desktop: Desktop = {',
  ],
  [
    'contextBridge.exposeInMainWorld("desktop", desktop);',
    'contextBridge.exposeInMainWorld("desktop", desktop);\n}',
  ],
]);
patch("src/server-compatibility.ts", [
  [
    "checkServer = (origin: string)",
    "checkServer = (origin: string, fetch = globalThis.fetch)",
  ],
  [
    "function serverCompatibility(origin: string)",
    "function serverCompatibility(origin: string, fetch = globalThis.fetch)",
  ],
  ["checkServer(origin).pipe(", "checkServer(origin, fetch).pipe("],
]);
patch("src/attachment-native.ts", [
  [
    'import { clipboard, dialog, shell } from "electron";',
    'import { dialog, shell } from "electron";\nimport { clipboard } from "../scripts/host-io.mjs";',
  ],
]);
patch("scripts/write-host.ts", [
  [
    'show: process.env.TODO_ELECTRON_VERIFY_BACKGROUND !== "1",',
    "show: false,",
  ],
  [
    'import { app, BrowserWindow, ipcMain, Menu, shell } from "electron";',
    'import { app, BrowserWindow, ipcMain, Menu, shell } from "electron";\nimport { checkElectronIsolation, loadProtectedWindow, observeProcessExits, protectApp } from "./host-io.mjs";',
  ],
  [
    '  const compatibility = serverCompatibility(url.origin);\n  app.setPath("userData", process.env.TODO_ELECTRON_DATA);\n  await app.whenReady();',
    `  checkElectronIsolation();
  observeProcessExits();
  app.setPath("userData", process.env.TODO_ELECTRON_DATA);
  await app.whenReady();
  const policy = protectApp(url.origin, join(import.meta.dirname, "../renderer"), join(import.meta.dirname, "../graph-browser"));
  const compatibility = serverCompatibility(url.origin, policy.fetch);`,
  ],
  [
    "Effect.runPromise(effect.pipe(Effect.provide(FetchHttpClient.layer)))",
    "Effect.runPromise(effect.pipe(Effect.provide(FetchHttpClient.layer), Effect.provideService(FetchHttpClient.Fetch, policy.fetch)))",
  ],
  [
    "        Effect.provide(FetchHttpClient.layer),\n        Effect.onExit",
    "        Effect.provide(FetchHttpClient.layer),\n        Effect.provideService(FetchHttpClient.Fetch, policy.fetch),\n        Effect.onExit",
  ],
  [
    '  Menu.setApplicationMenu(\n    Menu.buildFromTemplate([\n      {\n        label: "Window",\n        submenu: [\n          {\n            label: "Diagnostics",\n            accelerator: "CommandOrControl+Shift+D",\n            click: () => diagnosticsWindow.show(),\n          },\n        ],\n      },\n    ]),\n  );',
    "  Menu.setApplicationMenu(null);",
  ],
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
  [
    "  await window.loadFile(page);",
    "  await loadProtectedWindow(window, page, policy);",
  ],
]);
