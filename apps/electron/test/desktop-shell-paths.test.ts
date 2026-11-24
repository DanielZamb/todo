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
import { assetPolicy } from "../desktop/asset-policy.ts";
import { channels, type DesktopShellActionResult } from "../desktop/bridge.ts";
import { memoryCredentials } from "../desktop/credentials.ts";
import {
  createDesktopShellActions,
  isHeadlessOrTestShellEnv,
  REFUSED_EXECUTABLE_EXTENSIONS,
  validateExternalLinkUrl,
} from "../desktop/desktop-shell-paths.ts";
import { desktopTransport } from "../desktop/endpoint.ts";
import {
  installBridge,
  validateAttachmentOpenInput,
  validateAttachmentRevealInput,
  validateSnapshotRevealInput,
} from "../desktop/ipc.ts";

const SNAPSHOT_UUID = "11111111-1111-4111-8111-111111111111";
const OTHER_UUID = "22222222-2222-4222-8222-222222222222";

it("contains Attachment open/reveal strictly inside canonical <dbDir>/attachments and refuses symlinks, traversals, executables, and bundles", async () => {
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
    symlinkSync(outsideFile, leafSymlink);
    const dirSymlink = join(attachmentsRoot, "dir-escape");
    symlinkSync(externalDir, dirSymlink);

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

    openPathErr = "Application could not open file";
    const failedOpen = await actions.openAttachment({
      kind: "file",
      path: validNote,
    });
    expect(failedOpen).toMatchObject({ ok: false, code: "failed" });
    openPathErr = "";

    const rawTraversal = `${nestedDir}/../notes.txt`;
    const escapedTraversal = join(
      nestedDir,
      "..",
      "..",
      "..",
      "outside",
      "secret.txt",
    );
    for (const [label, path, expectedCode] of [
      ["sibling-prefix", siblingFile, "outside_root"],
      ["outside-root", outsideFile, "outside_root"],
      ["raw-traversal", rawTraversal, "outside_root"],
      ["escaped-traversal", escapedTraversal, "outside_root"],
      ["leaf-symlink", leafSymlink, "symlink_refused"],
      ["dir-symlink", join(dirSymlink, "secret.txt"), "symlink_refused"],
      ["missing-file", join(nestedDir, "missing.txt"), "not_found"],
      ["chmod-exec", execScript, "executable_refused"],
      ["bundle-segment", nestedInBundle, "executable_refused"],
    ] as const) {
      const res = await actions.openAttachment({ kind: "file", path });
      expect(res.ok, `${label} must fail`).toBe(false);
      if (!res.ok) expect(res.code, label).toBe(expectedCode);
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
    symlinkSync(externalDir, join(symlinkRoot, "attachments"));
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
