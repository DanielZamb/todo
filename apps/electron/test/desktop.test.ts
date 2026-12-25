import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { ClientFailure } from "@todo/client-core";
import { withScratch } from "../../../harness/src/scratch.ts";
import { isPrivate, linkFolder } from "../../../scripts/test-files.ts";
import { assetPolicy } from "../desktop/asset-policy.ts";
import {
  DESKTOP_CONTENT_SECURITY_POLICY,
  installBrowserPolicy,
} from "../desktop/browser-policy.ts";
import {
  encryptedCredentials,
  memoryCredentials,
} from "../desktop/credentials.ts";
import { mapProvisioningFailure } from "../desktop/endpoint.ts";
import { isTrustedAppFrame } from "../desktop/ipc.ts";
import { validateInitializeInput } from "../desktop/ipc-inputs.ts";
import { loadDesktopWindow } from "../desktop/window-load.ts";

describe("desktop boundaries", () => {
  it("refuses title-only WebContents, foreign main frames and same-URL subframes", () => {
    const entry = "file:///fixture/index.html";
    const mainFrame = { url: entry };
    const app = { mainFrame, title: "Todo" };
    const foreign = { mainFrame, title: "Todo" };
    const allows = (url: string) => url === entry;
    expect(
      isTrustedAppFrame(app, { sender: app, senderFrame: mainFrame }, allows),
    ).toBe(true);
    expect(
      isTrustedAppFrame(
        app,
        { sender: foreign, senderFrame: mainFrame },
        allows,
      ),
    ).toBe(false);
    expect(
      isTrustedAppFrame(
        app,
        { sender: app, senderFrame: { url: entry } },
        allows,
      ),
    ).toBe(false);
    expect(
      isTrustedAppFrame(app, { sender: app, senderFrame: null }, allows),
    ).toBe(false);
    mainFrame.url = "https://example.invalid/";
    expect(
      isTrustedAppFrame(app, { sender: app, senderFrame: mainFrame }, allows),
    ).toBe(false);
  });

  it("refuses outside files, symlink escapes, subframes and foreign network requests", async () => {
    await withScratch("e43-assets", async (root) => {
      const directory = join(root, "app");
      await mkdir(directory);
      const entry = pathToFileURL(join(directory, "index.html")).href;
      const asset = join(directory, "assets");
      const sibling = join(root, "assets");
      await mkdir(asset);
      await mkdir(sibling);
      const symlinkPath = join(directory, "escape");
      linkFolder(sibling, symlinkPath);
      const policy = assetPolicy(entry, () => "http://127.0.0.1:49157");
      expect(policy.allowRequest(entry, "mainFrame")).toBe(true);
      expect(policy.allowRequest(pathToFileURL(root).href, "image")).toBe(
        false,
      );
      expect(policy.allowRequest(pathToFileURL(asset).href, "image")).toBe(
        true,
      );
      expect(policy.allowRequest(pathToFileURL(sibling).href, "image")).toBe(
        false,
      );
      expect(
        policy.allowRequest(pathToFileURL(symlinkPath).href, "image"),
      ).toBe(false);
      expect(policy.allowRequest(entry, "subFrame")).toBe(false);
      expect(policy.allowRequest("http://127.0.0.1:49157/health", "xhr")).toBe(
        true,
      );
      expect(policy.allowRequest("http://127.0.0.1:49158/health", "xhr")).toBe(
        false,
      );
      expect(
        policy.allowRequest("http://127.0.0.1:49157/health", "mainFrame"),
      ).toBe(false);
      expect(policy.allowRequest("https://example.invalid/", "image")).toBe(
        false,
      );
    });
  });

  it("installBrowserPolicy denies external popups, blocks foreign navigation/redirects/webviews/downloads, and denies permissions", async () => {
    await withScratch("e43-browser-policy", async (root) => {
      const directory = join(root, "app");
      await mkdir(directory);
      const entry = pathToFileURL(join(directory, "index.html")).href;
      const policy = assetPolicy(entry, () => "http://127.0.0.1:49157");

      const contentHandlers = new Map<string, (...args: unknown[]) => void>();
      const sessionHandlers = new Map<string, (...args: unknown[]) => void>();
      let windowOpenHandler:
        | ((details: { url: string }) => unknown)
        | undefined;
      let beforeRequestHandler:
        | ((
            details: { url: string; resourceType: string },
            callback: (res: { cancel: boolean }) => void,
          ) => void)
        | undefined;
      let permCheck: (() => boolean) | undefined;
      let permRequest:
        | ((
            page: unknown,
            permission: string,
            reply: (granted: boolean) => void,
          ) => void)
        | undefined;

      const fakeContents = {
        on(event: string, fn: (...args: unknown[]) => void) {
          contentHandlers.set(event, fn);
          return fakeContents;
        },
        setWindowOpenHandler(fn: (details: { url: string }) => unknown) {
          windowOpenHandler = fn;
        },
        session: {
          on(event: string, fn: (...args: unknown[]) => void) {
            sessionHandlers.set(event, fn);
          },
          setPermissionCheckHandler(fn: () => boolean) {
            permCheck = fn;
          },
          setPermissionRequestHandler(
            fn: (
              page: unknown,
              permission: string,
              reply: (granted: boolean) => void,
            ) => void,
          ) {
            permRequest = fn;
          },
          webRequest: {
            onBeforeRequest(
              fn: (
                details: { url: string; resourceType: string },
                callback: (res: { cancel: boolean }) => void,
              ) => void,
            ) {
              beforeRequestHandler = fn;
            },
          },
        },
      };

      const decisions: Array<{ kind: string; resource: string }> = [];
      installBrowserPolicy(fakeContents as never, policy, (d) =>
        decisions.push(d),
      );

      expect(windowOpenHandler?.({ url: "https://example.invalid/" })).toEqual({
        action: "deny",
      });

      let prevented = 0;
      const navEvent = (url: string, isMainFrame = true) => ({
        url,
        isMainFrame,
        preventDefault() {
          prevented++;
        },
      });
      contentHandlers.get("will-frame-navigate")?.(navEvent(entry, true));
      expect(prevented).toBe(0);
      contentHandlers.get("will-frame-navigate")?.(
        navEvent("https://example.invalid/", true),
      );
      expect(prevented).toBe(1);
      contentHandlers.get("will-frame-navigate")?.(navEvent(entry, false));
      expect(prevented).toBe(2);

      contentHandlers.get("will-redirect")?.(navEvent(entry, true));
      expect(prevented).toBe(2);
      contentHandlers.get("will-redirect")?.(
        navEvent("https://example.invalid/", true),
      );
      expect(prevented).toBe(3);

      contentHandlers.get("will-attach-webview")?.({
        preventDefault: () => {
          prevented++;
        },
      });
      sessionHandlers.get("will-download")?.({
        preventDefault: () => {
          prevented++;
        },
      });
      expect(prevented).toBe(5);

      const reqResults: boolean[] = [];
      beforeRequestHandler?.({ url: entry, resourceType: "mainFrame" }, (r) =>
        reqResults.push(r.cancel),
      );
      beforeRequestHandler?.(
        { url: "https://example.invalid/", resourceType: "image" },
        (r) => reqResults.push(r.cancel),
      );
      expect(reqResults).toEqual([false, true]);

      expect(permCheck?.()).toBe(false);
      let granted: boolean | undefined;
      permRequest?.({}, "notifications", (ok) => {
        granted = ok;
      });
      expect(granted).toBe(false);

      expect(decisions).toEqual([
        { kind: "blocked", resource: "popup" },
        { kind: "allowed", resource: "navigation" },
        { kind: "blocked", resource: "navigation" },
        { kind: "blocked", resource: "navigation" },
        { kind: "allowed", resource: "redirect" },
        { kind: "blocked", resource: "redirect" },
        { kind: "blocked", resource: "webview" },
        { kind: "blocked", resource: "download" },
        { kind: "allowed", resource: "mainFrame" },
        { kind: "blocked", resource: "image" },
      ]);
    });
  });

  it("allows devtools:// requests without overwriting DevTools CSP headers while keeping entryPage and external guards intact", async () => {
    await withScratch("e43-devtools-policy", async (root) => {
      const directory = join(root, "app");
      await mkdir(directory);
      const entry = pathToFileURL(join(directory, "index.html")).href;
      const policy = assetPolicy(entry, () => "http://127.0.0.1:49157");

      // DevTools URLs are allowed as webRequest subresources/frames, never as app entryPage or webSocket.
      expect(
        policy.allowRequest(
          "devtools://devtools/bundled/devtools_app.html",
          "mainFrame",
        ),
      ).toBe(true);
      expect(
        policy.allowRequest(
          "devtools://devtools/bundled/entrypoints/devtools_app/devtools_app.js",
          "script",
        ),
      ).toBe(true);
      expect(
        policy.allowRequest(
          "devtools://devtools/bundled/devtools_app.css",
          "stylesheet",
        ),
      ).toBe(true);
      expect(
        policy.allowRequest(
          "devtools://devtools/bundled/frame.html",
          "subFrame",
        ),
      ).toBe(true);
      expect(
        policy.allowRequest("devtools://devtools/bundled/ws", "webSocket"),
      ).toBe(false);
      expect(policy.allowRequest("devtools://", "mainFrame")).toBe(false);
      expect(policy.allowRequest("devtools:alert(1)", "script")).toBe(false);
      expect(
        policy.entryPage("devtools://devtools/bundled/devtools_app.html"),
      ).toBe(false);
      expect(policy.allowRequest(entry, "subFrame")).toBe(false);
      expect(policy.allowRequest("https://example.invalid/", "script")).toBe(
        false,
      );

      const contentHandlers = new Map<string, (...args: unknown[]) => void>();
      let beforeRequestHandler:
        | ((
            details: { url: string; resourceType: string },
            callback: (res: { cancel: boolean }) => void,
          ) => void)
        | undefined;
      let headersReceivedHandler:
        | ((
            details: {
              url?: string;
              resourceType: string;
              responseHeaders?: Record<string, string[]>;
            },
            callback: (res: {
              responseHeaders?: Record<string, string[]>;
            }) => void,
          ) => void)
        | undefined;

      const fakeContents = {
        on(event: string, fn: (...args: unknown[]) => void) {
          contentHandlers.set(event, fn);
          return fakeContents;
        },
        setWindowOpenHandler() {},
        session: {
          on() {},
          setPermissionCheckHandler() {},
          setPermissionRequestHandler() {},
          webRequest: {
            onBeforeRequest(
              fn: (
                details: { url: string; resourceType: string },
                callback: (res: { cancel: boolean }) => void,
              ) => void,
            ) {
              beforeRequestHandler = fn;
            },
            onHeadersReceived(
              fn: (
                details: {
                  url?: string;
                  resourceType: string;
                  responseHeaders?: Record<string, string[]>;
                },
                callback: (res: {
                  responseHeaders?: Record<string, string[]>;
                }) => void,
              ) => void,
            ) {
              headersReceivedHandler = fn;
            },
          },
        },
      };

      const decisions: Array<{ kind: string; resource: string }> = [];
      installBrowserPolicy(fakeContents as never, policy, (d) =>
        decisions.push(d),
      );

      const reqResults: boolean[] = [];
      beforeRequestHandler?.(
        {
          url: "devtools://devtools/bundled/devtools_app.html",
          resourceType: "mainFrame",
        },
        (r) => reqResults.push(r.cancel),
      );
      beforeRequestHandler?.(
        {
          url: "devtools://devtools/bundled/devtools_app.js",
          resourceType: "script",
        },
        (r) => reqResults.push(r.cancel),
      );
      beforeRequestHandler?.(
        { url: "https://example.invalid/evil.js", resourceType: "script" },
        (r) => reqResults.push(r.cancel),
      );
      expect(reqResults).toEqual([false, false, true]);

      let devToolsHeadersRes:
        | { responseHeaders?: Record<string, string[]> }
        | undefined;
      headersReceivedHandler?.(
        {
          url: "devtools://devtools/bundled/devtools_app.html",
          resourceType: "mainFrame",
          responseHeaders: { "Content-Security-Policy": ["script-src 'self'"] },
        },
        (res) => {
          devToolsHeadersRes = res;
        },
      );
      expect(devToolsHeadersRes).toEqual({});

      let appHeadersRes:
        | { responseHeaders?: Record<string, string[]> }
        | undefined;
      headersReceivedHandler?.(
        {
          url: entry,
          resourceType: "mainFrame",
          responseHeaders: { "X-App": ["1"] },
        },
        (res) => {
          appHeadersRes = res;
        },
      );
      expect(appHeadersRes).toEqual({
        responseHeaders: {
          "X-App": ["1"],
          "Content-Security-Policy": [DESKTOP_CONTENT_SECURITY_POLICY],
        },
      });

      let fallbackHeadersRes:
        | { responseHeaders?: Record<string, string[]> }
        | undefined;
      headersReceivedHandler?.(
        {
          resourceType: "mainFrame",
          responseHeaders: { "X-Fallback": ["1"] },
        },
        (res) => {
          fallbackHeadersRes = res;
        },
      );
      expect(fallbackHeadersRes).toEqual({
        responseHeaders: {
          "X-Fallback": ["1"],
          "Content-Security-Policy": [DESKTOP_CONTENT_SECURITY_POLICY],
        },
      });

      let prevented = 0;
      const navEvent = (url: string, isMainFrame = true) => ({
        url,
        isMainFrame,
        preventDefault() {
          prevented++;
        },
      });
      contentHandlers.get("will-frame-navigate")?.(
        navEvent("devtools://devtools/bundled/devtools_app.html", true),
      );
      contentHandlers.get("will-redirect")?.(
        navEvent("devtools://devtools/bundled/devtools_app.html", true),
      );
      expect(prevented).toBe(2);

      expect(decisions).toEqual([
        { kind: "allowed", resource: "mainFrame" },
        { kind: "allowed", resource: "script" },
        { kind: "blocked", resource: "script" },
        { kind: "blocked", resource: "navigation" },
        { kind: "blocked", resource: "redirect" },
      ]);
    });
  });

  it("settles a valid early window close while its load is still pending", async () => {
    const loading = Promise.withResolvers<void>();
    const closing = Promise.withResolvers<void>();
    const opened = loadDesktopWindow({
      load: () => loading.promise,
      closed: closing.promise,
    });
    closing.resolve();
    setImmediate(() => loading.resolve());
    await expect(opened).resolves.toBe("closed");
  });

  it("surfaces a load failure when the window has not been closed", async () => {
    const failure = new Error("controlled renderer load failure");
    const closed = Promise.withResolvers<void>();
    await expect(
      loadDesktopWindow({
        load: () => Promise.reject(failure),
        closed: closed.promise,
      }),
    ).rejects.toBe(failure);
  });

  it("validates provisioning.initialize IPC inputs and maps provisioning failures without leaking secrets", () => {
    expect(validateInitializeInput(null)).toMatchObject({
      ok: false,
      code: "invalid_request",
    });
    expect(validateInitializeInput({ profile: 123 })).toMatchObject({
      ok: false,
      code: "invalid_profile",
    });
    expect(validateInitializeInput({ profile: "   " })).toMatchObject({
      ok: false,
      code: "invalid_profile",
    });
    expect(validateInitializeInput({ profile: "a".repeat(201) })).toMatchObject(
      {
        ok: false,
        code: "invalid_profile",
      },
    );
    expect(
      validateInitializeInput({ profile: "Work", passphrase: "short" }),
    ).toMatchObject({
      ok: false,
      code: "invalid_passphrase",
    });
    expect(
      validateInitializeInput({
        profile: "Work",
        passphrase: "x".repeat(1025),
      }),
    ).toMatchObject({
      ok: false,
      code: "invalid_passphrase",
    });
    expect(validateInitializeInput({ profile: "  Personal  " })).toEqual({
      ok: true,
      input: { profile: "Personal" },
    });
    expect(
      validateInitializeInput({
        profile: "Work",
        passphrase: "correct-horse-battery",
      }),
    ).toEqual({
      ok: true,
      input: { profile: "Work", passphrase: "correct-horse-battery" },
    });

    expect(
      mapProvisioningFailure(
        new ClientFailure({ code: "auth_required", exitCode: 3 }, "raw secret"),
        true,
      ),
    ).toMatchObject({ ok: false, code: "auth_rejected" });
    expect(
      mapProvisioningFailure(
        new ClientFailure({ code: "server_required", exitCode: 1 }, "Down"),
        false,
      ),
    ).toMatchObject({ ok: false, code: "server_required" });
  });
});

