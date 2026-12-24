import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, parse, resolve } from "node:path";
import {
  CLI_BINARY_NAME,
  isValidBuildId,
  type ReleaseManifest,
  SERVER_BINARY_NAME,
  SIDECAR_NAME,
} from "./package-release-lib.ts";

export const ELECTRON_APP_NAME = "Todo.app";
export const ELECTRON_PRODUCT_NAME = "Todo";
/** Post-cutover userData directory name: isolates desktop state in `todo-v2`. */
export const ELECTRON_USERDATA_NAME = "todo-v2";
export const ELECTRON_BUNDLE_ID = "com.todo.desktop";
/** `Q2`: retain upstream `Contents/MacOS/Electron` binary instead of renaming it. */
export const ELECTRON_EXECUTABLE_NAME = "Electron";
export const ELECTRON_ICON_NAME = "Todo";
export const ELECTRON_ICON_FILE = "Todo.icns";
export const ELECTRON_ICON_SOURCE_REL = "design/icon/Todo.icon";
export const ELECTRON_ASSETS_CAR_FILE = "Assets.car";
export const ELECTRON_STOCK_ICON_FILE = "electron.icns";
export const ELECTRON_NOTIFICATION_ALERT_STYLE = "alert";
export const ELECTRON_ACTOOL_MIN_DEPLOYMENT_TARGET = "26.0";
export const LAUNCH_AGENT_LABEL = "com.todo.server";
export const LAUNCH_AGENT_TEMPLATE_NAME = "com.todo.server.plist.template";
export const DEFAULT_LAUNCH_AGENT_PORT = 4311;
export const LAUNCH_AGENT_HOME_TOKEN = "__HOME__";
export const FORBIDDEN_LAUNCH_AGENT_PORTS: ReadonlySet<number> = new Set([
  4310, 14310,
]);

const ICNS_MAGIC = "icns";
const ASSETS_CAR_MAGIC = "BOMStore";
const MACHINE_PATH_PATTERN = /\/(?:Users|home)\/[A-Za-z0-9._-]+\//u;
const FORBIDDEN_APP_ENTRIES = ["src", "test", "node_modules"] as const;

export interface ElectronPackageCliOptions {
  readonly outDir: string;
  readonly releaseDir?: string;
  readonly electronApp?: string;
  readonly electronZip?: string;
  readonly dmgPath?: string;
  readonly allowDirty: boolean;
  readonly buildId?: string;
  readonly signIdentity?: string;
  readonly skipVerify: boolean;
}

export type ElectronRuntimeSource = {
  readonly kind: "app" | "zip";
  readonly path: string;
};

export interface PackagedAppManifest {
  readonly name: string;
  readonly productName: string;
  readonly version: string;
  readonly private: true;
  readonly type: "module";
  readonly main: "dist/desktop/main.cjs";
  readonly todoBuildId: string;
  readonly todoContractId: string;
}

export interface DesktopReleaseManifest extends ReleaseManifest {
  readonly appName: string;
  readonly bundleId: string;
  readonly userDataName: string;
  readonly executable: string;
  readonly dmg: string | null;
}

/** Returns the default output bundle folder for macOS desktop packaging. */
export function defaultDesktopBundleDirectory(
  outRoot: string,
  arch: string,
): string {
  return join(outRoot, `todo-desktop-darwin-${arch}`);
}

