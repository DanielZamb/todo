import { join, parse, resolve } from "node:path";

/** Valid release build ID pattern: 8-64 lowercase hex characters or "dev". */
export const RELEASE_BUILD_ID_PATTERN = /^(?:[0-9a-f]{8,64}|dev)$/u;
export const GIT_SHA_PATTERN = /^[0-9a-f]{40}$/u;
export const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/u;

export const ALLOWED_SYSTEM_LIBRARY_PREFIXES = [
  "/usr/lib/",
  "/System/Library/",
] as const;

export const CLI_BINARY_NAME = "todo";
export const SERVER_BINARY_NAME = "todo-server";
export const SIDECAR_NAME = "libtodo-sqlite3.dylib";
export const CLI_FILE_MODE = 0o755;
export const SERVER_FILE_MODE = 0o755;
export const SIDECAR_FILE_MODE = 0o644;

export interface ReleaseCliOptions {
  readonly outDir: string;
  readonly tarballPath?: string;
  readonly allowDirty: boolean;
  readonly buildId?: string;
  readonly signIdentity?: string;
  readonly skipVerify: boolean;
}

export interface ParsedCliVersion {
  readonly version: string;
  readonly build: string;
  readonly contract: string;
}

export interface ParsedServerVersion {
  readonly build: string;
  readonly contract: string;
}

export interface ReleaseFileEntry {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly mode: string;
}

export interface ReleaseManifest {
  readonly version: string;
  readonly buildId: string;
  readonly gitCommit: string;
  readonly dirty: boolean;
  readonly contractId: string;
  readonly platform: string;
  readonly arch: string;
  readonly sqliteVersion: string;
  readonly sqliteSourceId: string;
  readonly signedIdentity: string | null;
  readonly files: readonly ReleaseFileEntry[];
}

export interface OtoolCheckResult {
  readonly installId: string;
  readonly dependencies: readonly string[];
}

/** Returns true if `value` is a valid release build identifier. */
export function isValidBuildId(value: string): boolean {
  return RELEASE_BUILD_ID_PATTERN.test(value);
}

/** Parses CLI flags for `scripts/package-release.ts`. */
export function parseReleaseArgs(
  argv: readonly string[],
  defaults: { readonly arch: string; readonly defaultOutRoot: string },
): ReleaseCliOptions {
  let outDir = resolve(defaults.defaultOutRoot, `todo-darwin-${defaults.arch}`);
  let tarballRequested = false;
  let tarballPath: string | undefined;
  let allowDirty = false;
  let buildId: string | undefined;
  let signIdentity: string | undefined;
  let skipVerify = false;

  const takeValue = (flag: string, index: number, inline?: string) => {
    if (inline !== undefined) {
      if (inline.length === 0)
        throw new Error(`${flag} requires a non-empty value.`);
      return { value: inline, nextIndex: index };
    }
    const next = argv[index + 1];
    if (next === undefined || next.length === 0 || next.startsWith("-")) {
      throw new Error(`${flag} requires a value.`);
    }
    return { value: next, nextIndex: index + 1 };
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;
    const eq = arg.indexOf("=");
    const flag = eq >= 0 ? arg.slice(0, eq) : arg;
    const inline = eq >= 0 ? arg.slice(eq + 1) : undefined;

    if (flag === "--out") {
      const taken = takeValue("--out", index, inline);
      const resolved = resolve(taken.value);
      if (resolved === parse(resolved).root) {
        throw new Error("Refusing to write release output to '/'.");
      }
      outDir = resolved;
      index = taken.nextIndex;
      continue;
    }
    if (flag === "--tarball") {
      tarballRequested = true;
      if (inline !== undefined) {
        if (inline.length === 0)
          throw new Error("--tarball= requires a non-empty path.");
        tarballPath = resolve(inline);
      } else {
        const next = argv[index + 1];
        if (next !== undefined && !next.startsWith("-")) {
          tarballPath = resolve(next);
          index += 1;
        }
      }
      continue;
    }
    if (flag === "--allow-dirty" && inline === undefined) {
      allowDirty = true;
      continue;
    }
    if (flag === "--build-id") {
      const taken = takeValue("--build-id", index, inline);
      buildId = taken.value;
      index = taken.nextIndex;
      continue;
    }
    if (flag === "--sign") {
      const taken = takeValue("--sign", index, inline);
      signIdentity = taken.value;
      index = taken.nextIndex;
      continue;
    }
    if (flag === "--skip-verify" && inline === undefined) {
      skipVerify = true;
      continue;
    }
    throw new Error(`Unknown or malformed release packaging option: ${arg}`);
  }

  const finalTarball = tarballRequested
    ? (tarballPath ?? `${outDir}.tar.gz`)
    : undefined;

  return {
    outDir,
    allowDirty,
    skipVerify,
    ...(finalTarball !== undefined ? { tarballPath: finalTarball } : {}),
    ...(buildId !== undefined ? { buildId } : {}),
    ...(signIdentity !== undefined ? { signIdentity } : {}),
  };
}