describe("credential adapters", () => {
  it("holds one credential in private memory and clears it", () => {
    const a = memoryCredentials();
    const b = memoryCredentials();
    a.store("first");
    expect(b.read()).toBeNull();
    a.store("second");
    expect(a.read()).toBe("second");
    a.clear();
    expect(a.read()).toBeNull();
  });

  it("stores only ciphertext privately and preserves it when encryption fails", async () => {
    await withScratch("e43-credential", async (root) => {
      const path = join(root, "credential");
      let available = true;
      let fail = false;
      const ciphertext = Buffer.from([12, 34, 56, 78]);
      const crypto = {
        isEncryptionAvailable: () => available,
        encryptString(value: string) {
          if (fail) throw new Error("controlled encryption failure");
          expect(value).toBe("scratch credential");
          return ciphertext;
        },
        decryptString(value: Buffer) {
          expect(value).toEqual(ciphertext);
          return "scratch credential";
        },
      };
      const credentials = encryptedCredentials(path, crypto);
      expect(credentials.read()).toBeNull();
      credentials.store("scratch credential");
      expect(await readFile(path)).toEqual(ciphertext);
      expect(isPrivate(path)).toBe(true);
      expect(encryptedCredentials(path, crypto).read()).toBe(
        "scratch credential",
      );
      fail = true;
      expect(() => credentials.store("unsaved")).toThrow(
        "controlled encryption failure",
      );
      expect(await readFile(path)).toEqual(ciphertext);
      available = false;
      expect(() => credentials.read()).toThrow(
        "Todo credential encryption is unavailable.",
      );
      credentials.clear();
      expect(credentials.read()).toBeNull();
    });
  });
});
