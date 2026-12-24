import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { CONTRACT_ID } from "../../../packages/contract/src/contract-id.ts";
import {
  buildActoolCompileArgs,
  buildAppCodesignArgs,
  buildDesktopManifest,
  buildDittoExtractArgs,
  buildDmgCreateArgs,
  buildInfoPlistUpdates,
  buildPackagedAppManifest,
  ELECTRON_ACTOOL_MIN_DEPLOYMENT_TARGET,
  ELECTRON_APP_NAME,
  ELECTRON_ASSETS_CAR_FILE,
  ELECTRON_BUNDLE_ID,
  ELECTRON_EXECUTABLE_NAME,
  ELECTRON_ICON_FILE,
  ELECTRON_ICON_NAME,
  ELECTRON_ICON_SOURCE_REL,
  ELECTRON_NOTIFICATION_ALERT_STYLE,
  ELECTRON_STOCK_ICON_FILE,
  ELECTRON_USERDATA_NAME,
  LAUNCH_AGENT_LABEL,
  LAUNCH_AGENT_TEMPLATE_NAME,
  parseElectronPackageArgs,
  renderLaunchAgentTemplate,
  resolveElectronRuntimeSource,
  verifyDesktopBundleLayout,
} from "../../../scripts/package-electron-lib.ts";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const SAMPLE_SHA = "0123456789abcdef0123456789abcdef01234567";
const MACHINE_PATH_PREFIX = ["", "Users", "example-user", ".todo"].join("/");
const REPO_ROOT = join(import.meta.dirname, "..", "..", "..");

