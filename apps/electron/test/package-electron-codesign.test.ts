import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join, relative } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  assertTeamIdentifierParity,
  buildCodesignDisplayArgs,
  buildDeepCodesignVerifyArgs,
  buildInsideOutCodesignPlan,
  discoverFrameworkCodesignTargets,
  ELECTRON_MAIN_FRAMEWORK_REL,
  parseCodesignTeamIdentifier,
  runCodesignPlan,
} from "../../../scripts/package-electron-codesign.ts";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const REPO_ROOT = join(import.meta.dirname, "..", "..", "..");

function writeSyntheticFile(
  filePath: string,
  content: string,
  mode: number,
): void {
  mkdirSync(join(filePath, ".."), { recursive: true, mode: 0o755 });
  writeFileSync(filePath, content, { mode });
  chmodSync(filePath, mode);
}

function createSyntheticBundleWithFrameworks(root: string): string {
  const appPath = join(root, "Todo.app");
  const frameworksDir = join(appPath, "Contents/Frameworks");
  const mainFwA = join(
    frameworksDir,
    "Electron Framework.framework/Versions/A",
  );
  const mainFwRoot = join(frameworksDir, "Electron Framework.framework");

  writeSyntheticFile(
    join(appPath, "Contents/MacOS/Electron"),
    "electron-main",
    0o755,
  );
  writeSyntheticFile(join(appPath, "Contents/Info.plist"), "<plist/>", 0o644);
  for (const [binName, mode] of [
    ["todo", 0o755],
    ["todo-server", 0o755],
    ["libtodo-sqlite3.dylib", 0o644],
  ] as const) {
    writeSyntheticFile(
      join(appPath, "Contents/Resources/bin", binName),
      binName,
      mode,
    );
  }

  writeSyntheticFile(join(mainFwA, "Electron Framework"), "fw-main", 0o755);
  writeSyntheticFile(
    join(mainFwA, "Helpers/app_shim_loader"),
    "shim-loader",
    0o755,
  );
  writeSyntheticFile(
    join(mainFwA, "Helpers/chrome_crashpad_handler"),
    "crashpad",
    0o755,
  );
  writeSyntheticFile(
    join(mainFwA, "Libraries/libffmpeg.dylib"),
    "ffmpeg",
    0o755,
  );
  writeSyntheticFile(
    join(mainFwA, "Libraries/libvk_swiftshader.dylib"),
    "vk",
    0o755,
  );
  writeSyntheticFile(
    join(mainFwA, "Libraries/vk_swiftshader_icd.json"),
    "{}",
    0o644,
  );
  writeSyntheticFile(join(mainFwA, "Resources/Info.plist"), "<plist/>", 0o644);
  symlinkSync("A", join(mainFwRoot, "Versions/Current"));
  symlinkSync(
    "Versions/Current/Electron Framework",
    join(mainFwRoot, "Electron Framework"),
  );
  symlinkSync("Versions/Current/Helpers", join(mainFwRoot, "Helpers"));
  symlinkSync("Versions/Current/Libraries", join(mainFwRoot, "Libraries"));
  symlinkSync("Versions/Current/Resources", join(mainFwRoot, "Resources"));

  for (const name of ["Mantle", "ReactiveObjC", "Squirrel"] as const) {
    const fwRoot = join(frameworksDir, `${name}.framework`);
    const verA = join(fwRoot, "Versions/A");
    writeSyntheticFile(join(verA, name), name, 0o755);
    writeSyntheticFile(join(verA, "Resources/Info.plist"), "<plist/>", 0o644);
    if (name === "Squirrel") {
      writeSyntheticFile(join(verA, "Resources/ShipIt"), "shipit", 0o755);
    }
    symlinkSync("A", join(fwRoot, "Versions/Current"));
    symlinkSync(`Versions/Current/${name}`, join(fwRoot, name));
    symlinkSync("Versions/Current/Resources", join(fwRoot, "Resources"));
  }

  for (const helper of [
    "Electron Helper (GPU)",
    "Electron Helper (Plugin)",
    "Electron Helper (Renderer)",
    "Electron Helper",
  ] as const) {
    const helperDir = join(frameworksDir, `${helper}.app`);
    writeSyntheticFile(
      join(helperDir, "Contents/MacOS", helper),
      helper,
      0o755,
    );
    writeSyntheticFile(
      join(helperDir, "Contents/Info.plist"),
      "<plist/>",
      0o644,
    );
  }

  return appPath;
}

