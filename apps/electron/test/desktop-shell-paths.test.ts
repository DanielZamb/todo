import {
  chmodSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { canLinkFiles, linkFolder } from "../../../scripts/test-files.ts";
import { assetPolicy } from "../desktop/asset-policy.ts";
import { channels, type DesktopShellActionResult } from "../desktop/bridge.ts";
import { memoryCredentials } from "../desktop/credentials.ts";
import {
  createBundleApplicationOpener,
  createMacLaunchServicesOpener,
  isLaunchServicesBundleNotFound,
  isMarkdownAttachmentPath,
  OBSIDIAN_BUNDLE_ID,
} from "../desktop/desktop-shell-opener.ts";
import {
  createDesktopShellActions,
  isHeadlessOrTestShellEnv,
  validateExternalLinkUrl,
} from "../desktop/desktop-shell-paths.ts";
import { desktopTransport } from "../desktop/endpoint.ts";
import { installBridge } from "../desktop/ipc.ts";
import {
  validateAttachmentOpenInput,
  validateAttachmentRevealInput,
  validateSnapshotRevealInput,
} from "../desktop/ipc-inputs.ts";
import {
  isDeceptiveWindowsPath,
  REFUSED_EXECUTABLE_EXTENSIONS,
} from "../desktop/refused-file-types.ts";

const windows = process.platform === "win32";

it("knows the names that Windows reads as another file", () => {
  for (const path of [
    "\\\\server\\share\\report.pdf",
    "//server/share/report.pdf",
    "\\\\?\\C:\\report.pdf",
    "C:\\notes\\run.exe.",
    "C:\\notes\\run.exe ",
    "C:\\notes. \\report.pdf",
    "C:\\notes\\report.txt:run.exe",
    "C:\\notes\\report.exe::$DATA",
  ])
    expect(isDeceptiveWindowsPath(path), path).toBe(true);
  for (const path of [
    "C:\\notes\\report.pdf",
    "C:/notes/v1.2/report final.pdf",
    "C:\\.config\\report.pdf",
  ])
    expect(isDeceptiveWindowsPath(path), path).toBe(false);
});

it.runIf(windows)(
  "opens a drive path on Windows, and refuses what Windows would run or read as another file",
  async () => {
    const scratch = createScratchDirectory("elec-win-paths-");
    try {
      const opened: string[] = [];
      const actions = createDesktopShellActions({
        database: join(scratch.path, "todo.db"),
        openPath: async (path) => {
          opened.push(path);
          return "";
        },
        showItemInFolder: () => {},
        openExternal: async () => {},
      });
      const note = join(scratch.path, "note.txt");
      writeFileSync(note, "x");
      expect(note).toMatch(/^[A-Z]:\\/u);
      for (const path of [note, note.replaceAll("\\", "/")])
        expect(await actions.openAttachment({ kind: "file", path })).toEqual({
          ok: true,
        });
      for (const name of [
        "a.lnk",
        "a.PS1",
        "a.scr",
        "a.hta",
        "a.reg",
        "a.vbs",
      ]) {
        const path = join(scratch.path, name);
        writeFileSync(path, "x");
        expect(
          await actions.openAttachment({ kind: "file", path }),
          name,
        ).toMatchObject({ ok: false, code: "executable_refused" });
      }
      for (const path of [`${note}.`, `${note} `, `${note}:hidden`])
        expect(
          await actions.openAttachment({ kind: "file", path }),
          path,
        ).toMatchObject({ ok: false });
      expect(opened).toHaveLength(2);
    } finally {
      scratch.remove();
    }
  },
);

const SNAPSHOT_UUID = "11111111-1111-4111-8111-111111111111";
const OTHER_UUID = "22222222-2222-4222-8222-222222222222";

it("allows valid local Attachment open/reveal in-place while refusing symlinks, traversals, non-regular files, executables, and bundles", async () => {
  const scratch = createScratchDirectory("elec-att-paths-");
  try {
    const db = join(scratch.path, "todo.db");
    const attachmentsRoot = join(scratch.path, "attachments");
    const nestedDir = join(attachmentsRoot, "7031", "7431");
    const siblingEvil = join(scratch.path, "attachments-evil");
    const externalDir = join(scratch.path, "outside");
    mkdirSync(nestedDir, { recursive: true, mode: 0o700 });
    mkdirSync(siblingEvil, { recursive: true, mode: 0o700 });
    mkdirSync(externalDir, { recursive: true, mode: 0o700 });

    const validNote = join(nestedDir, "notes.txt");
    writeFileSync(validNote, "hello", { mode: 0o600 });
    const execScript = join(nestedDir, "run-me.txt");
    writeFileSync(execScript, "#!/bin/sh\n", { mode: 0o755 });
    chmodSync(execScript, 0o755);

    const siblingFile = join(siblingEvil, "secret.txt");
    writeFileSync(siblingFile, "nope", { mode: 0o600 });
    const outsideFile = join(externalDir, "secret.txt");
    writeFileSync(outsideFile, "nope", { mode: 0o600 });

    const leafSymlink = join(nestedDir, "escape-link.txt");
    if (canLinkFiles) symlinkSync(outsideFile, leafSymlink);
    const dirSymlink = join(attachmentsRoot, "dir-escape");
    linkFolder(externalDir, dirSymlink);

    const outsideBundleDir = join(
      externalDir,
      "Outside.app",
      "Contents",
      "MacOS",
    );
    mkdirSync(outsideBundleDir, { recursive: true, mode: 0o700 });
    const outsideInBundle = join(outsideBundleDir, "doc.txt");
    writeFileSync(outsideInBundle, "outside-payload", { mode: 0o600 });

    const outsideExec = join(externalDir, "outside-run.txt");
    writeFileSync(outsideExec, "#!/bin/sh\n", { mode: 0o755 });
    chmodSync(outsideExec, 0o755);

    const outsideSymlink = join(externalDir, "outside-link.txt");
    if (canLinkFiles) symlinkSync(outsideFile, outsideSymlink);

    const outsideDangerous = join(externalDir, "outside-evil.sh");
    writeFileSync(outsideDangerous, "#!/bin/sh\n", { mode: 0o600 });

    const bundleDir = join(nestedDir, "Evil.app", "Contents", "MacOS");
    mkdirSync(bundleDir, { recursive: true, mode: 0o700 });
    const nestedInBundle = join(bundleDir, "payload.txt");
    writeFileSync(nestedInBundle, "payload", { mode: 0o600 });

    const opened: string[] = [];
    const revealed: string[] = [];
    const openedUrls: string[] = [];
    let openPathErr = "";

    const actions = createDesktopShellActions({
      database: db,
      openPath: async (p) => {
        opened.push(p);
        return openPathErr;
      },
      showItemInFolder: (p) => {
        revealed.push(p);
      },
      openExternal: async (url) => {
        openedUrls.push(url);
      },
    });

    expect(
      await actions.openAttachment({ kind: "file", path: validNote }),
    ).toEqual({ ok: true });
    expect(opened).toEqual([realpathSync(validNote)]);

    expect(
      await actions.revealAttachment({ kind: "image", path: validNote }),
    ).toEqual({ ok: true });
    expect(revealed).toEqual([realpathSync(validNote)]);

    // Option 1.A: valid regular local files outside <dbDir>/attachments open and reveal in-place.
    opened.length = 0;
    revealed.length = 0;
    expect(
      await actions.openAttachment({ kind: "file", path: siblingFile }),
    ).toEqual({ ok: true });
    expect(
      await actions.openAttachment({ kind: "file", path: outsideFile }),
    ).toEqual({ ok: true });
    expect(opened).toEqual([
      realpathSync(siblingFile),
      realpathSync(outsideFile),
    ]);
    expect(
      await actions.revealAttachment({ kind: "file", path: siblingFile }),
    ).toEqual({ ok: true });
    expect(
      await actions.revealAttachment({ kind: "file", path: outsideFile }),
    ).toEqual({ ok: true });
    expect(revealed).toEqual([
      realpathSync(siblingFile),
      realpathSync(outsideFile),
    ]);

    openPathErr = "Application could not open file";
    const failedOpen = await actions.openAttachment({
      kind: "file",
      path: validNote,
    });
    expect(failedOpen).toMatchObject({ ok: false, code: "failed" });
    openPathErr = "";

    const rawTraversal = `${nestedDir}/../notes.txt`;
    const escapedTraversal = `${nestedDir}/../../../outside/secret.txt`;
    for (const [label, path, expectedCode] of [
      ["relative-path", "outside/secret.txt", "invalid_path"],
      ["null-byte", `${outsideFile}\0.txt`, "invalid_path"],
      ["directory-target", externalDir, "invalid_path"],
      ["device-target", windows ? "\\\\.\\NUL" : "/dev/null", "invalid_path"],
      ["raw-traversal", rawTraversal, "outside_root"],
      ["escaped-traversal", escapedTraversal, "outside_root"],
      ["leaf-symlink", leafSymlink, "symlink_refused"],
      ["dir-symlink", join(dirSymlink, "secret.txt"), "symlink_refused"],
      ["outside-symlink", outsideSymlink, "symlink_refused"],
      ["missing-file", join(nestedDir, "missing.txt"), "not_found"],
      ["chmod-exec", execScript, "executable_refused"],
      ["outside-chmod-exec", outsideExec, "executable_refused"],
      ["bundle-segment", nestedInBundle, "executable_refused"],
      ["outside-bundle-segment", outsideInBundle, "executable_refused"],
      ["outside-dangerous-ext", outsideDangerous, "executable_refused"],
    ] as const) {
      if (
        !canLinkFiles &&
        label.endsWith("-symlink") &&
        label !== "dir-symlink"
      )
        continue;
      // Windows has no executable bit; there the extension decides.
      if (windows && label.endsWith("chmod-exec")) continue;
      const res = await actions.openAttachment({ kind: "file", path });
      expect(res.ok, `${label} must fail`).toBe(false);
      if (!res.ok) expect(res.code, label).toBe(expectedCode);
    }

    for (const [label, path, expectedCode] of [
      ["reveal-outside-symlink", outsideSymlink, "symlink_refused"],
      ["reveal-outside-bundle", outsideInBundle, "executable_refused"],
      ["reveal-outside-ext", outsideDangerous, "executable_refused"],
      ["reveal-directory", externalDir, "invalid_path"],
    ] as const) {
      if (!canLinkFiles && label === "reveal-outside-symlink") continue;
      const rev = await actions.revealAttachment({ kind: "file", path });
      expect(rev.ok, `${label} must fail`).toBe(false);
      if (!rev.ok) expect(rev.code, label).toBe(expectedCode);
    }

    for (const ext of [
      ".app",
      ".bundle",
      ".pkg",
      ".command",
      ".sh",
      ".webloc",
      ".inetloc",
      ".url",
      ".terminal",
      ".osa",
      ".dylib",
      ".py",
      ".js",
      ".ts",
    ]) {
      expect(REFUSED_EXECUTABLE_EXTENSIONS.has(ext)).toBe(true);
      const dangerous = join(nestedDir, `artifact${ext}`);
      writeFileSync(dangerous, "x", { mode: 0o600 });
      const res = await actions.openAttachment({
        kind: "file",
        path: dangerous,
      });
      expect(res).toMatchObject({ ok: false, code: "executable_refused" });
      const rev = await actions.revealAttachment({
        kind: "file",
        path: dangerous,
      });
      expect(rev).toMatchObject({ ok: false, code: "executable_refused" });
    }

    const symlinkRoot = join(scratch.path, "sym-db");
    mkdirSync(symlinkRoot, { mode: 0o700 });
    linkFolder(externalDir, join(symlinkRoot, "attachments"));
    const symActions = createDesktopShellActions({
      database: join(symlinkRoot, "todo.db"),
      openPath: async () => "",
      showItemInFolder: () => {},
      openExternal: async () => {},
    });
    expect(
      await symActions.openAttachment({
        kind: "file",
        path: join(symlinkRoot, "attachments", "secret.txt"),
      }),
    ).toMatchObject({ ok: false, code: "symlink_refused" });
  } finally {
    scratch.remove();
  }
});

it("validates HTTP/HTTPS external links strictly without credentials and refuses revealAttachment on links", async () => {
  const scratch = createScratchDirectory("elec-att-links-");
  try {
    const openedUrls: string[] = [];
    const actions = createDesktopShellActions({
      database: join(scratch.path, "todo.db"),
      openPath: async () => "",
      showItemInFolder: () => {},
      openExternal: async (url) => {
        openedUrls.push(url);
      },
    });

    expect(
      await actions.openAttachment({
        kind: "link",
        url: "https://example.com/docs?q=1#top",
      }),
    ).toEqual({ ok: true });
    expect(openedUrls).toEqual(["https://example.com/docs?q=1#top"]);

    for (const bad of [
      "",
      "file:///etc/passwd",
      "mailto:owner@example.com",
      "t3-thread://v2/abc",
      "javascript:alert(1)",
      "https://user:pass@example.com/",
      "https://user@example.com/",
      "https://example.com/has space",
      "https://example.com/\nline",
      `https://example.com/${"a".repeat(4090)}`,
    ]) {
      expect(validateExternalLinkUrl(bad)).toMatchObject({
        ok: false,
        code: "invalid_url",
      });
      const res = await actions.openAttachment({ kind: "link", url: bad });
      expect(res.ok).toBe(false);
    }

    const rev = await actions.revealAttachment({
      kind: "link",
      path: "/tmp/x",
    } as never);
    expect(rev).toMatchObject({ ok: false, code: "invalid_path" });
  } finally {
    scratch.remove();
  }
});

it("pins Snapshot reveal paths in main to <canonicalSnapshotsRoot>/<uuid>.sqlite and rejects foreign or manifest paths", async () => {
  const scratch = createScratchDirectory("elec-snap-paths-");
  try {
    const db = join(scratch.path, "todo.db");
    const snapshotsRoot = join(scratch.path, "snapshots");
    mkdirSync(snapshotsRoot, { recursive: true, mode: 0o700 });

    const validSnap = join(snapshotsRoot, `${SNAPSHOT_UUID}.sqlite`);
    const otherSnap = join(snapshotsRoot, `${OTHER_UUID}.sqlite`);
    const manifestJson = join(snapshotsRoot, `${SNAPSHOT_UUID}.json`);
    const outsideSnap = join(scratch.path, `${SNAPSHOT_UUID}.sqlite`);
    writeFileSync(validSnap, "sqlite-bytes", { mode: 0o600 });
    writeFileSync(otherSnap, "sqlite-bytes", { mode: 0o600 });
    writeFileSync(manifestJson, "{}", { mode: 0o600 });
    writeFileSync(outsideSnap, "sqlite-bytes", { mode: 0o600 });

    const revealed: string[] = [];
    const actions = createDesktopShellActions({
      database: db,
      openPath: async () => "",
      showItemInFolder: (p) => {
        revealed.push(p);
      },
      openExternal: async () => {},
    });

    expect(await actions.revealSnapshot({ id: SNAPSHOT_UUID })).toEqual({
      ok: true,
    });
    expect(
      await actions.revealSnapshot({ id: SNAPSHOT_UUID, path: validSnap }),
    ).toEqual({ ok: true });
    expect(revealed).toEqual([
      realpathSync(validSnap),
      realpathSync(validSnap),
    ]);

    expect(await actions.revealSnapshot({ id: "../bad" })).toMatchObject({
      ok: false,
      code: "invalid_path",
    });
    expect(
      await actions.revealSnapshot({ id: SNAPSHOT_UUID, path: manifestJson }),
    ).toMatchObject({ ok: false, code: "outside_root" });
    expect(
      await actions.revealSnapshot({ id: SNAPSHOT_UUID, path: otherSnap }),
    ).toMatchObject({ ok: false, code: "outside_root" });
    expect(
      await actions.revealSnapshot({ id: SNAPSHOT_UUID, path: outsideSnap }),
    ).toMatchObject({ ok: false, code: "outside_root" });
  } finally {
    scratch.remove();
  }
});

it("enforces isTrustedAppFrame, input validation, and headless OS shell isolation on desktop IPC channels", async () => {
  const scratch = createScratchDirectory("elec-desktop-ipc-");
  try {
    const appDir = join(scratch.path, "app");
    const db = join(scratch.path, "todo.db");
    const attachmentsRoot = join(scratch.path, "attachments");
    mkdirSync(appDir, { recursive: true, mode: 0o700 });
    mkdirSync(attachmentsRoot, { recursive: true, mode: 0o700 });
    const entryFile = join(appDir, "index.html");
    writeFileSync(entryFile, "<!doctype html>");
    const note = join(attachmentsRoot, "doc.txt");
    writeFileSync(note, "data", { mode: 0o600 });

    const entry = pathToFileURL(entryFile).href;
    const mainFrame = { url: entry };
    const handlers = new Map<
      string,
      (event: unknown, value: unknown) => Promise<unknown>
    >();
    const contents = {
      mainFrame,
      on() {},
      once() {},
      setWindowOpenHandler() {},
      ipc: {
        handle(
          channel: string,
          fn: (event: unknown, value: unknown) => Promise<unknown>,
        ) {
          handlers.set(channel, fn);
        },
      },
      session: {
        on() {},
        setPermissionCheckHandler() {},
        setPermissionRequestHandler() {},
        webRequest: { onBeforeRequest() {} },
      },
    } as never;

    let openCalls = 0;
    const desktopShell = createDesktopShellActions({
      database: db,
      openPath: async () => {
        openCalls += 1;
        return "";
      },
      showItemInFolder: () => {
        openCalls += 1;
      },
      openExternal: async () => {
        openCalls += 1;
      },
    });

    installBridge({
      contents,
      policy: assetPolicy(entry, () => "http://127.0.0.1:49999"),
      transport: desktopTransport(db),
      credentials: memoryCredentials(),
      copyText() {},
      setCompact() {},
      observe() {},
      desktopShell,
    });

    const trustedEvent = { sender: contents, senderFrame: mainFrame };
    const untrustedSender = { sender: {}, senderFrame: mainFrame };
    const untrustedFrame = { sender: contents, senderFrame: { url: entry } };
    const nullFrame = { sender: contents, senderFrame: null };

    for (const channel of [
      channels.openAttachment,
      channels.revealAttachment,
      channels.revealSnapshot,
    ]) {
      expect(handlers.has(channel)).toBe(true);
      for (const badEvent of [untrustedSender, untrustedFrame, nullFrame]) {
        await expect(handlers.get(channel)?.(badEvent, {})).rejects.toThrow(
          "Todo bridge refused an untrusted frame.",
        );
      }
    }

    expect(
      (await handlers.get(channels.openAttachment)?.(trustedEvent, {
        kind: "file",
        path: note,
      })) as DesktopShellActionResult,
    ).toEqual({ ok: true });
    expect(
      (await handlers.get(channels.revealAttachment)?.(trustedEvent, {
        kind: "link",
        path: note,
      })) as DesktopShellActionResult,
    ).toMatchObject({ ok: false, code: "invalid_path" });
    expect(
      (await handlers.get(channels.revealSnapshot)?.(trustedEvent, {
        id: "not-a-uuid",
      })) as DesktopShellActionResult,
    ).toMatchObject({ ok: false, code: "invalid_path" });
    expect(openCalls).toBe(1);

    expect(validateAttachmentOpenInput(null).ok).toBe(false);
    expect(validateAttachmentRevealInput({ kind: "link", path: note }).ok).toBe(
      false,
    );
    expect(validateSnapshotRevealInput({ id: "bad" }).ok).toBe(false);
    expect(isHeadlessOrTestShellEnv(true, {})).toBe(true);
    expect(isHeadlessOrTestShellEnv(false, { NODE_ENV: "test" })).toBe(true);
    expect(isHeadlessOrTestShellEnv(false, { VITEST: "true" })).toBe(true);
    expect(
      isHeadlessOrTestShellEnv(false, { TODO_ELECTRON_DISABLE_OS_SHELL: "1" }),
    ).toBe(true);
    expect(isHeadlessOrTestShellEnv(false, {})).toBe(false);
  } finally {
    scratch.remove();
  }
});

it("opens .md and .MD attachments in Obsidian (md.obsidian) when installed, falls back when absent, and enforces refusals before lookup", async () => {
  const scratch = createScratchDirectory("elec-md-obsidian-");
  try {
    const db = join(scratch.path, "todo.db");
    const attachmentsRoot = join(scratch.path, "attachments");
    const nestedDir = join(attachmentsRoot, "notes");
    const outsideDir = join(scratch.path, "outside");
    mkdirSync(nestedDir, { recursive: true, mode: 0o700 });
    mkdirSync(outsideDir, { recursive: true, mode: 0o700 });

    const mdLower = join(nestedDir, "plan.md");
    const mdUpper = join(nestedDir, "SUMMARY.MD");
    const pdfFile = join(nestedDir, "spec.pdf");
    const txtFile = join(nestedDir, "plain.txt");
    const execMd = join(nestedDir, "run-script.md");
    const outsideMd = join(outsideDir, "secret.md");
    const symlinkMd = join(nestedDir, "escape.md");

    writeFileSync(mdLower, "# Plan\n", { mode: 0o600 });
    writeFileSync(mdUpper, "# Summary\n", { mode: 0o600 });
    writeFileSync(pdfFile, "%PDF-1.4\n", { mode: 0o600 });
    writeFileSync(txtFile, "text", { mode: 0o600 });
    writeFileSync(execMd, "#!/bin/sh\n", { mode: 0o755 });
    chmodSync(execMd, 0o755);
    writeFileSync(outsideMd, "# Outside\n", { mode: 0o600 });
    if (canLinkFiles) symlinkSync(outsideMd, symlinkMd);

    const bundleDir = join(nestedDir, "Trap.app", "Contents", "Resources");
    mkdirSync(bundleDir, { recursive: true, mode: 0o700 });
    const appMd = join(bundleDir, "inside.md");
    writeFileSync(appMd, "# Trapped\n", { mode: 0o600 });

    expect(isMarkdownAttachmentPath(mdLower)).toBe(true);
    expect(isMarkdownAttachmentPath(mdUpper)).toBe(true);
    expect(isMarkdownAttachmentPath(pdfFile)).toBe(false);

    let obsidianInstalled = true;
    const openerAttempts: Array<{
      readonly bundleId: string;
      readonly filePath: string;
    }> = [];
    const lookupCalls: string[] = [];
    const bundleOpenCalls: Array<{
      readonly bundleId: string;
      readonly filePath: string;
      readonly appPath: string;
    }> = [];
    const systemOpened: string[] = [];
    const revealed: string[] = [];
    const externalUrls: string[] = [];

    const innerOpener = createBundleApplicationOpener({
      lookupApplicationForBundleId(bundleId) {
        lookupCalls.push(bundleId);
        return obsidianInstalled ? "/Applications/Obsidian.app" : null;
      },
      openFileWithBundleId(bundleId, filePath, appPath) {
        bundleOpenCalls.push({ bundleId, filePath, appPath });
      },
    });

    const actions = createDesktopShellActions({
      database: db,
      bundleOpener: {
        openWithBundleId(bundleId, filePath) {
          openerAttempts.push({ bundleId, filePath });
          return innerOpener.openWithBundleId(bundleId, filePath);
        },
      },
      openPath: async (filePath) => {
        systemOpened.push(filePath);
        return "";
      },
      showItemInFolder: (filePath) => {
        revealed.push(filePath);
      },
      openExternal: async (url) => {
        externalUrls.push(url);
      },
    });

    // 1. Unsafe targets MUST refuse before any application lookup.
    for (const [label, candidate, expectedCode] of [
      [
        "traversal-md",
        `${nestedDir}/../notes/../../outside/secret.md`,
        "outside_root",
      ],
      ...(canLinkFiles
        ? ([["symlink-md", symlinkMd, "symlink_refused"]] as const)
        : []),
      ...(windows
        ? []
        : ([["chmod-exec-md", execMd, "executable_refused"]] as const)),
      ["bundle-segment-md", appMd, "executable_refused"],
      ["missing-md", join(nestedDir, "missing.md"), "not_found"],
      ["relative-md", "notes/plan.md", "invalid_path"],
    ] as const) {
      const res = await actions.openAttachment({
        kind: "file",
        path: candidate,
      });
      expect(res.ok, `${label} must refuse`).toBe(false);
      if (!res.ok) expect(res.code, label).toBe(expectedCode);
    }
    expect(openerAttempts).toHaveLength(0);
    expect(lookupCalls).toHaveLength(0);
    expect(bundleOpenCalls).toHaveLength(0);
    expect(systemOpened).toHaveLength(0);

    // 2. Non-Markdown files never query Obsidian and open with system default.
    expect(
      await actions.openAttachment({ kind: "file", path: pdfFile }),
    ).toEqual({ ok: true });
    expect(
      await actions.openAttachment({ kind: "file", path: txtFile }),
    ).toEqual({ ok: true });
    expect(openerAttempts).toHaveLength(0);
    expect(lookupCalls).toHaveLength(0);
    expect(systemOpened).toEqual([
      realpathSync(pdfFile),
      realpathSync(txtFile),
    ]);
    systemOpened.length = 0;

    // 3. Links ending in .md / .MD still open via openExternal (never Obsidian).
    expect(
      await actions.openAttachment({
        kind: "link",
        url: "https://example.com/notes.md",
      }),
    ).toEqual({ ok: true });
    expect(
      await actions.openAttachment({
        kind: "link",
        url: "https://example.com/README.MD",
      }),
    ).toEqual({ ok: true });
    expect(openerAttempts).toHaveLength(0);
    expect(lookupCalls).toHaveLength(0);
    expect(externalUrls).toEqual([
      "https://example.com/notes.md",
      "https://example.com/README.MD",
    ]);

    // 4. Finder Reveal always uses showItemInFolder (never Obsidian), including in-place outside Markdown.
    expect(
      await actions.revealAttachment({ kind: "file", path: mdLower }),
    ).toEqual({ ok: true });
    expect(
      await actions.revealAttachment({ kind: "file", path: mdUpper }),
    ).toEqual({ ok: true });
    expect(
      await actions.revealAttachment({ kind: "file", path: outsideMd }),
    ).toEqual({ ok: true });
    expect(openerAttempts).toHaveLength(0);
    expect(lookupCalls).toHaveLength(0);
    expect(revealed).toEqual([
      realpathSync(mdLower),
      realpathSync(mdUpper),
      realpathSync(outsideMd),
    ]);

    // 5. Eligible .md and .MD (including outside attachments) open in md.obsidian with exact canonical path when installed.
    expect(
      await actions.openAttachment({ kind: "file", path: mdLower }),
    ).toEqual({ ok: true });
    expect(
      await actions.openAttachment({ kind: "file", path: mdUpper }),
    ).toEqual({ ok: true });
    expect(
      await actions.openAttachment({ kind: "file", path: outsideMd }),
    ).toEqual({ ok: true });
    expect(lookupCalls).toEqual([
      OBSIDIAN_BUNDLE_ID,
      OBSIDIAN_BUNDLE_ID,
      OBSIDIAN_BUNDLE_ID,
    ]);
    expect(bundleOpenCalls).toEqual([
      {
        bundleId: OBSIDIAN_BUNDLE_ID,
        filePath: realpathSync(mdLower),
        appPath: "/Applications/Obsidian.app",
      },
      {
        bundleId: OBSIDIAN_BUNDLE_ID,
        filePath: realpathSync(mdUpper),
        appPath: "/Applications/Obsidian.app",
      },
      {
        bundleId: OBSIDIAN_BUNDLE_ID,
        filePath: realpathSync(outsideMd),
        appPath: "/Applications/Obsidian.app",
      },
    ]);
    expect(systemOpened).toHaveLength(0);

    // 6. Absent Obsidian falls back cleanly to system openPath.
    obsidianInstalled = false;
    bundleOpenCalls.length = 0;
    expect(
      await actions.openAttachment({ kind: "file", path: mdLower }),
    ).toEqual({ ok: true });
    expect(
      await actions.openAttachment({ kind: "file", path: outsideMd }),
    ).toEqual({ ok: true });
    expect(bundleOpenCalls).toHaveLength(0);
    expect(systemOpened).toEqual([
      realpathSync(mdLower),
      realpathSync(outsideMd),
    ]);

    // 7. stubOsShell (bundleOpener: undefined) records via openPath without Launch Services.
    const stubOpened: string[] = [];
    const stubActions = createDesktopShellActions({
      database: db,
      openPath: async (filePath) => {
        stubOpened.push(filePath);
        return "";
      },
      showItemInFolder: () => {},
      openExternal: async () => {},
    });
    expect(
      await stubActions.openAttachment({ kind: "file", path: mdLower }),
    ).toEqual({ ok: true });
    expect(stubOpened).toEqual([realpathSync(mdLower)]);
  } finally {
    scratch.remove();
  }
});

it("createMacLaunchServicesOpener invokes /usr/bin/open -b md.obsidian without shell and falls back on -10814 / non-darwin", async () => {
  const scratch = createScratchDirectory("elec-ls-opener-");
  try {
    const invocations: Array<{
      readonly file: string;
      readonly args: readonly string[];
    }> = [];
    const note = join(scratch.path, "attachments", "design.md");
    mkdirSync(join(scratch.path, "attachments"), {
      recursive: true,
      mode: 0o700,
    });
    writeFileSync(note, "# Design\n", { mode: 0o600 });

    const installedOpener = createMacLaunchServicesOpener({
      platform: "darwin",
      execFile: async (file, args) => {
        invocations.push({ file, args });
        return { stdout: "", stderr: "" };
      },
    });
    expect(
      await installedOpener.openWithBundleId(OBSIDIAN_BUNDLE_ID, note),
    ).toEqual({ kind: "opened" });
    expect(invocations).toEqual([
      { file: "/usr/bin/open", args: ["-b", OBSIDIAN_BUNDLE_ID, note] },
    ]);

    const missingOpener = createMacLaunchServicesOpener({
      platform: "darwin",
      execFile: async () => {
        throw Object.assign(new Error("Command failed"), {
          stderr:
            "Unable to find application named 'md.obsidian' (LSOpenURLsWithRole() failed with error -10814)",
        });
      },
    });
    expect(
      await missingOpener.openWithBundleId(OBSIDIAN_BUNDLE_ID, note),
    ).toEqual({ kind: "not_installed" });
    expect(
      isLaunchServicesBundleNotFound({ stderr: "kLSApplicationNotFoundErr" }),
    ).toBe(true);

    const linuxCalls: string[] = [];
    const nonDarwinOpener = createMacLaunchServicesOpener({
      platform: "linux",
      execFile: async (file) => {
        linuxCalls.push(file);
        return { stdout: "", stderr: "" };
      },
    });
    expect(
      await nonDarwinOpener.openWithBundleId(OBSIDIAN_BUNDLE_ID, note),
    ).toEqual({ kind: "not_installed" });
    expect(linuxCalls).toHaveLength(0);
  } finally {
    scratch.remove();
  }
});
