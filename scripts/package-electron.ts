import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { CONTRACT_ID } from "../packages/contract/src/contract-id.ts";
import sqlite from "../vendor/sqlite/manifest.json";
import { cleanBunBuildTemporaries } from "./compile.ts";
import {
  assertTeamIdentifierParity,
  buildCodesignDisplayArgs,
  buildDeepCodesignVerifyArgs,
  buildInsideOutCodesignPlan,
  ELECTRON_MAIN_FRAMEWORK_REL,
  runCodesignPlan,
} from "./package-electron-codesign.ts";
import {
  buildActoolCompileArgs,
  buildDesktopManifest,
  buildDittoExtractArgs,
  buildDmgCreateArgs,
  buildInfoPlistUpdates,
  buildPackagedAppManifest,
  desktopBundleTrackedFiles,
  ELECTRON_APP_NAME,
  ELECTRON_ASSETS_CAR_FILE,
  ELECTRON_ICON_FILE,
  ELECTRON_ICON_SOURCE_REL,
  ELECTRON_STOCK_ICON_FILE,
  LAUNCH_AGENT_TEMPLATE_NAME,
  parseElectronPackageArgs,
  renderLaunchAgentTemplate,
  resolveElectronRuntimeSource,
  verifyDesktopBundleLayout,
} from "./package-electron-lib.ts";
import { packageRelease } from "./package-release.ts";
import {
  assertVersionAlignment,
  buildCodesignVerifyArgs,
  CLI_BINARY_NAME,
  formatSha256Sums,
  type ReleaseManifest,
  resolveReleaseBuildId,
  SERVER_BINARY_NAME,
  SIDECAR_NAME,
  verifyBinaryOtool,
  verifyDylibOtool,
  verifyManifestAndChecksums,
} from "./package-release-lib.ts";
import { createScratchDirectory } from "./scratch-directory.ts";

const sha256Hex = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const octalMode = (mode: number) => `0${(mode & 0o777).toString(8)}`;

function runCmd(
  cmd: string,
  args: readonly string[],
  cwd: string,
  env?: NodeJS.ProcessEnv,
  stdio: "pipe" | "inherit" = "pipe",
): string {
  return execFileSync(cmd, [...args], {
    cwd,
    env: env ?? process.env,
    encoding: "utf8",
    stdio: stdio === "inherit" ? "inherit" : ["ignore", "pipe", "pipe"],
  });
}