describe("package-electron inside-out codesign helper", () => {
  it.skipIf(process.platform === "win32")(
    "plans and executes strict inside-out signing across Frameworks without symlinks, --deep, or bin/*",
    () => {
      const scratch = createScratchDirectory("elec-codesign-");
      try {
        const appPath = createSyntheticBundleWithFrameworks(scratch.path);
        const entitlementsPath = "/synthetic/entitlements.mac.plist";
        const plan = buildInsideOutCodesignPlan(appPath, {
          identity: "Test Signing Identity",
          entitlementsPath,
        });

        const recordedArgs: Array<readonly string[]> = [];
        runCodesignPlan(plan, (args) => {
          recordedArgs.push(args);
        });
        expect(recordedArgs).toEqual(plan.map((step) => step.args));

        const relSteps = plan.map((step) => ({
          tier: step.tier,
          rel:
            step.targetPath === appPath
              ? "Todo.app"
              : relative(appPath, step.targetPath).replaceAll("\\", "/"),
        }));

        expect(relSteps).toEqual([
          {
            tier: "binary",
            rel: "Contents/Frameworks/Electron Framework.framework/Versions/A/Helpers/app_shim_loader",
          },
          {
            tier: "binary",
            rel: "Contents/Frameworks/Electron Framework.framework/Versions/A/Helpers/chrome_crashpad_handler",
          },
          {
            tier: "binary",
            rel: "Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libffmpeg.dylib",
          },
          {
            tier: "binary",
            rel: "Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libvk_swiftshader.dylib",
          },
          {
            tier: "binary",
            rel: "Contents/Frameworks/Squirrel.framework/Versions/A/Resources/ShipIt",
          },
          {
            tier: "framework",
            rel: "Contents/Frameworks/Mantle.framework",
          },
          {
            tier: "framework",
            rel: "Contents/Frameworks/ReactiveObjC.framework",
          },
          {
            tier: "framework",
            rel: "Contents/Frameworks/Squirrel.framework",
          },
          {
            tier: "framework",
            rel: ELECTRON_MAIN_FRAMEWORK_REL,
          },
          {
            tier: "helper-app",
            rel: "Contents/Frameworks/Electron Helper (GPU).app",
          },
          {
            tier: "helper-app",
            rel: "Contents/Frameworks/Electron Helper (Plugin).app",
          },
          {
            tier: "helper-app",
            rel: "Contents/Frameworks/Electron Helper (Renderer).app",
          },
          {
            tier: "helper-app",
            rel: "Contents/Frameworks/Electron Helper.app",
          },
          {
            tier: "app",
            rel: "Todo.app",
          },
        ]);

        for (const step of plan) {
          expect(step.args).not.toContain("--deep");
          expect(step.args).toContain("--force");
          expect(step.args).toContain("--options");
          expect(step.args).toContain("runtime");
          expect(step.targetPath).not.toContain("Versions/Current");
          expect(step.targetPath).not.toContain("Contents/Resources/bin");
          expect(step.targetPath).not.toContain("vk_swiftshader_icd.json");
          if (step.tier === "binary" || step.tier === "framework") {
            expect(step.args).not.toContain("--entitlements");
          } else {
            expect(step.args).toContain("--entitlements");
            expect(step.args).toContain(entitlementsPath);
          }
        }
      } finally {
        scratch.remove();
      }
    },
  );

  it("discovers expected vendored Electron.app Frameworks targets without symlinks", () => {
    const distApp = join(
      REPO_ROOT,
      "apps/electron/node_modules/electron/dist/Electron.app",
    );
    if (!existsSync(distApp)) return;

    const discovered = discoverFrameworkCodesignTargets(distApp);
    expect(discovered.binaries.map((p) => basename(p))).toEqual([
      "app_shim_loader",
      "chrome_crashpad_handler",
      "libffmpeg.dylib",
      "libvk_swiftshader.dylib",
      "ShipIt",
    ]);
    expect(discovered.frameworks.map((p) => basename(p))).toEqual([
      "Mantle.framework",
      "ReactiveObjC.framework",
      "Squirrel.framework",
      "Electron Framework.framework",
    ]);
    expect(discovered.helperApps.map((p) => basename(p))).toEqual([
      "Electron Helper (GPU).app",
      "Electron Helper (Plugin).app",
      "Electron Helper (Renderer).app",
      "Electron Helper.app",
    ]);
    for (const entry of [
      ...discovered.binaries,
      ...discovered.frameworks,
      ...discovered.helperApps,
    ]) {
      expect(entry).not.toContain("Versions/Current");
    }
  });

  it("preserves offline ad-hoc signing and fails closed on empty identity or missing entitlements", () => {
    const adHoc = buildInsideOutCodesignPlan("/stage/Todo.app");
    expect(adHoc).toEqual([
      {
        tier: "app",
        targetPath: "/stage/Todo.app",
        args: ["--force", "--sign", "-", "/stage/Todo.app"],
      },
    ]);

    expect(() =>
      buildInsideOutCodesignPlan("/stage/Todo.app", {
        identity: "   ",
        entitlementsPath: "/synthetic/entitlements.mac.plist",
      }),
    ).toThrow(/Signing identity/);

    expect(() =>
      buildInsideOutCodesignPlan("/stage/Todo.app", {
        identity: "Test Signing Identity",
      }),
    ).toThrow(/Entitlements path/);
  });

  it("enforces deep strict verification and non-empty TeamIdentifier parity between Todo.app and Electron Framework", () => {
    expect(buildDeepCodesignVerifyArgs("/stage/Todo.app")).toEqual([
      "--verify",
      "--deep",
      "--strict",
      "--verbose=2",
      "/stage/Todo.app",
    ]);
    expect(buildCodesignDisplayArgs("/stage/Todo.app")).toEqual([
      "-dvv",
      "/stage/Todo.app",
    ]);

    expect(
      parseCodesignTeamIdentifier("Signature=adhoc\nTeamIdentifier=not set\n"),
    ).toBeNull();
    expect(parseCodesignTeamIdentifier("TeamIdentifier=\n")).toBeNull();
    expect(parseCodesignTeamIdentifier("Identifier=com.todo.desktop\n")).toBe(
      null,
    );
    expect(
      parseCodesignTeamIdentifier(
        "Identifier=com.todo.desktop\nTeamIdentifier=TEAM000001\n",
      ),
    ).toBe("TEAM000001");

    expect(
      assertTeamIdentifierParity({
        appPath: "/stage/Todo.app",
        appDisplayOutput:
          "Identifier=com.todo.desktop\nTeamIdentifier=TEAM000001\n",
        frameworkPath: `/stage/Todo.app/${ELECTRON_MAIN_FRAMEWORK_REL}`,
        frameworkDisplayOutput:
          "Identifier=Electron Framework\nTeamIdentifier=TEAM000001\n",
      }),
    ).toEqual({ teamIdentifier: "TEAM000001" });

    expect(() =>
      assertTeamIdentifierParity({
        appPath: "/stage/Todo.app",
        appDisplayOutput: "TeamIdentifier=TEAM000001\n",
        frameworkPath: `/stage/Todo.app/${ELECTRON_MAIN_FRAMEWORK_REL}`,
        frameworkDisplayOutput: "TeamIdentifier=TEAM000002\n",
      }),
    ).toThrow(/TeamIdentifier mismatch/);

    expect(() =>
      assertTeamIdentifierParity({
        appPath: "/stage/Todo.app",
        appDisplayOutput: "TeamIdentifier=TEAM000001\n",
        frameworkPath: `/stage/Todo.app/${ELECTRON_MAIN_FRAMEWORK_REL}`,
        frameworkDisplayOutput: "Signature=adhoc\nTeamIdentifier=not set\n",
      }),
    ).toThrow(/signed framework/);

    expect(() =>
      assertTeamIdentifierParity({
        appPath: "/stage/Todo.app",
        appDisplayOutput: "Signature=adhoc\nTeamIdentifier=not set\n",
        frameworkPath: `/stage/Todo.app/${ELECTRON_MAIN_FRAMEWORK_REL}`,
        frameworkDisplayOutput: "TeamIdentifier=TEAM000001\n",
      }),
    ).toThrow(/signed app/);
  });

  it("wires inside-out signing and combined-stream TeamIdentifier checks without hardcoded identities", () => {
    const entrypoint = readFileSync(
      join(REPO_ROOT, "scripts", "package-electron.ts"),
      "utf8",
    );
    const helper = readFileSync(
      join(REPO_ROOT, "scripts", "package-electron-codesign.ts"),
      "utf8",
    );
    expect(entrypoint).toContain("buildInsideOutCodesignPlan");
    expect(entrypoint).toContain("runCodesignPlan");
    expect(entrypoint).toContain("buildDeepCodesignVerifyArgs");
    expect(entrypoint).toContain("assertTeamIdentifierParity");
    expect(entrypoint).toContain("spawnSync");

    const forbiddenMachinePath = /\/(?:Users|home)\/[A-Za-z0-9._-]+\//u;
    const forbiddenIdentity = ["Developer ID Application", ":"].join("");
    for (const src of [entrypoint, helper]) {
      expect(src).not.toMatch(forbiddenMachinePath);
      expect(src).not.toContain(forbiddenIdentity);
    }
  });
});