/** Parses CLI flags for `scripts/package-electron.ts`. */
export function parseElectronPackageArgs(
  argv: readonly string[],
  defaults: { readonly arch: string; readonly defaultOutRoot: string },
): ElectronPackageCliOptions {
  let outDir = defaultDesktopBundleDirectory(
    defaults.defaultOutRoot,
    defaults.arch,
  );
  const state: {
    releaseDir?: string;
    electronApp?: string;
    electronZip?: string;
    dmgPath?: string;
    buildId?: string;
    signIdentity?: string;
  } = {};
  let dmgRequested = false;
  let allowDirty = false;
  let skipVerify = false;

  const setters: Record<string, (val: string) => void> = {
    "--out": (val) => {
      const resolved = resolve(val);
      if (resolved === parse(resolved).root)
        throw new Error("Refusing to write desktop bundle output to '/'.");
      outDir = resolved;
    },
    "--release-dir": (val) => {
      state.releaseDir = resolve(val);
    },
    "--electron-app": (val) => {
      state.electronApp = resolve(val);
    },
    "--electron-zip": (val) => {
      state.electronZip = resolve(val);
    },
    "--sign": (val) => {
      state.signIdentity = val;
    },
    "--build-id": (val) => {
      if (!isValidBuildId(val))
        throw new Error(
          `Invalid --build-id ${JSON.stringify(val)}: expected 8-64 hex chars or "dev".`,
        );
      state.buildId = val;
    },
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) continue;
    const eq = arg.indexOf("=");
    const flag = eq >= 0 ? arg.slice(0, eq) : arg;
    const inline = eq >= 0 ? arg.slice(eq + 1) : undefined;
    const set = setters[flag];
    if (set) {
      let val = inline;
      if (val === undefined) {
        i += 1;
        val = argv[i];
        if (!val || val.startsWith("-"))
          throw new Error(`${flag} requires a value.`);
      } else if (!val) throw new Error(`${flag} requires a non-empty value.`);
      set(val);
    } else if (flag === "--dmg") {
      dmgRequested = true;
      if (inline !== undefined) {
        if (!inline) throw new Error("--dmg= requires a non-empty path.");
        state.dmgPath = resolve(inline);
      } else if (argv[i + 1] && !argv[i + 1]?.startsWith("-")) {
        i += 1;
        state.dmgPath = resolve(argv[i] as string);
      }
    } else if (flag === "--allow-dirty" && inline === undefined)
      allowDirty = true;
    else if (flag === "--skip-verify" && inline === undefined)
      skipVerify = true;
    else
      throw new Error(`Unknown or malformed desktop packaging option: ${arg}`);
  }

  if (state.electronApp !== undefined && state.electronZip !== undefined) {
    throw new Error(
      "Specify either --electron-app or --electron-zip, not both.",
    );
  }
  const finalDmg = dmgRequested
    ? (state.dmgPath ?? join(dirname(outDir), `${basename(outDir)}.dmg`))
    : undefined;
  return {
    outDir,
    allowDirty,
    skipVerify,
    ...state,
    ...(finalDmg !== undefined ? { dmgPath: finalDmg } : {}),
  };
}

/**
 * Resolves the offline Electron runtime `.app` directory or `.zip` archive (`Q4`).
 * Fails closed without attempting any network fetch when unavailable.
 */
export function resolveElectronRuntimeSource(input: {
  readonly electronApp?: string;
  readonly electronZip?: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly defaultElectronApp: string;
  readonly exists?: (path: string) => boolean;
  readonly isDirectory?: (path: string) => boolean;
}): ElectronRuntimeSource {
  const exists = input.exists ?? existsSync;
  const isDir =
    input.isDirectory ??
    ((target: string) => existsSync(target) && lstatSync(target).isDirectory());

  if (input.electronApp !== undefined && input.electronZip !== undefined) {
    throw new Error(
      "Specify either --electron-app or --electron-zip, not both.",
    );
  }
  const checkApp = (raw: string, label: string): ElectronRuntimeSource => {
    const candidate = resolve(raw);
    if (!exists(candidate) || !isDir(candidate))
      throw new Error(
        `Electron .app bundle not found at ${label}: ${candidate}`,
      );
    return { kind: "app", path: candidate };
  };
  if (input.electronApp !== undefined)
    return checkApp(input.electronApp, "--electron-app path");
  if (input.electronZip !== undefined) {
    const candidate = resolve(input.electronZip);
    if (!exists(candidate) || isDir(candidate))
      throw new Error(
        `Offline Electron archive not found at --electron-zip path: ${candidate}`,
      );
    return { kind: "zip", path: candidate };
  }
  const envApp = input.env.ELECTRON_APP_PATH?.trim();
  if (envApp) return checkApp(envApp, "ELECTRON_APP_PATH");
  const fallback = resolve(input.defaultElectronApp);
  if (exists(fallback) && isDir(fallback))
    return { kind: "app", path: fallback };
  throw new Error(
    `Offline Electron runtime not found at ${fallback}. Pass --electron-app <path/to/Electron.app>, --electron-zip <path/to/electron.zip>, or set ELECTRON_APP_PATH (network downloads are disabled).`,
  );
}

function assertBundleMeta(
  version: string,
  buildId: string,
  contractId: string,
) {
  const v = version.trim();
  const c = contractId.trim();
  if (!v || !c)
    throw new Error("Desktop bundle version and contractId must be non-empty.");
  if (!isValidBuildId(buildId)) throw new Error(`Invalid buildId: ${buildId}`);
  return { version: v, contractId: c };
}

