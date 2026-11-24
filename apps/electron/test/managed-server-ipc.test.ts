import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "@effect/vitest";
import { realHomeMessage } from "@todo/client-core";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { assetPolicy } from "../desktop/asset-policy.ts";
import { channels, type ManagedServerBridgeResult } from "../desktop/bridge.ts";
import { memoryCredentials } from "../desktop/credentials.ts";
import { desktopTransport } from "../desktop/endpoint.ts";
import {
  installBridge,
  validateManagedServerInstallInput,
} from "../desktop/ipc.ts";
import {
  createDesktopManagedServer,
  resolveManagedServerHome,
} from "../desktop/managed-server.ts";

it("prefers an absolute HOME override over fallbackHome for scratch packaged runs", () => {
  expect(
    resolveManagedServerHome({ HOME: "/scratch/user-home" }, "/fallback/user"),
  ).toBe("/scratch/user-home");
  expect(resolveManagedServerHome({}, "/fallback/user")).toBe("/fallback/user");
  expect(resolveManagedServerHome({ HOME: "" }, "/fallback/user")).toBe(
    "/fallback/user",
  );
  expect(
    resolveManagedServerHome({ HOME: "relative/home" }, "/fallback/user"),
  ).toBe("/fallback/user");
});

it("validates managed-server install payloads strictly", () => {
  expect(
    validateManagedServerInstallInput({
      database: "/scratch/data/todo.db",
      port: 4311,
    }),
  ).toEqual({
    ok: true,
    input: { database: "/scratch/data/todo.db", port: 4311 },
  });
  expect(
    validateManagedServerInstallInput({
      database: "/scratch/data/todo.db",
      port: 0,
    }),
  ).toEqual({
    ok: true,
    input: { database: "/scratch/data/todo.db", port: 0 },
  });

  for (const bad of [
    null,
    "str",
    [],
    { database: "relative.db", port: 4311 },
    { database: "/scratch/\0bad.db", port: 4311 },
    { database: "/scratch/d.db", port: 4310 },
    { database: "/scratch/d.db", port: 14310 },
    { database: "/scratch/d.db", port: -1 },
    { database: "/scratch/d.db", port: 70000 },
    { database: "/scratch/d.db", port: "4311" },
  ]) {
    expect(validateManagedServerInstallInput(bad).ok).toBe(false);
  }
});

it("wires the six managed-server IPC channels behind trusted-frame checks and surfaces real_home_refused cleanly", async () => {
  const scratch = createScratchDirectory("elec-ipc-");
  try {
    const bundled = join(scratch.path, "bundled", "todo-server");
    const appDir = join(scratch.path, "app");
    mkdirSync(join(scratch.path, "bundled"), { recursive: true, mode: 0o700 });
    mkdirSync(appDir, { recursive: true, mode: 0o700 });
    writeFileSync(bundled, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const entryFile = join(appDir, "index.html");
    writeFileSync(entryFile, "<!doctype html>");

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

    const realLink = join(scratch.path, "real-link");
    // Point scratch home at OS realHome via symlink so createDesktopManagedServer hits real_home_refused without touching realHome.
    const { userInfo } = await import("node:os");
    symlinkSync(userInfo().homedir, realLink);

    installBridge({
      contents,
      policy: assetPolicy(entry, () => "http://127.0.0.1:49999"),
      transport: desktopTransport(join(scratch.path, "t.db")),
      credentials: memoryCredentials(),
      copyText() {},
      setCompact() {},
      observe() {},
      managedServer: createDesktopManagedServer({
        home: realLink,
        bundled,
      }),
    });

    const trustedEvent = { sender: contents, senderFrame: mainFrame };
    const untrustedEvent = { sender: {}, senderFrame: mainFrame };

    for (const channel of [
      channels.serverStatus,
      channels.serverInstall,
      channels.serverUpdate,
      channels.serverRepair,
      channels.serverRestart,
      channels.serverUninstall,
    ]) {
      expect(handlers.has(channel)).toBe(true);
      await expect(
        handlers.get(channel)?.(untrustedEvent, undefined),
      ).rejects.toThrow("Todo bridge refused an untrusted frame.");
    }

    const statusResult = (await handlers.get(channels.serverStatus)?.(
      trustedEvent,
      undefined,
    )) as ManagedServerBridgeResult;
    expect(statusResult).toEqual({
      ok: false,
      code: "real_home_refused",
      message: realHomeMessage,
    });

    const invalidInstall = (await handlers.get(channels.serverInstall)?.(
      trustedEvent,
      { database: "rel.db", port: 4310 },
    )) as ManagedServerBridgeResult;
    expect(invalidInstall).toMatchObject({ ok: false, code: "invalid_args" });
  } finally {
    scratch.remove();
  }
});
