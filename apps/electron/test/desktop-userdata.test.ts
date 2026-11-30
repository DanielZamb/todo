import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { vi } from "vitest";
import { ELECTRON_USERDATA_NAME as PACKAGED_USERDATA_NAME } from "../../../scripts/package-electron-lib.ts";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { encryptedCredentials } from "../desktop/credentials.ts";
import {
  createDesktopStateStore,
  DESKTOP_STATE_FILE,
} from "../desktop/desktop-state.ts";
import {
  DIAGNOSTICS_WINDOW_BOUNDS_FILE,
  saveDiagnosticsBounds,
} from "../desktop/diagnostics-window.ts";
import {
  configureDesktopUserData,
  ELECTRON_USERDATA_NAME,
  resolveDesktopUserDataPath,
  TODO_ELECTRON_USER_DATA_DIR_ENV,
} from "../desktop/main.ts";
import {
  SETTINGS_WINDOW_BOUNDS_FILE,
  saveSettingsBounds,
} from "../desktop/settings-window.ts";

vi.mock("electron", () => ({
  app: {},
  BrowserWindow: class {},
  clipboard: {},
  dialog: {},
  Menu: {},
  Notification: class {},
  nativeImage: { createEmpty: () => ({}) },
  safeStorage: {},
  screen: {},
  shell: {},
  Tray: class {},
}));