/** Builds `Contents/Resources/app/package.json` with `todo-v2` `userData` isolation. */
export function buildPackagedAppManifest(input: {
  readonly version: string;
  readonly buildId: string;
  readonly contractId: string;
}): PackagedAppManifest {
  const meta = assertBundleMeta(input.version, input.buildId, input.contractId);
  return {
    name: ELECTRON_USERDATA_NAME,
    productName: ELECTRON_PRODUCT_NAME,
    version: meta.version,
    private: true,
    type: "module",
    main: "dist/desktop/main.cjs",
    todoBuildId: input.buildId,
    todoContractId: meta.contractId,
  };
}

/** Returns `xcrun actool` arguments to compile `design/icon/Todo.icon` into `Assets.car` + `Todo.icns`. */
export function buildActoolCompileArgs(input: {
  readonly iconSourceDir: string;
  readonly resourcesDir: string;
  readonly partialInfoPlist: string;
  readonly appIcon?: string;
  readonly minimumDeploymentTarget?: string;
}): readonly string[] {
  return [
    "actool",
    input.iconSourceDir,
    "--compile",
    input.resourcesDir,
    "--app-icon",
    input.appIcon ?? ELECTRON_ICON_NAME,
    "--platform",
    "macosx",
    "--minimum-deployment-target",
    input.minimumDeploymentTarget ?? ELECTRON_ACTOOL_MIN_DEPLOYMENT_TARGET,
    "--output-partial-info-plist",
    input.partialInfoPlist,
  ];
}

/** Returns `Contents/Info.plist` keys enforcing `CFBundleExecutable: "Electron"` (`Q2`), compiled `Todo` icon, and alert style. */
export function buildInfoPlistUpdates(input: {
  readonly version: string;
  readonly buildId: string;
  readonly contractId: string;
  readonly iconFile?: string;
  readonly iconName?: string;
}): ReadonlyArray<{
  readonly key: string;
  readonly type: "string" | "bool";
  readonly value: string | boolean;
}> {
  const meta = assertBundleMeta(input.version, input.buildId, input.contractId);
  const rows: ReadonlyArray<
    readonly [string, "string" | "bool", string | boolean]
  > = [
    ["CFBundleName", "string", ELECTRON_PRODUCT_NAME],
    ["CFBundleDisplayName", "string", ELECTRON_PRODUCT_NAME],
    ["CFBundleExecutable", "string", ELECTRON_EXECUTABLE_NAME],
    ["CFBundleIdentifier", "string", ELECTRON_BUNDLE_ID],
    ["CFBundleIconFile", "string", input.iconFile ?? ELECTRON_ICON_NAME],
    ["CFBundleIconName", "string", input.iconName ?? ELECTRON_ICON_NAME],
    [
      "NSUserNotificationAlertStyle",
      "string",
      ELECTRON_NOTIFICATION_ALERT_STYLE,
    ],
    ["CFBundleShortVersionString", "string", meta.version],
    ["CFBundleVersion", "string", input.buildId],
    ["TodoBuildId", "string", input.buildId],
    ["TodoContractId", "string", meta.contractId],
    // macOS asks before an app may reach another computer on the LAN, and shows this text.
    [
      "NSLocalNetworkUsageDescription",
      "string",
      "Todo connects to a remote host on your network after you add one in Settings.",
    ],
    ["NSHighResolutionCapable", "bool", true],
    ["NSSupportsAutomaticGraphicsSwitching", "bool", true],
  ];
  return rows.map(([key, type, value]) => ({ key, type, value }));
}

const xmlEscape = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

