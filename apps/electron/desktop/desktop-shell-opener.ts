import { execFile as execFileCallback } from "node:child_process";
import { extname, isAbsolute } from "node:path";

export const OBSIDIAN_BUNDLE_ID = "md.obsidian";

const BUNDLE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const LAUNCH_SERVICES_TIMEOUT_MS = 10_000;
const LAUNCH_SERVICES_NOT_FOUND_PATTERN =
  /unable to find application|cannot find application|kLSApplicationNotFoundErr|-10814/iu;

export type BundleApplicationOpenResult =
  | { readonly kind: "opened" }
  | { readonly kind: "not_installed" }
  | { readonly kind: "failed"; readonly message: string };

export type BundleApplicationOpener = {
  readonly openWithBundleId: (
    bundleId: string,
    filePath: string,
  ) => Promise<BundleApplicationOpenResult>;
};

export type ExecFileRunner = (
  file: string,
  args: readonly string[],
  options: { readonly timeout: number },
) => Promise<{ readonly stdout: string; readonly stderr: string }>;

/** Returns true when `filePath` has a `.md` extension (case-insensitive, covering `.md` and `.MD`). */
export function isMarkdownAttachmentPath(filePath: string): boolean {
  return extname(filePath).toLowerCase() === ".md";
}

function defaultExecFile(
  file: string,
  args: readonly string[],
  options: { readonly timeout: number },
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolve, reject) => {
    execFileCallback(
      file,
      [...args],
      { timeout: options.timeout, encoding: "utf8" },
      (error, stdout, stderr) => {
        if (error) {
          const attached = Object.assign(error, {
            stdout: typeof stdout === "string" ? stdout : "",
            stderr: typeof stderr === "string" ? stderr : "",
          });
          reject(attached);
          return;
        }
        resolve({
          stdout: typeof stdout === "string" ? stdout : "",
          stderr: typeof stderr === "string" ? stderr : "",
        });
      },
    );
  });
}

function errorText(error: unknown): string {
  if (typeof error !== "object" || error === null) return String(error);
  const stderr =
    "stderr" in error && typeof error.stderr === "string" ? error.stderr : "";
  const message =
    "message" in error && typeof error.message === "string"
      ? error.message
      : "";
  return `${stderr}\n${message}`.trim();
}

/** Detects Launch Services missing-application errors (`-10814` / `kLSApplicationNotFoundErr`). */
export function isLaunchServicesBundleNotFound(error: unknown): boolean {
  return LAUNCH_SERVICES_NOT_FOUND_PATTERN.test(errorText(error));
}

function isSafeOpenTarget(bundleId: string, filePath: string): boolean {
  return (
    BUNDLE_ID_PATTERN.test(bundleId) &&
    filePath.length > 0 &&
    !filePath.includes("\0") &&
    isAbsolute(filePath)
  );
}

/**
 * Wraps an explicit two-step application lookup + bundle opener for deterministic unit tests
 * and custom Launch Services resolvers without touching shell interpolation or osascript.
 */
export function createBundleApplicationOpener(deps: {
  readonly lookupApplicationForBundleId: (
    bundleId: string,
  ) => Promise<string | null | undefined> | string | null | undefined;
  readonly openFileWithBundleId: (
    bundleId: string,
    filePath: string,
    appPath: string,
  ) => Promise<void> | void;
}): BundleApplicationOpener {
  return {
    async openWithBundleId(
      bundleId: string,
      filePath: string,
    ): Promise<BundleApplicationOpenResult> {
      if (!isSafeOpenTarget(bundleId, filePath)) {
        return { kind: "failed", message: "Could not open Attachment." };
      }
      try {
        const appPath = await deps.lookupApplicationForBundleId(bundleId);
        if (typeof appPath !== "string" || appPath.trim().length === 0) {
          return { kind: "not_installed" };
        }
        await deps.openFileWithBundleId(bundleId, filePath, appPath);
        return { kind: "opened" };
      } catch (error) {
        if (isLaunchServicesBundleNotFound(error)) {
          return { kind: "not_installed" };
        }
        return { kind: "failed", message: "Could not open Attachment." };
      }
    },
  };
}

/**
 * macOS Launch Services bundle opener invoking `/usr/bin/open -b <bundleId> <filePath>` via
 * `execFile` (zero shell interpolation, zero AppleScript/TCC automation prompts).
 */
export function createMacLaunchServicesOpener(options?: {
  readonly platform?: NodeJS.Platform;
  readonly execFile?: ExecFileRunner;
}): BundleApplicationOpener {
  const platform = options?.platform ?? process.platform;
  const run = options?.execFile ?? defaultExecFile;

  return {
    async openWithBundleId(
      bundleId: string,
      filePath: string,
    ): Promise<BundleApplicationOpenResult> {
      if (platform !== "darwin") {
        return { kind: "not_installed" };
      }
      if (!isSafeOpenTarget(bundleId, filePath)) {
        return { kind: "failed", message: "Could not open Attachment." };
      }
      try {
        await run("/usr/bin/open", ["-b", bundleId, filePath], {
          timeout: LAUNCH_SERVICES_TIMEOUT_MS,
        });
        return { kind: "opened" };
      } catch (error) {
        if (isLaunchServicesBundleNotFound(error)) {
          return { kind: "not_installed" };
        }
        return { kind: "failed", message: "Could not open Attachment." };
      }
    },
  };
}
