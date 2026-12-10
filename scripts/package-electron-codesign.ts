import { lstatSync, readdirSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { buildAppCodesignArgs } from "./package-electron-lib.ts";

export const ELECTRON_FRAMEWORKS_REL = "Contents/Frameworks";
export const ELECTRON_MAIN_FRAMEWORK_NAME = "Electron Framework.framework";
export const ELECTRON_MAIN_FRAMEWORK_REL =
  "Contents/Frameworks/Electron Framework.framework";

export type CodesignTargetTier = "binary" | "framework" | "helper-app" | "app";

export type CodesignStep = {
  readonly tier: CodesignTargetTier;
  readonly targetPath: string;
  readonly args: readonly string[];
};

export type DiscoveredFrameworkTargets = {
  readonly binaries: readonly string[];
  readonly frameworks: readonly string[];
  readonly helperApps: readonly string[];
};

type WalkContext = {
  readonly enclosingFramework?: {
    readonly dir: string;
    readonly stem: string;
  };
  readonly enclosingApp?: { readonly dir: string; readonly stem: string };
};

const codePointCompare = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

const pathDepth = (targetPath: string): number => targetPath.split(sep).length;

const compareInsideOutPaths = (a: string, b: string): number => {
  const depthDiff = pathDepth(b) - pathDepth(a);
  return depthDiff !== 0 ? depthDiff : codePointCompare(a, b);
};

const isFrameworkMainBinary = (
  filePath: string,
  enclosing?: { readonly dir: string; readonly stem: string },
): boolean => {
  if (!enclosing) return false;
  const parts = relative(enclosing.dir, filePath).split(sep);
  return (
    (parts.length === 1 && parts[0] === enclosing.stem) ||
    (parts.length === 3 &&
      parts[0] === "Versions" &&
      parts[2] === enclosing.stem)
  );
};

const isAppMainBinary = (
  filePath: string,
  enclosing?: { readonly dir: string; readonly stem: string },
): boolean => {
  if (!enclosing) return false;
  const parts = relative(enclosing.dir, filePath).split(sep);
  return (
    parts.length === 3 &&
    parts[0] === "Contents" &&
    parts[1] === "MacOS" &&
    parts[2] === enclosing.stem
  );
};

const isSignableMachOFile = (name: string, mode: number): boolean =>
  name.endsWith(".dylib") || name.endsWith(".so") || (mode & 0o111) !== 0;

/**
 * Discovers nested signable Mach-O binaries, frameworks, and helper bundles
 * under `Contents/Frameworks/` while skipping every symlink (`Versions/Current`).
 */
export function discoverFrameworkCodesignTargets(
  appPath: string,
): DiscoveredFrameworkTargets {
  const frameworksRoot = join(appPath, ELECTRON_FRAMEWORKS_REL);
  let rootStat: ReturnType<typeof lstatSync>;
  try {
    rootStat = lstatSync(frameworksRoot);
  } catch {
    return { binaries: [], frameworks: [], helperApps: [] };
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    return { binaries: [], frameworks: [], helperApps: [] };
  }

  const binaries: string[] = [];
  const frameworks: string[] = [];
  const helperApps: string[] = [];

  const visit = (dir: string, ctx: WalkContext): void => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      codePointCompare(a.name, b.name),
    );
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      const stat = lstatSync(fullPath);
      // Skip symlinks (Versions/Current, top-level framework aliases) to avoid re-signing aliases.
      if (stat.isSymbolicLink()) continue;

      if (stat.isDirectory()) {
        if (entry.name === "_CodeSignature" || entry.name.endsWith(".lproj")) {
          continue;
        }
        if (entry.name.endsWith(".framework")) {
          frameworks.push(fullPath);
          visit(fullPath, {
            enclosingFramework: {
              dir: fullPath,
              stem: entry.name.slice(0, -".framework".length),
            },
          });
        } else if (entry.name.endsWith(".app")) {
          helperApps.push(fullPath);
          visit(fullPath, {
            enclosingApp: {
              dir: fullPath,
              stem: entry.name.slice(0, -".app".length),
            },
          });
        } else {
          visit(fullPath, ctx);
        }
        continue;
      }

      if (!stat.isFile()) continue;
      if (isFrameworkMainBinary(fullPath, ctx.enclosingFramework)) continue;
      if (isAppMainBinary(fullPath, ctx.enclosingApp)) continue;
      if (isSignableMachOFile(entry.name, stat.mode)) binaries.push(fullPath);
    }
  };

  visit(frameworksRoot, {});

  binaries.sort(compareInsideOutPaths);
  frameworks.sort((a, b) => {
    const depthDiff = pathDepth(b) - pathDepth(a);
    if (depthDiff !== 0) return depthDiff;
    const mainDiff =
      (basename(a) === ELECTRON_MAIN_FRAMEWORK_NAME ? 1 : 0) -
      (basename(b) === ELECTRON_MAIN_FRAMEWORK_NAME ? 1 : 0);
    return mainDiff !== 0 ? mainDiff : codePointCompare(a, b);
  });
  helperApps.sort(compareInsideOutPaths);

  return { binaries, frameworks, helperApps };
}