/** Renders parameterized macOS LaunchAgent XML plist template using `__HOME__` (matches `apps/server/src/lifecycle/plist.ts`). */
export function renderLaunchAgentTemplate(input?: {
  readonly label?: string;
  readonly port?: number;
}): string {
  const label = input?.label ?? LAUNCH_AGENT_LABEL;
  const port = input?.port ?? DEFAULT_LAUNCH_AGENT_PORT;
  if (label !== LAUNCH_AGENT_LABEL) {
    throw new Error(
      `Refusing non-managed LaunchAgent label ${JSON.stringify(label)}; expected ${LAUNCH_AGENT_LABEL}.`,
    );
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid LaunchAgent port: ${String(port)}.`);
  }
  if (FORBIDDEN_LAUNCH_AGENT_PORTS.has(port)) {
    throw new Error(
      `Refusing forbidden live/lease port ${port} in LaunchAgent template.`,
    );
  }
  const serverExec = `${LAUNCH_AGENT_HOME_TOKEN}/.todo/server/${SERVER_BINARY_NAME}`;
  const dbPath = `${LAUNCH_AGENT_HOME_TOKEN}/.todo/todo.db`;
  const logsDir = `${LAUNCH_AGENT_HOME_TOKEN}/Library/Logs/${label}`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0"><dict>',
    `<key>Label</key><string>${xmlEscape(label)}</string>`,
    `<key>ProgramArguments</key><array><string>${xmlEscape(serverExec)}</string></array>`,
    `<key>EnvironmentVariables</key><dict><key>HOME</key><string>${LAUNCH_AGENT_HOME_TOKEN}</string><key>TODO_DB</key><string>${xmlEscape(dbPath)}</string><key>TODO_PORT</key><string>${String(port)}</string></dict>`,
    "<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>",
    `<key>StandardOutPath</key><string>${xmlEscape(`${logsDir}/stdout.log`)}</string>`,
    `<key>StandardErrorPath</key><string>${xmlEscape(`${logsDir}/stderr.log`)}</string>`,
    "</dict></plist>\n",
  ].join("\n");
}

/** Returns `/usr/bin/ditto` extraction arguments for an offline Electron archive (`Q4`). */
export function buildDittoExtractArgs(
  zipPath: string,
  destDir: string,
): readonly string[] {
  return ["-xk", zipPath, destDir];
}

/** Returns `/usr/bin/codesign` args for `Todo.app` WITHOUT `--deep` (`Q2`). */
export function buildAppCodesignArgs(
  appPath: string,
  options?: { readonly identity?: string; readonly entitlementsPath?: string },
): readonly string[] {
  if (options?.identity === undefined)
    return ["--force", "--sign", "-", appPath];
  const identity = options.identity.trim();
  if (!identity) throw new Error("Signing identity must be non-empty.");
  return [
    "--force",
    "--options",
    "runtime",
    ...(options.entitlementsPath
      ? ["--entitlements", options.entitlementsPath]
      : []),
    "--sign",
    identity,
    appPath,
  ];
}

/** Returns `/usr/bin/hdiutil` arguments to package a compressed `.dmg` image. */
export function buildDmgCreateArgs(
  dmgStageDir: string,
  dmgPath: string,
  volumeName = ELECTRON_PRODUCT_NAME,
): readonly string[] {
  const srcArgs = ["create", "-volname", volumeName, "-srcfolder", dmgStageDir];
  return [...srcArgs, "-ov", "-format", "UDZO", dmgPath];
}

function readPlistStringValue(plistXml: string, key: string): string | null {
  const match = new RegExp(
    `<key>${key}</key>\\s*<string>([^<]*)</string>`,
    "u",
  ).exec(plistXml);
  return match?.[1] ?? null;
}

/** Verifies staged `Todo.app` bundle contents, `Q1`–`Q3` invariants, compiled icon assets, alert style, and machine-path cleanliness. */
export function verifyDesktopBundleLayout(
  appPath: string,
  options?: {
    readonly expectedBuildId?: string;
    readonly expectedContractId?: string;
  },
): {
  readonly appManifest: PackagedAppManifest;
  readonly requiredPaths: readonly string[];
} {
  const requiredPaths = [
    ...desktopBundleTrackedFiles().map(([rel]) => rel),
    `Contents/MacOS/${ELECTRON_EXECUTABLE_NAME}`,
    "Contents/Resources/app/dist/desktop/main.cjs",
    "Contents/Resources/app/dist/desktop/preload.cjs",
    "Contents/Resources/app/dist/renderer/index.html",
  ] as const;

  for (const rel of requiredPaths) {
    if (!existsSync(join(appPath, rel)))
      throw new Error(`Missing required desktop bundle entry: ${rel}`);
  }
  if (
    existsSync(join(appPath, "Contents/Resources", ELECTRON_STOCK_ICON_FILE))
  ) {
    throw new Error(
      `Unexpected stock Electron icon left in bundle: Contents/Resources/${ELECTRON_STOCK_ICON_FILE}`,
    );
  }
  const carHeader = readFileSync(
    join(appPath, "Contents/Resources", ELECTRON_ASSETS_CAR_FILE),
  )
    .subarray(0, ASSETS_CAR_MAGIC.length)
    .toString("ascii");
  if (carHeader !== ASSETS_CAR_MAGIC) {
    throw new Error(
      `Invalid ${ELECTRON_ASSETS_CAR_FILE} header (expected ${ASSETS_CAR_MAGIC}): got ${JSON.stringify(carHeader)}.`,
    );
  }
  const iconHeader = readFileSync(
    join(appPath, "Contents/Resources", ELECTRON_ICON_FILE),
  )
    .subarray(0, 4)
    .toString("ascii");
  if (iconHeader !== ICNS_MAGIC) {
    throw new Error(
      `Invalid .icns header in Contents/Resources/${ELECTRON_ICON_FILE}: got ${JSON.stringify(iconHeader)}.`,
    );
  }
  const infoPlistText = readFileSync(
    join(appPath, "Contents/Info.plist"),
    "utf8",
  );
  for (const [key, expected] of [
    ["CFBundleIconFile", ELECTRON_ICON_NAME],
    ["CFBundleIconName", ELECTRON_ICON_NAME],
    ["NSUserNotificationAlertStyle", ELECTRON_NOTIFICATION_ALERT_STYLE],
  ] as const) {
    const actual = readPlistStringValue(infoPlistText, key);
    if (actual !== expected) {
      throw new Error(
        `Contents/Info.plist ${key} must be ${JSON.stringify(expected)}; got ${JSON.stringify(actual)}.`,
      );
    }
  }
  const appDir = join(appPath, "Contents/Resources/app");
  for (const dir of FORBIDDEN_APP_ENTRIES) {
    if (existsSync(join(appDir, dir))) {
      throw new Error(
        `Unexpected development directory in packaged app: Contents/Resources/app/${dir}`,
      );
    }
  }
  const leftover = readdirSync(join(appPath, "Contents/Resources/bin")).filter(
    (name) => /^\..*\.bun-build$/u.test(name),
  );
  if (leftover.length > 0) {
    throw new Error(
      `Unexpected .bun-build temporary files in Contents/Resources/bin: ${leftover.join(", ")}`,
    );
  }
  const appManifest = JSON.parse(
    readFileSync(join(appDir, "package.json"), "utf8"),
  ) as PackagedAppManifest;
  if (appManifest.name !== ELECTRON_USERDATA_NAME) {
    throw new Error(
      `Packaged app package.json name must be ${JSON.stringify(ELECTRON_USERDATA_NAME)}; got ${JSON.stringify(appManifest.name)}.`,
    );
  }
  if (appManifest.main !== "dist/desktop/main.cjs") {
    throw new Error(
      `Packaged app main mismatch: ${JSON.stringify(appManifest.main)}.`,
    );
  }
  if (
    options?.expectedBuildId &&
    appManifest.todoBuildId !== options.expectedBuildId
  ) {
    throw new Error(
      `Packaged app buildId mismatch: ${appManifest.todoBuildId}.`,
    );
  }
  if (
    options?.expectedContractId &&
    appManifest.todoContractId !== options.expectedContractId
  ) {
    throw new Error(
      `Packaged app contractId mismatch: ${appManifest.todoContractId}.`,
    );
  }
  for (const rel of [
    "Contents/Resources/app/package.json",
    `Contents/Resources/launchagent/${LAUNCH_AGENT_TEMPLATE_NAME}`,
    "Contents/Info.plist",
  ]) {
    if (MACHINE_PATH_PATTERN.test(readFileSync(join(appPath, rel), "utf8"))) {
      throw new Error(`Machine-specific path leaked into staged ${rel}.`);
    }
  }
  return { appManifest, requiredPaths };
}

/** Returns manifest-tracked relative paths & POSIX modes inside `Todo.app`. */
export function desktopBundleTrackedFiles(): ReadonlyArray<
  readonly [string, number]
> {
  return [
    ["Contents/Info.plist", 0o644],
    [`Contents/Resources/${ELECTRON_ASSETS_CAR_FILE}`, 0o644],
    [`Contents/Resources/${ELECTRON_ICON_FILE}`, 0o644],
    ["Contents/Resources/app/package.json", 0o644],
    [`Contents/Resources/launchagent/${LAUNCH_AGENT_TEMPLATE_NAME}`, 0o644],
    [`Contents/Resources/bin/${SIDECAR_NAME}`, 0o644],
    [`Contents/Resources/bin/${SERVER_BINARY_NAME}`, 0o755],
    [`Contents/Resources/bin/${CLI_BINARY_NAME}`, 0o755],
  ];
}

/** Builds a deterministic `manifest.json` object for the macOS Electron desktop package. */
export function buildDesktopManifest(
  input: Omit<
    DesktopReleaseManifest,
    "appName" | "bundleId" | "userDataName" | "executable"
  >,
): DesktopReleaseManifest {
  return {
    appName: ELECTRON_APP_NAME,
    bundleId: ELECTRON_BUNDLE_ID,
    userDataName: ELECTRON_USERDATA_NAME,
    executable: ELECTRON_EXECUTABLE_NAME,
    ...input,
    files: [...input.files].sort((a, b) => a.path.localeCompare(b.path)),
  };
}