/** Resolves build metadata while failing closed on a dirty git tree unless `--allow-dirty` is set. */
export function resolveReleaseBuildId(input: {
  readonly explicitBuildId?: string;
  readonly envBuildId?: string;
  readonly gitHead: string;
  readonly gitStatusPorcelain: string;
  readonly allowDirty: boolean;
}): {
  readonly buildId: string;
  readonly gitCommit: string;
  readonly dirty: boolean;
} {
  const dirty = input.gitStatusPorcelain.trim().length > 0;
  if (dirty && !input.allowDirty) {
    throw new Error(
      "Refusing to package a dirty git working tree; commit or stash changes, or pass --allow-dirty.",
    );
  }
  const gitCommit = input.gitHead.trim();
  if (!GIT_SHA_PATTERN.test(gitCommit)) {
    throw new Error(
      `Expected 40-character lowercase hex git HEAD commit, got ${JSON.stringify(gitCommit)}.`,
    );
  }
  const candidate = input.explicitBuildId ?? input.envBuildId ?? gitCommit;
  if (!isValidBuildId(candidate)) {
    throw new Error(
      `Invalid build ID ${JSON.stringify(candidate)}: expected 8-64 lowercase hex characters or "dev".`,
    );
  }
  return { buildId: candidate, gitCommit, dirty };
}

/** Parses `todo --version` output, preserving candidate 15's CLI version line format. */
export function parseCliVersionLine(stdout: string): ParsedCliVersion | null {
  const match = /^todo (\S+) build=(\S+) contract=(\S+)\r?\n?$/u.exec(stdout);
  if (
    match?.[1] === undefined ||
    match[2] === undefined ||
    match[3] === undefined
  ) {
    return null;
  }
  return { version: match[1], build: match[2], contract: match[3] };
}

/** Parses `todo-server --version` output cleanly (matching `parseServerVersion`). */
export function parseServerVersionLine(
  stdout: string,
): ParsedServerVersion | null {
  const match = /^todo-server build=(\S+) contract=(\S+)\r?\n?$/u.exec(stdout);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  return { build: match[1], contract: match[2] };
}