describe("Bug #5 desktop userData resolution and isolation", () => {
  it("matches packaged ELECTRON_USERDATA_NAME ('Todo-Next') and resolves non-scratch userData under appData", () => {
    expect(ELECTRON_USERDATA_NAME).toBe("Todo-Next");
    expect(ELECTRON_USERDATA_NAME).toBe(PACKAGED_USERDATA_NAME);

    const scratch = createScratchDirectory("elec-userdata-");
    try {
      const appData = join(scratch.path, "Application Support");
      expect(
        resolveDesktopUserDataPath({
          scratch: false,
          appDataPath: appData,
          argv: ["Todo"],
          env: {},
        }),
      ).toBe(join(appData, "Todo-Next"));

      expect(
        resolveDesktopUserDataPath({
          scratch: false,
          appDataPath: appData,
          argv: ["Todo"],
          env: {},
          userDataName: "Todo",
        }),
      ).toBe(join(appData, "Todo"));
    } finally {
      scratch.remove();
    }
  });

  it("defers to --scratch, explicit --user-data-dir flags, and explicit cutover env overrides", () => {
    const scratch = createScratchDirectory("elec-userdata-flags-");
    try {
      const appData = join(scratch.path, "Application Support");
      const customDir = join(scratch.path, "custom-user-data");
      const envDir = join(scratch.path, "cutover-user-data");

      expect(
        resolveDesktopUserDataPath({
          scratch: true,
          appDataPath: appData,
          argv: ["Todo", "--scratch"],
          env: {},
        }),
      ).toBeUndefined();

      expect(
        resolveDesktopUserDataPath({
          scratch: false,
          appDataPath: appData,
          argv: ["Todo", `--user-data-dir=${customDir}`],
          env: {},
        }),
      ).toBeUndefined();

      expect(
        resolveDesktopUserDataPath({
          scratch: false,
          appDataPath: appData,
          argv: ["Todo", "--user-data-dir", customDir],
          env: {},
        }),
      ).toBeUndefined();

      expect(
        resolveDesktopUserDataPath({
          scratch: false,
          appDataPath: appData,
          argv: ["Todo"],
          env: {},
          hasUserDataDirSwitch: true,
        }),
      ).toBeUndefined();

      expect(
        resolveDesktopUserDataPath({
          scratch: false,
          appDataPath: appData,
          argv: ["Todo"],
          env: { [TODO_ELECTRON_USER_DATA_DIR_ENV]: envDir },
        }),
      ).toBe(resolve(envDir));

      expect(() =>
        resolveDesktopUserDataPath({
          scratch: false,
          appDataPath: appData,
          argv: ["Todo"],
          env: { [TODO_ELECTRON_USER_DATA_DIR_ENV]: "relative/user-data" },
        }),
      ).toThrow(/must be absolute/);
    } finally {
      scratch.remove();
    }
  });

  it("applies userData via configureDesktopUserData before whenReady in main.ts and persists state, bounds, and credentials inside Todo-Next", () => {
    const scratch = createScratchDirectory("elec-userdata-persist-");
    try {
      const appData = join(scratch.path, "Application Support");
      const legacyDir = join(appData, "Todo");
      mkdirSync(legacyDir, { recursive: true, mode: 0o700 });

      let currentUserData = legacyDir;
      const setCalls: Array<{ name: string; value: string }> = [];
      const fakeApp = {
        getPath: (name: "appData") => {
          expect(name).toBe("appData");
          return appData;
        },
        setPath: (name: "userData", value: string) => {
          setCalls.push({ name, value });
          currentUserData = value;
        },
        commandLine: {
          hasSwitch: () => false,
        },
      };

      const configured = configureDesktopUserData(fakeApp, {
        scratch: false,
        argv: ["Electron", "dist/desktop/main.cjs"],
        env: {},
      });
      expect(configured).toBe(join(appData, "Todo-Next"));
      expect(setCalls).toEqual([
        { name: "userData", value: join(appData, "Todo-Next") },
      ]);
      expect(currentUserData).toBe(join(appData, "Todo-Next"));

      // Scratch and --user-data-dir must never invoke app.setPath("userData", ...).
      setCalls.length = 0;
      expect(
        configureDesktopUserData(fakeApp, {
          scratch: true,
          argv: ["Electron", "--scratch"],
          env: {},
        }),
      ).toBeUndefined();
      expect(
        configureDesktopUserData(
          {
            ...fakeApp,
            commandLine: { hasSwitch: (sw) => sw === "user-data-dir" },
          },
          { scratch: false, argv: ["Electron"], env: {} },
        ),
      ).toBeUndefined();
      expect(setCalls).toEqual([]);

      // Verify state.json, window bounds, and credential-<sha256> persist in Todo-Next, never legacy Todo.
      mkdirSync(currentUserData, { recursive: true, mode: 0o700 });
      const stateStore = createDesktopStateStore({
        userData: currentUserData,
        scratch: false,
      });
      stateStore.setQuickAddDraft("work", "Verify Todo-Next userData path");
      saveSettingsBounds(join(currentUserData, SETTINGS_WINDOW_BOUNDS_FILE), {
        width: 880,
        height: 680,
        x: 20,
        y: 30,
      });
      saveDiagnosticsBounds(
        join(currentUserData, DIAGNOSTICS_WINDOW_BOUNDS_FILE),
        { width: 960, height: 720, x: 40, y: 50 },
      );
      const dbPath = join(scratch.path, "todo.db");
      writeFileSync(dbPath, "");
      const databaseKey = createHash("sha256")
        .update(resolve(dbPath))
        .digest("hex");
      const credPath = join(currentUserData, `credential-${databaseKey}`);
      const creds = encryptedCredentials(credPath, {
        isEncryptionAvailable: () => true,
        encryptString: (v) => Buffer.from(v, "utf8"),
        decryptString: (b) => b.toString("utf8"),
      });
      creds.store("tok_test_userdata");

      expect(existsSync(join(currentUserData, DESKTOP_STATE_FILE))).toBe(true);
      expect(
        existsSync(join(currentUserData, SETTINGS_WINDOW_BOUNDS_FILE)),
      ).toBe(true);
      expect(
        existsSync(join(currentUserData, DIAGNOSTICS_WINDOW_BOUNDS_FILE)),
      ).toBe(true);
      expect(existsSync(credPath)).toBe(true);

      expect(existsSync(join(legacyDir, DESKTOP_STATE_FILE))).toBe(false);
      expect(existsSync(join(legacyDir, SETTINGS_WINDOW_BOUNDS_FILE))).toBe(
        false,
      );
      expect(existsSync(join(legacyDir, DIAGNOSTICS_WINDOW_BOUNDS_FILE))).toBe(
        false,
      );
      expect(existsSync(join(legacyDir, `credential-${databaseKey}`))).toBe(
        false,
      );

      // Verify main.ts explicitly configures userData inside main() BEFORE await app.whenReady().
      const mainSource = readFileSync(
        join(import.meta.dirname, "../desktop/main.ts"),
        "utf8",
      );
      const mainStart = mainSource.indexOf("async function main()");
      expect(mainStart).toBeGreaterThan(-1);
      const mainBody = mainSource.slice(mainStart);
      const configureIdx = mainBody.indexOf("configureDesktopUserData(");
      const readyIdx = mainBody.indexOf("await app.whenReady()");
      expect(configureIdx).toBeGreaterThan(-1);
      expect(readyIdx).toBeGreaterThan(configureIdx);
    } finally {
      scratch.remove();
    }
  });
});