/**
 * Builds an inside-out `/usr/bin/codesign` execution plan without `--deep`.
 * Leaves `Contents/Resources/bin/*` untouched so compiled Bun payloads remain intact.
 */
export function buildInsideOutCodesignPlan(
  appPath: string,
  options?: { readonly identity?: string; readonly entitlementsPath?: string },
): readonly CodesignStep[] {
  if (options?.identity === undefined) {
    return [
      { tier: "app", targetPath: appPath, args: buildAppCodesignArgs(appPath) },
    ];
  }
  const identity = options.identity.trim();
  if (!identity) throw new Error("Signing identity must be non-empty.");
  const entitlementsPath = options.entitlementsPath?.trim();
  if (!entitlementsPath) {
    throw new Error(
      "Entitlements path is required when signing with a Hardened Runtime identity.",
    );
  }

  const discovered = discoverFrameworkCodesignTargets(appPath);
  const runtimeArgs = (targetPath: string): readonly string[] => [
    "--force",
    "--options",
    "runtime",
    "--sign",
    identity,
    targetPath,
  ];
  const entitledArgs = (targetPath: string): readonly string[] =>
    buildAppCodesignArgs(targetPath, { identity, entitlementsPath });

  return [
    ...discovered.binaries.map((targetPath) => ({
      tier: "binary" as const,
      targetPath,
      args: runtimeArgs(targetPath),
    })),
    ...discovered.frameworks.map((targetPath) => ({
      tier: "framework" as const,
      targetPath,
      args: runtimeArgs(targetPath),
    })),
    ...discovered.helperApps.map((targetPath) => ({
      tier: "helper-app" as const,
      targetPath,
      args: entitledArgs(targetPath),
    })),
    {
      tier: "app" as const,
      targetPath: appPath,
      args: entitledArgs(appPath),
    },
  ];
}

/** Runs each step of a `codesign` plan sequentially in inside-out order. */
export function runCodesignPlan(
  steps: readonly CodesignStep[],
  exec: (args: readonly string[]) => void,
): void {
  for (const step of steps) exec(step.args);
}

/** Returns `/usr/bin/codesign` args for recursive strict bundle signature verification. */
export function buildDeepCodesignVerifyArgs(
  appPath: string,
): readonly string[] {
  return ["--verify", "--deep", "--strict", "--verbose=2", appPath];
}

/** Returns `/usr/bin/codesign` args to display signing authority and TeamIdentifier metadata. */
export function buildCodesignDisplayArgs(
  targetPath: string,
): readonly string[] {
  return ["-dvv", targetPath];
}

/** Parses non-empty `TeamIdentifier=<id>` from combined `codesign -dvv` output. */
export function parseCodesignTeamIdentifier(output: string): string | null {
  for (const line of output.split(/\r?\n/u)) {
    const match = /^TeamIdentifier=(.+)$/u.exec(line);
    if (!match?.[1]) continue;
    const value = match[1].trim();
    if (value.length === 0 || value.toLowerCase() === "not set") return null;
    return value;
  }
  return null;
}

/** Asserts outer `Todo.app` and `Electron Framework.framework` share a non-empty TeamIdentifier. */
export function assertTeamIdentifierParity(input: {
  readonly appPath: string;
  readonly appDisplayOutput: string;
  readonly frameworkPath: string;
  readonly frameworkDisplayOutput: string;
}): { readonly teamIdentifier: string } {
  const appTeam = parseCodesignTeamIdentifier(input.appDisplayOutput);
  if (!appTeam) {
    throw new Error(
      `Missing or unset TeamIdentifier in signed app: ${input.appPath}`,
    );
  }
  const frameworkTeam = parseCodesignTeamIdentifier(
    input.frameworkDisplayOutput,
  );
  if (!frameworkTeam) {
    throw new Error(
      `Missing or unset TeamIdentifier in signed framework: ${input.frameworkPath}`,
    );
  }
  if (appTeam !== frameworkTeam) {
    throw new Error(
      `TeamIdentifier mismatch between ${input.appPath} (${appTeam}) and ${input.frameworkPath} (${frameworkTeam}).`,
    );
  }
  return { teamIdentifier: appTeam };
}