/** Asserts CLI and server `--version` outputs share the exact expected build ID and contract ID. */
export function assertVersionAlignment(input: {
  readonly cliStdout: string;
  readonly serverStdout: string;
  readonly expectedBuild: string;
  readonly expectedContract: string;
}): {
  readonly cli: ParsedCliVersion;
  readonly server: ParsedServerVersion;
} {
  const cli = parseCliVersionLine(input.cliStdout);
  if (cli === null) {
    throw new Error(
      `Malformed CLI --version output: ${JSON.stringify(input.cliStdout)}`,
    );
  }
  const server = parseServerVersionLine(input.serverStdout);
  if (server === null) {
    throw new Error(
      `Malformed server --version output: ${JSON.stringify(input.serverStdout)}`,
    );
  }
  if (cli.build !== input.expectedBuild) {
    throw new Error(
      `CLI build mismatch: expected ${input.expectedBuild}, got ${cli.build}`,
    );
  }
  if (server.build !== input.expectedBuild) {
    throw new Error(
      `Server build mismatch: expected ${input.expectedBuild}, got ${server.build}`,
    );
  }
  if (cli.build !== server.build) {
    throw new Error(
      `CLI/server build mismatch: ${cli.build} vs ${server.build}`,
    );
  }
  if (cli.contract !== input.expectedContract) {
    throw new Error(
      `CLI contract mismatch: expected ${input.expectedContract}, got ${cli.contract}`,
    );
  }
  if (server.contract !== input.expectedContract) {
    throw new Error(
      `Server contract mismatch: expected ${input.expectedContract}, got ${server.contract}`,
    );
  }
  return { cli, server };
}

/** Parses `otool -L <mach-o>` output into library path entries (stripping header and version trailer). */
export function parseOtoolLines(stdout: string): readonly string[] {
  const lines = stdout
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0 || !lines[0]?.endsWith(":")) {
    throw new Error(
      `Unexpected otool -L output header: ${JSON.stringify(lines[0] ?? "")}`,
    );
  }
  return lines.slice(1).map((line) => {
    const paren = line.indexOf(" (compatibility version");
    return (paren >= 0 ? line.slice(0, paren) : line).trim();
  });
}

/** Returns true only for Apple system libraries in `/usr/lib/` or `/System/Library/`. */
export function isAllowedSystemLibrary(libraryPath: string): boolean {
  return ALLOWED_SYSTEM_LIBRARY_PREFIXES.some((prefix) =>
    libraryPath.startsWith(prefix),
  );
}

/** Verifies the vendored SQLite dylib's install ID (`@loader_path/libtodo-sqlite3.dylib`) and system-only dependencies. */
export function verifyDylibOtool(
  stdout: string,
  sidecarName: string = SIDECAR_NAME,
): OtoolCheckResult {
  const entries = parseOtoolLines(stdout);
  const installId = entries[0];
  const expectedInstallId = `@loader_path/${sidecarName}`;
  if (installId !== expectedInstallId) {
    throw new Error(
      `Expected dylib install ID ${expectedInstallId}, got ${JSON.stringify(installId ?? "")}.`,
    );
  }
  const dependencies = entries.slice(1);
  const disallowed = dependencies.filter((dep) => !isAllowedSystemLibrary(dep));
  if (disallowed.length > 0) {
    throw new Error(
      `Disallowed non-system dylib dependencies in ${sidecarName}: ${disallowed.join(", ")}`,
    );
  }
  return { installId, dependencies };
}

/** Verifies a compiled Mach-O executable references only `/usr/lib/` or `/System/Library/` dynamic libraries. */
export function verifyBinaryOtool(
  stdout: string,
  binaryLabel: string,
): readonly string[] {
  const dependencies = parseOtoolLines(stdout);
  const disallowed = dependencies.filter((dep) => !isAllowedSystemLibrary(dep));
  if (disallowed.length > 0) {
    throw new Error(
      `Disallowed non-system dylib dependencies in ${binaryLabel}: ${disallowed.join(", ")}`,
    );
  }
  return dependencies;
}

/** Returns `/usr/bin/codesign` arguments to verify an executable or dylib without mutating its trailer. */
export function buildCodesignVerifyArgs(targetPath: string): readonly string[] {
  return ["--verify", "--strict", targetPath];
}

/** Returns `/usr/bin/codesign` arguments to apply an explicit signing identity (`--sign <identity>`). */
export function buildCodesignSignArgs(
  identity: string,
  targetPath: string,
): readonly string[] {
  if (identity.trim().length === 0) {
    throw new Error("Signing identity must be non-empty.");
  }
  return ["--force", "--sign", identity, targetPath];
}

const isSafeRelativePath = (path: string) =>
  path.length > 0 &&
  !path.startsWith("/") &&
  !path.split("/").some((segment) => segment === "" || segment === "..") &&
  !path.includes("\\");