function runCmdCombined(
  cmd: string,
  args: readonly string[],
  cwd: string,
): string {
  const res = spawnSync(cmd, [...args], {
    cwd,
    env: process.env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.error) throw res.error;
  if (res.signal) {
    throw new Error(
      `${cmd} terminated by signal ${res.signal}: ${res.stderr ?? ""}`,
    );
  }
  if (res.status !== 0) {
    throw new Error(
      `${cmd} ${args.join(" ")} exited ${String(res.status)}: ${res.stderr ?? ""}`,
    );
  }
  return `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
}

function copyAtomic(from: string, to: string, mode: number): void {
  mkdirSync(dirname(to), { recursive: true });
  const temp = `${to}.tmp.${crypto.randomUUID()}`;
  copyFileSync(from, temp);
  chmodSync(temp, mode);
  renameSync(temp, to);
}

function setPlistKey(
  plist: string,
  key: string,
  type: "string" | "bool",
  value: string | boolean,
  cwd: string,
): void {
  const val = String(value);
  try {
    runCmd("/usr/libexec/PlistBuddy", ["-c", `Set :${key} ${val}`, plist], cwd);
  } catch {
    runCmd(
      "/usr/libexec/PlistBuddy",
      ["-c", `Add :${key} ${type} ${val}`, plist],
      cwd,
    );
  }
}

function verifyPartARelease(dir: string, buildId: string): string {
  const mPath = join(dir, "manifest.json");
  const sPath = join(dir, "SHA256SUMS");
  if (!existsSync(mPath) || !existsSync(sPath)) {
    throw new Error(`--release-dir ${dir} needs manifest.json and SHA256SUMS.`);
  }
  const mRaw = readFileSync(mPath);
  const m = JSON.parse(mRaw.toString("utf8")) as ReleaseManifest;
  verifyManifestAndChecksums(m, readFileSync(sPath, "utf8"), sha256Hex(mRaw));
  if (m.buildId !== buildId) {
    throw new Error(`--release-dir buildId mismatch: got ${m.buildId}.`);
  }
  if (m.contractId !== CONTRACT_ID) {
    throw new Error(`--release-dir contractId mismatch: got ${m.contractId}.`);
  }
  for (const f of m.files) {
    if (sha256Hex(readFileSync(join(dir, f.path))) !== f.sha256) {
      throw new Error(`--release-dir checksum mismatch for ${f.path}.`);
    }
  }
  return m.version;
}

function buildAndStageManifest(input: {
  readonly appPath: string;
  readonly stage: string;
  readonly version: string;
  readonly buildId: string;
  readonly gitCommit: string;
  readonly dirty: boolean;
  readonly signIdentity?: string;
  readonly dmgPath?: string;
  readonly skipVerify: boolean;
}): { readonly manifestOut: string; readonly sumsOut: string } {
  const files = desktopBundleTrackedFiles().map(([rel, mode]) => {
    const full = join(input.appPath, rel);
    return {
      path: `${ELECTRON_APP_NAME}/${rel}`,
      sha256: sha256Hex(readFileSync(full)),
      bytes: lstatSync(full).size,
      mode: octalMode(mode),
    };
  });
  const manifest = buildDesktopManifest({
    version: input.version,
    buildId: input.buildId,
    gitCommit: input.gitCommit,
    dirty: input.dirty,
    contractId: CONTRACT_ID,
    platform: process.platform,
    arch: process.arch,
    sqliteVersion: sqlite.version,
    sqliteSourceId: sqlite.sourceId,
    signedIdentity: input.signIdentity ?? null,
    dmg: input.dmgPath ? basename(input.dmgPath) : null,
    files,
  });
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
  const manifestOut = join(input.stage, "manifest.json");
  writeFileSync(manifestOut, manifestJson, { mode: 0o644 });
  const sumsOut = join(input.stage, "SHA256SUMS");
  writeFileSync(
    sumsOut,
    formatSha256Sums([
      ...files.map(({ path, sha256 }) => ({ path, sha256 })),
      {
        path: "manifest.json",
        sha256: sha256Hex(Buffer.from(manifestJson, "utf8")),
      },
    ]),
    { mode: 0o644 },
  );
  if (!input.skipVerify)
    runCmd("/usr/bin/shasum", ["-a", "256", "-c", "SHA256SUMS"], input.stage);
  return { manifestOut, sumsOut };
}

export function packageElectron(argv: readonly string[]): void {
  if (process.platform !== "darwin") {
    throw new Error(
      `Desktop packaging requires darwin; got ${process.platform}.`,
    );
  }
  const repo = join(import.meta.dirname, "..");
  const opts = parseElectronPackageArgs(argv, {
    arch: process.arch,
    defaultOutRoot: join(repo, "dist/release"),
  });
  const gitHead = runCmd("git", ["rev-parse", "HEAD"], repo).trim();
  const gitStatusPorcelain = runCmd(
    "git",
    ["status", "--porcelain", "--untracked-files=normal"],
    repo,
  );
  const { buildId, gitCommit, dirty } = resolveReleaseBuildId({
    ...(opts.buildId ? { explicitBuildId: opts.buildId } : {}),
    ...(process.env.TODO_BUILD_ID
      ? { envBuildId: process.env.TODO_BUILD_ID }
      : {}),
    gitHead,
    gitStatusPorcelain,
    allowDirty: opts.allowDirty,
  });
  const runtimeSrc = resolveElectronRuntimeSource({
    ...(opts.electronApp ? { electronApp: opts.electronApp } : {}),
    ...(opts.electronZip ? { electronZip: opts.electronZip } : {}),
    env: process.env,
    defaultElectronApp: join(
      repo,
      "apps/electron/node_modules/electron/dist/Electron.app",
    ),
  });
  const pkgDir = join(repo, "apps/electron/packaging");
  const iconSrcDir = join(repo, ELECTRON_ICON_SOURCE_REL);
  const entitlements = join(pkgDir, "entitlements.mac.plist");
  if (!existsSync(join(iconSrcDir, "icon.json")) || !existsSync(entitlements))
    throw new Error(
      `Missing packaging assets under ${iconSrcDir} or ${pkgDir}`,
    );
  runCmd("/usr/bin/plutil", ["-lint", entitlements], repo);

  const scratch = createScratchDirectory("todo-desktop-");
  try {
    const partADir = opts.releaseDir ?? join(scratch.path, "part-a-release");
    if (!opts.releaseDir) {
      packageRelease([
        "--out",
        partADir,
        "--build-id",
        buildId,
        ...(opts.allowDirty ? ["--allow-dirty"] : []),
        ...(opts.signIdentity ? ["--sign", opts.signIdentity] : []),
        ...(opts.skipVerify ? ["--skip-verify"] : []),
      ]);
    }
    const version = verifyPartARelease(partADir, buildId);
    runCmd(
      "pnpm",
      ["--filter", "@todo/electron", "run", "build"],
      repo,
      undefined,
      "inherit",
    );

    let baseApp = runtimeSrc.path;
    if (runtimeSrc.kind === "zip") {
      const unzipDir = join(scratch.path, "electron-unzipped");
      mkdirSync(unzipDir, { recursive: true, mode: 0o755 });
      runCmd("/usr/bin/ditto", buildDittoExtractArgs(baseApp, unzipDir), repo);
      baseApp = join(unzipDir, "Electron.app");
      if (!existsSync(baseApp))
        throw new Error(`Missing Electron.app in archive: ${runtimeSrc.path}`);
    }

    const stage = join(scratch.path, "bundle");
    const appPath = join(stage, ELECTRON_APP_NAME);
    mkdirSync(stage, { recursive: true, mode: 0o755 });
    runCmd("/usr/bin/ditto", [baseApp, appPath], repo);

    const resDir = join(appPath, "Contents/Resources");
    for (const stale of ["default_app.asar", ELECTRON_STOCK_ICON_FILE]) {
      const target = join(resDir, stale);
      if (existsSync(target)) unlinkSync(target);
    }

    const stagedApp = join(resDir, "app");
    const distDir = join(repo, "apps/electron/dist");
    const desktopOut = join(stagedApp, "dist/desktop");
    mkdirSync(desktopOut, { recursive: true, mode: 0o755 });
    for (const f of ["main.cjs", "preload.cjs"])
      copyAtomic(join(distDir, "desktop", f), join(desktopOut, f), 0o644);
    runCmd(
      "/usr/bin/ditto",
      [join(distDir, "renderer"), join(stagedApp, "dist/renderer")],
      repo,
    );

    const meta = { version, buildId, contractId: CONTRACT_ID };
    writeFileSync(
      join(stagedApp, "package.json"),
      `${JSON.stringify(buildPackagedAppManifest(meta), null, 2)}\n`,
      { mode: 0o644 },
    );

    const stagedBin = join(resDir, "bin");
    for (const [rel, mode] of desktopBundleTrackedFiles()) {
      if (rel.startsWith("Contents/Resources/bin/"))
        copyAtomic(
          join(partADir, "bin", basename(rel)),
          join(appPath, rel),
          mode,
        );
    }
    cleanBunBuildTemporaries(stagedBin);
    const actoolPartialPlist = join(scratch.path, "actool-icon-partial.plist");
    runCmd(
      "/usr/bin/xcrun",
      buildActoolCompileArgs({
        iconSourceDir: iconSrcDir,
        resourcesDir: resDir,
        partialInfoPlist: actoolPartialPlist,
      }),
      repo,
    );
    chmodSync(join(resDir, ELECTRON_ASSETS_CAR_FILE), 0o644);
    chmodSync(join(resDir, ELECTRON_ICON_FILE), 0o644);

    const launchPlist = join(resDir, "launchagent", LAUNCH_AGENT_TEMPLATE_NAME);
    mkdirSync(dirname(launchPlist), { recursive: true, mode: 0o755 });
    writeFileSync(launchPlist, renderLaunchAgentTemplate(), { mode: 0o644 });
    runCmd("/usr/bin/plutil", ["-lint", launchPlist], repo);

    const infoPlist = join(appPath, "Contents/Info.plist");
    for (const u of buildInfoPlistUpdates(meta))
      setPlistKey(infoPlist, u.key, u.type, u.value, repo);
    runCmd("/usr/bin/plutil", ["-convert", "xml1", infoPlist], repo);
    runCmd("/usr/bin/plutil", ["-lint", infoPlist], repo);
    verifyDesktopBundleLayout(appPath, {
      expectedBuildId: buildId,
      expectedContractId: CONTRACT_ID,
    });

    // Sign Frameworks + Helper apps inside-out, then Todo.app (no `--deep`) so Resources/bin/* keep __BUN intact.
    const codesignPlan = buildInsideOutCodesignPlan(appPath, {
      ...(opts.signIdentity
        ? { identity: opts.signIdentity, entitlementsPath: entitlements }
        : {}),
    });
    runCodesignPlan(codesignPlan, (args) =>
      runCmd("/usr/bin/codesign", args, repo),
    );

    if (!opts.skipVerify)
      verifySignedBundle(
        appPath,
        stagedBin,
        scratch.path,
        buildId,
        repo,
        opts.signIdentity,
      );

    if (opts.dmgPath) {
      const dmgStage = join(scratch.path, "dmg-stage");
      mkdirSync(dmgStage, { recursive: true, mode: 0o755 });
      runCmd(
        "/usr/bin/ditto",
        [appPath, join(dmgStage, ELECTRON_APP_NAME)],
        repo,
      );
      symlinkSync("/Applications", join(dmgStage, "Applications"));
      mkdirSync(dirname(opts.dmgPath), { recursive: true });
      runCmd(
        "/usr/bin/hdiutil",
        buildDmgCreateArgs(dmgStage, opts.dmgPath),
        repo,
      );
    }

    const { manifestOut, sumsOut } = buildAndStageManifest({
      appPath,
      stage,
      version,
      buildId,
      gitCommit,
      dirty,
      skipVerify: opts.skipVerify,
      ...(opts.signIdentity ? { signIdentity: opts.signIdentity } : {}),
      ...(opts.dmgPath ? { dmgPath: opts.dmgPath } : {}),
    });

    mkdirSync(opts.outDir, { recursive: true, mode: 0o755 });
    runCmd(
      "/usr/bin/ditto",
      [appPath, join(opts.outDir, ELECTRON_APP_NAME)],
      repo,
    );
    copyAtomic(manifestOut, join(opts.outDir, "manifest.json"), 0o644);
    copyAtomic(sumsOut, join(opts.outDir, "SHA256SUMS"), 0o644);
    if (opts.dmgPath) chmodSync(opts.dmgPath, 0o644);
    process.stdout.write(
      `${JSON.stringify({ outDir: opts.outDir, appPath: join(opts.outDir, ELECTRON_APP_NAME), buildId, contractId: CONTRACT_ID, dirty, dmgPath: opts.dmgPath ?? null })}\n`,
    );
  } finally {
    scratch.remove();
  }
}

function verifySignedBundle(
  appPath: string,
  stagedBin: string,
  scratchPath: string,
  buildId: string,
  repo: string,
  signIdentity?: string,
): void {
  const [srv, dylib, cli] = [
    join(stagedBin, SERVER_BINARY_NAME),
    join(stagedBin, SIDECAR_NAME),
    join(stagedBin, CLI_BINARY_NAME),
  ];
  verifyDylibOtool(runCmd("/usr/bin/otool", ["-L", dylib], repo), SIDECAR_NAME);
  verifyBinaryOtool(
    runCmd("/usr/bin/otool", ["-L", srv], repo),
    SERVER_BINARY_NAME,
  );
  verifyBinaryOtool(
    runCmd("/usr/bin/otool", ["-L", cli], repo),
    CLI_BINARY_NAME,
  );
  for (const target of [appPath, srv, cli, dylib])
    runCmd("/usr/bin/codesign", buildCodesignVerifyArgs(target), repo);
  if (signIdentity !== undefined) {
    runCmd("/usr/bin/codesign", buildDeepCodesignVerifyArgs(appPath), repo);
    const mainFrameworkPath = join(appPath, ELECTRON_MAIN_FRAMEWORK_REL);
    assertTeamIdentifierParity({
      appPath,
      appDisplayOutput: runCmdCombined(
        "/usr/bin/codesign",
        buildCodesignDisplayArgs(appPath),
        repo,
      ),
      frameworkPath: mainFrameworkPath,
      frameworkDisplayOutput: runCmdCombined(
        "/usr/bin/codesign",
        buildCodesignDisplayArgs(mainFrameworkPath),
        repo,
      ),
    });
  }
  const vHome = join(scratchPath, "verify-home");
  const vTmp = join(scratchPath, "verify-tmp");
  mkdirSync(vHome, { recursive: true, mode: 0o700 });
  mkdirSync(vTmp, { recursive: true, mode: 0o700 });
  const vEnv: NodeJS.ProcessEnv = {
    HOME: vHome,
    USERPROFILE: vHome,
    TMPDIR: vTmp,
    PATH: "/usr/bin:/bin",
  };
  assertVersionAlignment({
    cliStdout: runCmd(cli, ["--version"], vHome, vEnv),
    serverStdout: runCmd(srv, ["--version"], vHome, vEnv),
    expectedBuild: buildId,
    expectedContract: CONTRACT_ID,
  });
}

if (import.meta.main) packageElectron(process.argv.slice(2));
