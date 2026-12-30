import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  configureWindowsAppIdentity,
  resolveWindowIconPath,
  WINDOW_ICON_FILE,
  WINDOWS_APP_USER_MODEL_ID,
} from "../desktop/window-icon.ts";

const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

describe("Windows desktop window icon and AppUserModelId", () => {
  it("ships a valid multi-size PNG-encoded Todo.ico under apps/electron/packaging", () => {
    const icoPath = join(
      import.meta.dirname,
      "..",
      "packaging",
      WINDOW_ICON_FILE,
    );
    const bytes = readFileSync(icoPath);
    expect(bytes.readUInt16LE(0)).toBe(0);
    expect(bytes.readUInt16LE(2)).toBe(1);
    const count = bytes.readUInt16LE(4);
    expect(count).toBeGreaterThanOrEqual(6);

    const sizes: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const offset = 6 + i * 16;
      const width = bytes[offset] === 0 ? 256 : (bytes[offset] ?? 0);
      const height = bytes[offset + 1] === 0 ? 256 : (bytes[offset + 1] ?? 0);
      const bpp = bytes.readUInt16LE(offset + 6);
      const byteLength = bytes.readUInt32LE(offset + 8);
      const dataOffset = bytes.readUInt32LE(offset + 12);
      expect(width).toBe(height);
      expect(bpp).toBe(32);
      expect(byteLength).toBeGreaterThan(8);
      expect(
        Uint8Array.from(bytes.subarray(dataOffset, dataOffset + 8)),
      ).toEqual(PNG_SIGNATURE);
      sizes.push(width);
    }
    expect(sizes).toEqual([16, 24, 32, 48, 64, 128, 256]);
  });

  it("resolves Todo.ico in built, source, then resources order on win32 only", () => {
    const appPath = join("virtual", "electron-app");
    const resourcesPath = join("virtual", "resources");
    const builtPath = join(appPath, "dist", "desktop", WINDOW_ICON_FILE);
    const sourcePath = join(appPath, "packaging", WINDOW_ICON_FILE);
    const resourceIconPath = join(resourcesPath, WINDOW_ICON_FILE);

    expect(
      resolveWindowIconPath({
        platform: "darwin",
        appPath,
        resourcesPath,
        exists: () => true,
      }),
    ).toBeUndefined();

    expect(
      resolveWindowIconPath({
        platform: "win32",
        appPath,
        resourcesPath,
        exists: (p) => p === builtPath || p === sourcePath,
      }),
    ).toBe(builtPath);

    expect(
      resolveWindowIconPath({
        platform: "win32",
        appPath,
        resourcesPath,
        exists: (p) => p === sourcePath,
      }),
    ).toBe(sourcePath);

    expect(
      resolveWindowIconPath({
        platform: "win32",
        appPath,
        resourcesPath,
        exists: (p) => p === resourceIconPath,
      }),
    ).toBe(resourceIconPath);

    expect(
      resolveWindowIconPath({
        platform: "win32",
        appPath,
        resourcesPath,
        exists: () => false,
      }),
    ).toBeUndefined();
  });

  it("sets AppUserModelId on win32 non-scratch launches only", () => {
    const calls: string[] = [];
    const fakeApp = {
      setAppUserModelId(id: string) {
        calls.push(id);
      },
    };
    expect(configureWindowsAppIdentity(fakeApp, "darwin", false)).toBe(false);
    expect(configureWindowsAppIdentity(fakeApp, "win32", true)).toBe(false);
    expect(calls).toEqual([]);

    expect(configureWindowsAppIdentity(fakeApp, "win32", false)).toBe(true);
    expect(calls).toEqual([WINDOWS_APP_USER_MODEL_ID]);
  });

  it("wires Windows icon resolution and AppUserModelId into desktop/main.ts", () => {
    const mainSource = readFileSync(
      join(import.meta.dirname, "../desktop/main.ts"),
      "utf8",
    );
    expect(mainSource).toContain("configureWindowsAppIdentity(");
    expect(mainSource).toContain("resolveWindowIconPath(");
    expect(mainSource).toContain("icon: windowIcon");
  });
});