/** Formats sorted SHA-256 checksum entries in canonical `shasum -a 256` format (`<sha256>  <path>`). */
export function formatSha256Sums(
  entries: ReadonlyArray<{ readonly path: string; readonly sha256: string }>,
): string {
  const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path));
  const lines = sorted.map(({ path, sha256 }) => {
    if (!isSafeRelativePath(path)) {
      throw new Error(
        `Invalid relative checksum path: ${JSON.stringify(path)}`,
      );
    }
    if (!SHA256_HEX_PATTERN.test(sha256)) {
      throw new Error(`Invalid SHA-256 digest for ${path}: ${sha256}`);
    }
    return `${sha256}  ${path}`;
  });
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}

/** Parses canonical `SHA256SUMS` lines (`<64-hex>  <path>`). */
export function parseSha256Sums(
  text: string,
): ReadonlyArray<{ readonly path: string; readonly sha256: string }> {
  const lines = text.split(/\r?\n/u).filter((line) => line.length > 0);
  return lines.map((line) => {
    const match = /^([0-9a-f]{64}) {2}(\S.*)$/u.exec(line);
    if (match?.[1] === undefined || match[2] === undefined) {
      throw new Error(`Malformed SHA256SUMS line: ${JSON.stringify(line)}`);
    }
    if (!isSafeRelativePath(match[2])) {
      throw new Error(`Unsafe path in SHA256SUMS: ${JSON.stringify(match[2])}`);
    }
    return { sha256: match[1], path: match[2] };
  });
}

/** Builds a deterministic `manifest.json` object for a macOS release bundle. */
export function buildReleaseManifest(input: {
  readonly version: string;
  readonly buildId: string;
  readonly gitCommit: string;
  readonly dirty: boolean;
  readonly contractId: string;
  readonly platform: string;
  readonly arch: string;
  readonly sqliteVersion: string;
  readonly sqliteSourceId: string;
  readonly signedIdentity: string | null;
  readonly files: readonly ReleaseFileEntry[];
}): ReleaseManifest {
  return {
    version: input.version,
    buildId: input.buildId,
    gitCommit: input.gitCommit,
    dirty: input.dirty,
    contractId: input.contractId,
    platform: input.platform,
    arch: input.arch,
    sqliteVersion: input.sqliteVersion,
    sqliteSourceId: input.sqliteSourceId,
    signedIdentity: input.signedIdentity,
    files: [...input.files].sort((a, b) => a.path.localeCompare(b.path)),
  };
}

/** Verifies `manifest.json` entries and `manifestSha256` match `SHA256SUMS` 1-to-1. */
export function verifyManifestAndChecksums(
  manifest: ReleaseManifest,
  sumsText: string,
  manifestSha256: string,
): void {
  const expected = new Map<string, string>();
  for (const file of manifest.files) {
    expected.set(file.path, file.sha256);
  }
  expected.set("manifest.json", manifestSha256);

  const actualEntries = parseSha256Sums(sumsText);
  if (actualEntries.length !== expected.size) {
    throw new Error(
      `SHA256SUMS entry count mismatch: expected ${expected.size}, got ${actualEntries.length}.`,
    );
  }
  const seen = new Set<string>();
  for (const { path, sha256 } of actualEntries) {
    if (seen.has(path)) {
      throw new Error(`Duplicate SHA256SUMS entry: ${path}`);
    }
    seen.add(path);
    const expectedHash = expected.get(path);
    if (expectedHash === undefined) {
      throw new Error(`Unexpected SHA256SUMS entry: ${path}`);
    }
    if (expectedHash !== sha256) {
      throw new Error(
        `Checksum mismatch for ${path}: expected ${expectedHash}, got ${sha256}.`,
      );
    }
  }
}

/** Formats the default macOS release bundle folder name for `arch`. */
export function defaultBundleDirectory(outRoot: string, arch: string): string {
  return join(outRoot, `todo-darwin-${arch}`);
}
