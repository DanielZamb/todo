import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "@effect/vitest";
import { realHomeDatabaseMessage } from "@todo/client-core";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { assetPolicy } from "../desktop/asset-policy.ts";
import { channels, type ManagedServerBridgeResult } from "../desktop/bridge.ts";
import { memoryCredentials } from "../desktop/credentials.ts";
import { desktopTransport } from "../desktop/endpoint.ts";
import { installBridge } from "../desktop/ipc.ts";
import { validateManagedServerInstallInput } from "../desktop/ipc-inputs.ts";
import {
  createDesktopManagedServer,
  mapManagedServerError,
  resolveManagedServerHome,
} from "../desktop/managed-server.ts";
import { resolveAccountHome } from "../desktop/managed-server-ports.ts";

const windows = process.platform === "win32";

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

    const scratchHome = join(scratch.path, "home");
    mkdirSync(scratchHome, { recursive: true, mode: 0o700 });
    const realLink = join(scratch.path, "real-link");
    // Construct legacy database symlinks against resolveAccountHome() while keeping managed-server home strictly in scratchHome.
    if (!windows) symlinkSync(resolveAccountHome(), realLink);

    installBridge({
      contents,
      policy: assetPolicy(entry, () => "http://127.0.0.1:49999"),
      transport: desktopTransport(join(scratch.path, "t.db")),
      credentials: memoryCredentials(),
      copyText() {},
      setCompact() {},
      observe() {},
      managedServer: createDesktopManagedServer({
        home: scratchHome,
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

    for (const legacyDb of [
      join(realLink, ".todo-cli", "todo.db"),
      join(realLink, "Library", "Application Support", "Todo", "todo.db"),
    ]) {
      const legacyResult = (await handlers.get(channels.serverInstall)?.(
        trustedEvent,
        { database: legacyDb, port: 4311 },
      )) as ManagedServerBridgeResult;
      // Windows has no managed server, so nothing gets as far as the path there.
      expect(legacyResult, legacyDb).toEqual(
        windows
          ? {
              ok: false,
              code: "managed_server_refused",
              message: expect.stringContaining("needs macOS"),
            }
          : {
              ok: false,
              code: "real_home_refused",
              message: realHomeDatabaseMessage,
            },
      );
    }

    const invalidInstall = (await handlers.get(channels.serverInstall)?.(
      trustedEvent,
      { database: "rel.db", port: 4310 },
    )) as ManagedServerBridgeResult;
    expect(invalidInstall).toMatchObject({ ok: false, code: "invalid_args" });
  } finally {
    scratch.remove();
  }
});

it("maps raw ENOENT, EACCES, and path-leaking server errors to path-free product copy while preserving clean failures", () => {
  const enoentErr = Object.assign(
    new Error(
      "spawn /scratch/App.app/Contents/Resources/bin/todo-server ENOENT",
    ),
    { code: "ENOENT" },
  );
  const enoentMapped = mapManagedServerError(enoentErr);
  expect(enoentMapped).toEqual({
    ok: false,
    code: "managed_server_failed",
    message:
      "The bundled local server is not available in this desktop build. Reinstall Todo or configure a Server URL above.",
  });
  expect(enoentMapped.message).not.toMatch(/ENOENT|\/Contents\/|spawn/u);

  const eaccesErr = Object.assign(
    new Error("spawn /opt/todo/bin/todo-server EACCES"),
    { code: "EACCES" },
  );
  const eaccesMapped = mapManagedServerError(eaccesErr);
  expect(eaccesMapped).toEqual({
    ok: false,
    code: "managed_server_failed",
    message:
      "Todo does not have permission to run the bundled local server. Check app permissions or configure a Server URL above.",
  });
  expect(eaccesMapped.message).not.toMatch(/EACCES|\/opt\/|spawn/u);

  const pathErr = new Error(
    "launchd failed at /scratch/user-home/Library/LaunchAgents/com.todo.server.plist (ECONNREFUSED)",
  );
  const pathMapped = mapManagedServerError(pathErr);
  expect(pathMapped).toEqual({
    ok: false,
    code: "managed_server_failed",
    message:
      "Could not reach the managed local server. Try refreshing or check your Server URL above.",
  });
  expect(pathMapped.message).not.toMatch(/ECONNREFUSED|\/scratch\//u);

  expect(
    mapManagedServerError(new Error("Server repair failed (1): no")),
  ).toEqual({
    ok: false,
    code: "managed_server_failed",
    message: "Server repair failed (1): no",
  });
});

// Windows has no managed server to guard, and its account folder follows USERPROFILE.
it.skipIf(process.platform === "win32")(
  "keeps realHome distinct from scratch HOME even when HOME is overridden at Bun startup",
  () => {
    const scratch = createScratchDirectory("elec-real-home-");
    try {
      const portsModule = join(
        import.meta.dirname,
        "..",
        "desktop",
        "managed-server-ports.ts",
      );
      const out = execFileSync(
        "bun",
        [
          "-e",
          `import { nodeManagedServerPorts, resolveAccountHome } from ${JSON.stringify(portsModule)}; const home = process.env.HOME ?? ""; const ports = nodeManagedServerPorts({ home, bundled: home + "/todo-server" }); console.log(JSON.stringify({ direct: resolveAccountHome(), port: ports.realHome() }));`,
        ],
        {
          env: {
            ...process.env,
            HOME: scratch.path,
            USERPROFILE: scratch.path,
          },
          encoding: "utf8",
        },
      ).trim();
      const parsed = JSON.parse(out) as { direct: string; port: string };
      const expectedReal = realpathSync(resolveAccountHome());
      expect(realpathSync(parsed.direct)).toBe(expectedReal);
      expect(realpathSync(parsed.port)).toBe(expectedReal);
      expect(realpathSync(parsed.port)).not.toBe(realpathSync(scratch.path));
    } finally {
      scratch.remove();
    }
  },
);