function createSyntheticTodoApp(
  root: string,
  overrides: {
    readonly appName?: string;
    readonly omitExecutable?: boolean;
    readonly omitIcon?: boolean;
    readonly corruptIcon?: boolean;
    readonly omitAssetsCar?: boolean;
    readonly corruptAssetsCar?: boolean;
    readonly leaveStockIcon?: boolean;
    readonly plistOverrides?: Readonly<
      Partial<
        Record<
          | "CFBundleIconFile"
          | "CFBundleIconName"
          | "NSUserNotificationAlertStyle",
          string | null
        >
      >
    >;
    readonly addBunBuildLeftover?: boolean;
    readonly addForbiddenAppDir?: "src" | "test" | "node_modules";
    readonly injectMachinePathInLaunchAgent?: boolean;
  } = {},
): string {
  const appPath = join(root, ELECTRON_APP_NAME);
  const contents = join(appPath, "Contents");
  const macos = join(contents, "MacOS");
  const resources = join(contents, "Resources");
  const appDir = join(resources, "app");
  const binDir = join(resources, "bin");
  const launchDir = join(resources, "launchagent");

  mkdirSync(macos, { recursive: true, mode: 0o755 });
  mkdirSync(join(appDir, "dist", "desktop"), { recursive: true, mode: 0o755 });
  mkdirSync(join(appDir, "dist", "renderer"), { recursive: true, mode: 0o755 });
  mkdirSync(binDir, { recursive: true, mode: 0o755 });
  mkdirSync(launchDir, { recursive: true, mode: 0o755 });

  const plistPairs: Array<[string, string]> = [
    ["CFBundleExecutable", ELECTRON_EXECUTABLE_NAME],
  ];
  const iconFileVal =
    overrides.plistOverrides?.CFBundleIconFile === undefined
      ? ELECTRON_ICON_NAME
      : overrides.plistOverrides.CFBundleIconFile;
  const iconNameVal =
    overrides.plistOverrides?.CFBundleIconName === undefined
      ? ELECTRON_ICON_NAME
      : overrides.plistOverrides.CFBundleIconName;
  const alertStyleVal =
    overrides.plistOverrides?.NSUserNotificationAlertStyle === undefined
      ? ELECTRON_NOTIFICATION_ALERT_STYLE
      : overrides.plistOverrides.NSUserNotificationAlertStyle;
  if (iconFileVal !== null) plistPairs.push(["CFBundleIconFile", iconFileVal]);
  if (iconNameVal !== null) plistPairs.push(["CFBundleIconName", iconNameVal]);
  if (alertStyleVal !== null) {
    plistPairs.push(["NSUserNotificationAlertStyle", alertStyleVal]);
  }
  const plistEntries = plistPairs
    .map(([k, v]) => `<key>${k}</key><string>${v}</string>`)
    .join("");
  writeFileSync(
    join(contents, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${plistEntries}</dict></plist>\n`,
  );

  if (!overrides.omitExecutable) {
    const execPath = join(macos, ELECTRON_EXECUTABLE_NAME);
    writeFileSync(execPath, "#!/bin/sh\nexit 0\n");
    chmodSync(execPath, 0o755);
  }

  if (!overrides.omitIcon) {
    const iconBytes = overrides.corruptIcon
      ? Buffer.from("NOT_AN_ICNS_FILE")
      : readFileSync(
          join(REPO_ROOT, "apps", "electron", "packaging", ELECTRON_ICON_FILE),
        );
    writeFileSync(join(resources, ELECTRON_ICON_FILE), iconBytes);
  }
  if (!overrides.omitAssetsCar) {
    const carBytes = overrides.corruptAssetsCar
      ? Buffer.from("NOT_A_BOM_CAR")
      : Buffer.from("BOMStore\0\0\0\0");
    writeFileSync(join(resources, ELECTRON_ASSETS_CAR_FILE), carBytes);
  }
  if (overrides.leaveStockIcon) {
    writeFileSync(join(resources, ELECTRON_STOCK_ICON_FILE), "stock-icns");
  }

  const manifest = buildPackagedAppManifest({
    version: "0.1.0",
    buildId: SAMPLE_SHA,
    contractId: CONTRACT_ID,
  });
  writeFileSync(
    join(appDir, "package.json"),
    `${JSON.stringify(
      overrides.appName === undefined
        ? manifest
        : { ...manifest, name: overrides.appName },
      null,
      2,
    )}\n`,
  );
  writeFileSync(join(appDir, "dist", "desktop", "main.cjs"), "// main\n");
  writeFileSync(join(appDir, "dist", "desktop", "preload.cjs"), "// preload\n");
  writeFileSync(
    join(appDir, "dist", "renderer", "index.html"),
    "<!doctype html>",
  );

  if (overrides.addForbiddenAppDir !== undefined) {
    mkdirSync(join(appDir, overrides.addForbiddenAppDir), { recursive: true });
    writeFileSync(
      join(appDir, overrides.addForbiddenAppDir, "leaked.ts"),
      "export {};\n",
    );
  }

  for (const name of ["todo-server", "libtodo-sqlite3.dylib", "todo"]) {
    writeFileSync(join(binDir, name), "binary");
  }
  if (overrides.addBunBuildLeftover) {
    writeFileSync(join(binDir, ".deadbeef-0.bun-build"), "leftover");
  }

  const plistText = overrides.injectMachinePathInLaunchAgent
    ? renderLaunchAgentTemplate().replace(
        "__HOME__/.todo/server/todo-server",
        `${MACHINE_PATH_PREFIX}/server/todo-server`,
      )
    : renderLaunchAgentTemplate();
  writeFileSync(join(launchDir, LAUNCH_AGENT_TEMPLATE_NAME), plistText);

  return appPath;
}

describe("M7-5 Part B Electron packaging helpers (port-free)", () => {
  it.skipIf(process.platform === "win32")(
    "parses packaging CLI flags and rejects conflicting or unsafe options",
    () => {
      const defaults = parseElectronPackageArgs([], {
        arch: "arm64",
        defaultOutRoot: "/repo/dist/release",
      });
      expect(defaults).toEqual({
        outDir: "/repo/dist/release/todo-desktop-darwin-arm64",
        allowDirty: false,
        skipVerify: false,
      });

      const withDmgAndZip = parseElectronPackageArgs(
        [
          "--out",
          "/tmp/out-desktop",
          "--release-dir=/tmp/part-a",
          "--electron-zip",
          "/tmp/electron-v44.zip",
          "--dmg",
          "--build-id",
          SAMPLE_SHA,
          "--sign",
          "Developer ID Application: Test",
          "--allow-dirty",
          "--skip-verify",
        ],
        { arch: "arm64", defaultOutRoot: "/repo/dist/release" },
      );
      expect(withDmgAndZip).toEqual({
        outDir: "/tmp/out-desktop",
        releaseDir: "/tmp/part-a",
        electronZip: "/tmp/electron-v44.zip",
        dmgPath: "/tmp/out-desktop.dmg",
        buildId: SAMPLE_SHA,
        signIdentity: "Developer ID Application: Test",
        allowDirty: true,
        skipVerify: true,
      });

      expect(() =>
        parseElectronPackageArgs(["--out", "/"], {
          arch: "arm64",
          defaultOutRoot: "/repo/dist/release",
        }),
      ).toThrow(/Refusing/);

      expect(() =>
        parseElectronPackageArgs(
          [
            "--electron-app",
            "/tmp/Electron.app",
            "--electron-zip",
            "/tmp/e.zip",
          ],
          { arch: "arm64", defaultOutRoot: "/repo/dist/release" },
        ),
      ).toThrow(/not both/);

      expect(() =>
        parseElectronPackageArgs(["--build-id", "BAD!"], {
          arch: "arm64",
          defaultOutRoot: "/repo/dist/release",
        }),
      ).toThrow(/Invalid --build-id/);

      expect(() =>
        parseElectronPackageArgs(["--download-electron"], {
          arch: "arm64",
          defaultOutRoot: "/repo/dist/release",
        }),
      ).toThrow(/Unknown or malformed/);
    },
  );

  it.skipIf(process.platform === "win32")(
    "resolves offline Electron runtime via --electron-app, --electron-zip, ELECTRON_APP_PATH, or fails closed (Q4)",
    () => {
      const existingApps = new Set(["/opt/Electron.app", "/env/Electron.app"]);
      const existingZips = new Set(["/offline/electron.zip"]);
      const exists = (path: string) =>
        existingApps.has(path) || existingZips.has(path);
      const isDirectory = (path: string) => existingApps.has(path);

      expect(
        resolveElectronRuntimeSource({
          electronApp: "/opt/Electron.app",
          env: { ELECTRON_APP_PATH: "/env/Electron.app" },
          defaultElectronApp: "/repo/Electron.app",
          exists,
          isDirectory,
        }),
      ).toEqual({ kind: "app", path: "/opt/Electron.app" });

      expect(
        resolveElectronRuntimeSource({
          electronZip: "/offline/electron.zip",
          env: {},
          defaultElectronApp: "/repo/Electron.app",
          exists,
          isDirectory,
        }),
      ).toEqual({ kind: "zip", path: "/offline/electron.zip" });

      expect(
        resolveElectronRuntimeSource({
          env: { ELECTRON_APP_PATH: "/env/Electron.app" },
          defaultElectronApp: "/repo/Electron.app",
          exists,
          isDirectory,
        }),
      ).toEqual({ kind: "app", path: "/env/Electron.app" });

      expect(() =>
        resolveElectronRuntimeSource({
          env: {},
          defaultElectronApp: "/missing/Electron.app",
          exists: () => false,
          isDirectory: () => false,
        }),
      ).toThrow(/network downloads are disabled/);
    },
  );

  it("enforces todo-v2 userData isolation and Q2/Q3 Info.plist + codesign invariants", () => {
    const manifest = buildPackagedAppManifest({
      version: "0.1.0",
      buildId: SAMPLE_SHA,
      contractId: CONTRACT_ID,
    });
    expect(manifest.name).toBe(ELECTRON_USERDATA_NAME);
    expect(ELECTRON_USERDATA_NAME).toBe("todo-v2");
    expect(manifest.productName).toBe("Todo");
    expect(manifest.main).toBe("dist/desktop/main.cjs");

    const plistUpdates = buildInfoPlistUpdates({
      version: "0.1.0",
      buildId: SAMPLE_SHA,
      contractId: CONTRACT_ID,
    });
    const byKey = new Map(
      plistUpdates.map((entry) => [entry.key, entry.value]),
    );
    expect(byKey.get("CFBundleExecutable")).toBe(ELECTRON_EXECUTABLE_NAME);
    expect(ELECTRON_EXECUTABLE_NAME).toBe("Electron");
    expect(byKey.get("CFBundleIdentifier")).toBe(ELECTRON_BUNDLE_ID);
    expect(byKey.get("CFBundleDisplayName")).toBe("Todo");
    expect(byKey.get("CFBundleIconFile")).toBe(ELECTRON_ICON_NAME);
    expect(byKey.get("CFBundleIconName")).toBe(ELECTRON_ICON_NAME);
    expect(ELECTRON_ICON_NAME).toBe("Todo");
    expect(byKey.get("NSUserNotificationAlertStyle")).toBe("alert");
    // PlistBuddy reads a quote as the start of a quoted value.
    expect(byKey.get("NSLocalNetworkUsageDescription")).toMatch(
      /^Todo connects to a remote host [^'"]+$/u,
    );
    expect(ELECTRON_NOTIFICATION_ALERT_STYLE).toBe("alert");
    expect(byKey.get("TodoContractId")).toBe(CONTRACT_ID);

    expect(
      buildActoolCompileArgs({
        iconSourceDir: "/repo/design/icon/Todo.icon",
        resourcesDir: "/stage/Todo.app/Contents/Resources",
        partialInfoPlist: "/scratch/partial.plist",
      }),
    ).toEqual([
      "actool",
      "/repo/design/icon/Todo.icon",
      "--compile",
      "/stage/Todo.app/Contents/Resources",
      "--app-icon",
      "Todo",
      "--platform",
      "macosx",
      "--minimum-deployment-target",
      ELECTRON_ACTOOL_MIN_DEPLOYMENT_TARGET,
      "--output-partial-info-plist",
      "/scratch/partial.plist",
    ]);

    const adHocArgs = buildAppCodesignArgs("/tmp/Todo.app");
    expect(adHocArgs).toEqual(["--force", "--sign", "-", "/tmp/Todo.app"]);
    expect(adHocArgs).not.toContain("--deep");

    const devIdArgs = buildAppCodesignArgs("/tmp/Todo.app", {
      identity: "Developer ID Application: Example",
      entitlementsPath: "/repo/apps/electron/packaging/entitlements.mac.plist",
    });
    expect(devIdArgs).toEqual([
      "--force",
      "--options",
      "runtime",
      "--entitlements",
      "/repo/apps/electron/packaging/entitlements.mac.plist",
      "--sign",
      "Developer ID Application: Example",
      "/tmp/Todo.app",
    ]);
    expect(devIdArgs).not.toContain("--deep");
    expect(() =>
      buildAppCodesignArgs("/tmp/Todo.app", { identity: "   " }),
    ).toThrow(/non-empty/);

    expect(
      buildDittoExtractArgs("/offline/electron.zip", "/scratch/unzip"),
    ).toEqual(["-xk", "/offline/electron.zip", "/scratch/unzip"]);
    expect(buildDmgCreateArgs("/scratch/dmg", "/out/Todo.dmg")).toEqual([
      "create",
      "-volname",
      "Todo",
      "-srcfolder",
      "/scratch/dmg",
      "-ov",
      "-format",
      "UDZO",
      "/out/Todo.dmg",
    ]);
  });

  it.skipIf(process.platform === "win32")(
    "renders valid LaunchAgent plist templates, refuses live/lease ports, and validates checked-in assets",
    () => {
      const scratch = createScratchDirectory("elec-pkg-assets-");
      try {
        const plist = renderLaunchAgentTemplate();
        expect(plist).toContain(LAUNCH_AGENT_LABEL);
        expect(plist).toContain("__HOME__/.todo/server/todo-server");
        expect(plist).toContain("__HOME__/.todo/todo.db");
        expect(plist).toContain("<string>4311</string>");

        const tempPlist = join(scratch.path, LAUNCH_AGENT_TEMPLATE_NAME);
        writeFileSync(tempPlist, plist);
        execFileSync("/usr/bin/plutil", ["-lint", tempPlist], {
          stdio: "pipe",
        });

        const entitlementsPath = join(
          REPO_ROOT,
          "apps",
          "electron",
          "packaging",
          "entitlements.mac.plist",
        );
        execFileSync("/usr/bin/plutil", ["-lint", entitlementsPath], {
          stdio: "pipe",
        });
        const entitlementsText = readFileSync(entitlementsPath, "utf8");
        expect(entitlementsText).toContain("com.apple.security.cs.allow-jit");

        const icnsBytes = readFileSync(
          join(REPO_ROOT, "apps", "electron", "packaging", ELECTRON_ICON_FILE),
        );
        expect(icnsBytes.length).toBeGreaterThan(1024);
        expect(icnsBytes.subarray(0, 4).toString("ascii")).toBe("icns");

        expect(() => renderLaunchAgentTemplate({ port: 4310 })).toThrow(
          /forbidden/i,
        );
        expect(() => renderLaunchAgentTemplate({ port: 14310 })).toThrow(
          /forbidden/i,
        );
        expect(() =>
          renderLaunchAgentTemplate({ label: "com.todo.legacy" }),
        ).toThrow(/non-managed/);
      } finally {
        scratch.remove();
      }
    },
  );

  it("verifies synthetic Todo.app bundle layout and rejects broken Q1-Q3 or leaked artifacts", () => {
    const scratch = createScratchDirectory("elec-pkg-layout-");
    try {
      const validDir = join(scratch.path, "valid");
      const validApp = createSyntheticTodoApp(validDir);
      const checked = verifyDesktopBundleLayout(validApp, {
        expectedBuildId: SAMPLE_SHA,
        expectedContractId: CONTRACT_ID,
      });
      expect(checked.appManifest.name).toBe("todo-v2");

      expect(() =>
        verifyDesktopBundleLayout(
          createSyntheticTodoApp(join(scratch.path, "bad-q1"), {
            appName: "Todo",
          }),
        ),
      ).toThrow(/todo-v2/);

      expect(() =>
        verifyDesktopBundleLayout(
          createSyntheticTodoApp(join(scratch.path, "no-exec"), {
            omitExecutable: true,
          }),
        ),
      ).toThrow(/Contents\/MacOS\/Electron/);

      expect(() =>
        verifyDesktopBundleLayout(
          createSyntheticTodoApp(join(scratch.path, "bad-icns"), {
            corruptIcon: true,
          }),
        ),
      ).toThrow(/Invalid \.icns header/);

      expect(() =>
        verifyDesktopBundleLayout(
          createSyntheticTodoApp(join(scratch.path, "missing-car"), {
            omitAssetsCar: true,
          }),
        ),
      ).toThrow(/Assets\.car/);

      expect(() =>
        verifyDesktopBundleLayout(
          createSyntheticTodoApp(join(scratch.path, "bad-car"), {
            corruptAssetsCar: true,
          }),
        ),
      ).toThrow(/BOMStore/);

      expect(() =>
        verifyDesktopBundleLayout(
          createSyntheticTodoApp(join(scratch.path, "stock-icns"), {
            leaveStockIcon: true,
          }),
        ),
      ).toThrow(/electron\.icns/);

      expect(() =>
        verifyDesktopBundleLayout(
          createSyntheticTodoApp(join(scratch.path, "missing-alert-style"), {
            plistOverrides: { NSUserNotificationAlertStyle: null },
          }),
        ),
      ).toThrow(/NSUserNotificationAlertStyle/);

      expect(() =>
        verifyDesktopBundleLayout(
          createSyntheticTodoApp(join(scratch.path, "wrong-icon-name"), {
            plistOverrides: { CFBundleIconName: "Electron" },
          }),
        ),
      ).toThrow(/CFBundleIconName/);

      expect(() =>
        verifyDesktopBundleLayout(
          createSyntheticTodoApp(join(scratch.path, "wrong-icon-file"), {
            plistOverrides: { CFBundleIconFile: "Todo.icns" },
          }),
        ),
      ).toThrow(/CFBundleIconFile/);

      expect(() =>
        verifyDesktopBundleLayout(
          createSyntheticTodoApp(join(scratch.path, "bun-build"), {
            addBunBuildLeftover: true,
          }),
        ),
      ).toThrow(/\.bun-build/);

      expect(() =>
        verifyDesktopBundleLayout(
          createSyntheticTodoApp(join(scratch.path, "leaked-test"), {
            addForbiddenAppDir: "test",
          }),
        ),
      ).toThrow(/Contents\/Resources\/app\/test/);

      expect(() =>
        verifyDesktopBundleLayout(
          createSyntheticTodoApp(join(scratch.path, "leaked-path"), {
            injectMachinePathInLaunchAgent: true,
          }),
        ),
      ).toThrow(/Machine-specific path/);

      const manifest = buildDesktopManifest({
        version: "0.1.0",
        buildId: SAMPLE_SHA,
        gitCommit: SAMPLE_SHA,
        dirty: false,
        contractId: CONTRACT_ID,
        platform: "darwin",
        arch: "arm64",
        sqliteVersion: "3.54.1",
        sqliteSourceId: "source",
        signedIdentity: null,
        dmg: null,
        files: [
          { path: "b.txt", sha256: "b".repeat(64), bytes: 2, mode: "0644" },
          { path: "a.txt", sha256: "a".repeat(64), bytes: 1, mode: "0644" },
        ],
      });
      expect(manifest.files.map((f) => f.path)).toEqual(["a.txt", "b.txt"]);
      expect(manifest.userDataName).toBe("todo-v2");
      expect(manifest.executable).toBe("Electron");
    } finally {
      scratch.remove();
    }
  });

  it("passes /usr/bin/otool -L stdout rather than binary file paths into otool verifiers", () => {
    const entrypointSource = readFileSync(
      join(REPO_ROOT, "scripts", "package-electron.ts"),
      "utf8",
    );
    expect(entrypointSource).toContain(
      'runCmd("/usr/bin/otool", ["-L", dylib], repo)',
    );
    expect(entrypointSource).toContain(
      'runCmd("/usr/bin/otool", ["-L", srv], repo)',
    );
    expect(entrypointSource).toContain(
      'runCmd("/usr/bin/otool", ["-L", cli], repo)',
    );
    expect(entrypointSource).toContain("buildActoolCompileArgs");
    expect(entrypointSource).toContain("ELECTRON_STOCK_ICON_FILE");
    expect(entrypointSource).not.toMatch(
      /Developer ID Application:|@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/u,
    );
  });

  it.skipIf(process.platform === "win32")(
    "compiles design/icon/Todo.icon cleanly via xcrun actool into Assets.car + Todo.icns with valid partial plist",
    {
      timeout: 30_000,
    },
    () => {
      const scratch = createScratchDirectory("elec-actool-");
      try {
        const iconDir = join(REPO_ROOT, ELECTRON_ICON_SOURCE_REL);
        for (const rel of [
          "icon.json",
          "Assets/1-back-card.svg",
          "Assets/2-front-card.svg",
          "Assets/3-check 2.svg",
        ]) {
          const text = readFileSync(join(iconDir, rel), "utf8");
          expect(text, rel).not.toMatch(/\/Users\/|\/home\/|@/u);
        }

        const outResources = join(scratch.path, "Resources");
        const partialPlist = join(scratch.path, "partial.plist");
        mkdirSync(outResources, { recursive: true, mode: 0o755 });

        execFileSync(
          "/usr/bin/xcrun",
          [
            ...buildActoolCompileArgs({
              iconSourceDir: iconDir,
              resourcesDir: outResources,
              partialInfoPlist: partialPlist,
            }),
          ],
          { stdio: "pipe", timeout: 25_000 },
        );

        const carPath = join(outResources, ELECTRON_ASSETS_CAR_FILE);
        const icnsPath = join(outResources, ELECTRON_ICON_FILE);
        expect(existsSync(carPath)).toBe(true);
        expect(existsSync(icnsPath)).toBe(true);

        const carBytes = readFileSync(carPath);
        expect(carBytes.length).toBeGreaterThan(1024);
        expect(carBytes.subarray(0, 8).toString("ascii")).toBe("BOMStore");

        const icnsBytes = readFileSync(icnsPath);
        expect(icnsBytes.length).toBeGreaterThan(1024);
        expect(icnsBytes.subarray(0, 4).toString("ascii")).toBe("icns");

        execFileSync("/usr/bin/plutil", ["-lint", partialPlist], {
          stdio: "pipe",
        });
        const partialText = readFileSync(partialPlist, "utf8");
        expect(partialText).toContain("<key>CFBundleIconFile</key>");
        expect(partialText).toContain(`<string>${ELECTRON_ICON_NAME}</string>`);
        expect(partialText).toContain("<key>CFBundleIconName</key>");
      } finally {
        scratch.remove();
      }
    },
  );
});
