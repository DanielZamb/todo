import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { CONTRACT_ID } from "../packages/contract/src/contract-id.ts";
import sqlite from "../vendor/sqlite/manifest.json";
import { cleanBunBuildTemporaries } from "./compile.ts";
import {
  assertVersionAlignment,
  buildCodesignSignArgs,
  buildCodesignVerifyArgs,
  buildReleaseManifest,
  CLI_BINARY_NAME,
  CLI_FILE_MODE,
  formatSha256Sums,
  parseReleaseArgs,
  type ReleaseFileEntry,
  resolveReleaseBuildId,
  SERVER_BINARY_NAME,
  SERVER_FILE_MODE,
  SIDECAR_FILE_MODE,
  SIDECAR_NAME,
  verifyBinaryOtool,
  verifyDylibOtool,
  verifyManifestAndChecksums,
} from "./package-release-lib.ts";
import { createScratchDirectory } from "./scratch-directory.ts";

const sha256Hex = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

const formatOctalMode = (mode: number): string =>
  `0${(mode & 0o777).toString(8)}`;

function runCommand(
  command: string,
  args: readonly string[],
  options: {
    readonly cwd: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly stdio?: "pipe" | "inherit";
  },
): string {
  return execFileSync(command, [...args], {
    cwd: options.cwd,
    env: options.env ?? process.env,
    encoding: "utf8",
    stdio: options.stdio === "inherit" ? "inherit" : ["ignore", "pipe", "pipe"],
  });
}

function copyAtomic(from: string, to: string, mode: number): void {
  const parent = dirname(to);
  mkdirSync(parent, { recursive: true });
  const temp = `${to}.tmp.${crypto.randomUUID()}`;
  copyFileSync(from, temp);
  chmodSync(temp, mode);
  renameSync(temp, to);
}

function assertNoBunBuildFiles(binDir: string): void {
  const leftover = readdirSync(binDir).filter((name) =>
    /^\..*\.bun-build$/u.test(name),
  );
  if (leftover.length > 0) {
    throw new Error(
      `Unexpected .bun-build temporary files left in ${binDir}: ${leftover.join(", ")}`,
    );
  }
}

export function packageRelease(argv: readonly string[]): void {
  if (process.platform !== "darwin") {
    throw new Error(
      `Release packaging currently targets darwin only; got ${process.platform}.`,
    );
  }

  const repoRoot = join(import.meta.dirname, "..");
  const options = parseReleaseArgs(argv, {
    arch: process.arch,
    defaultOutRoot: join(repoRoot, "dist", "release"),
  });

  const gitHead = runCommand("git", ["rev-parse", "HEAD"], {
    cwd: repoRoot,
  }).trim();
  const gitStatusPorcelain = runCommand(
    "git",
    ["status", "--porcelain", "--untracked-files=normal"],
    { cwd: repoRoot },
  );
  const { buildId, gitCommit, dirty } = resolveReleaseBuildId({
    ...(options.buildId !== undefined
      ? { explicitBuildId: options.buildId }
      : {}),
    ...(process.env.TODO_BUILD_ID !== undefined
      ? { envBuildId: process.env.TODO_BUILD_ID }
      : {}),
    gitHead,
    gitStatusPorcelain,
    allowDirty: options.allowDirty,
  });

  const scratch = createScratchDirectory("todo-release-");
  try {
    const bundleStage = join(scratch.path, "bundle");
    const binStage = join(bundleStage, "bin");
    const sidecarPath = join(binStage, SIDECAR_NAME);
    const serverPath = join(binStage, SERVER_BINARY_NAME);
    const cliPath = join(binStage, CLI_BINARY_NAME);

    mkdirSync(binStage, { recursive: true, mode: 0o755 });

    // 1. Build vendored SQLite Engine dylib, server binary, and CLI binary with matching TODO_BUILD_ID.
    runCommand(
      "bun",
      ["--no-install", "scripts/build-sqlite.ts", sidecarPath],
      {
        cwd: repoRoot,
        stdio: "inherit",
      },
    );
    chmodSync(sidecarPath, SIDECAR_FILE_MODE);

    const compileEnv: NodeJS.ProcessEnv = {
      ...process.env,
      TODO_BUILD_ID: buildId,
    };
    runCommand(
      "bun",
      [
        "--no-install",
        "scripts/compile.ts",
        "apps/server/src/main.ts",
        serverPath,
      ],
      { cwd: repoRoot, env: compileEnv, stdio: "inherit" },
    );
    chmodSync(serverPath, SERVER_FILE_MODE);

    runCommand(
      "bun",
      ["--no-install", "scripts/compile.ts", "apps/cli/src/main.ts", cliPath],
      { cwd: repoRoot, env: compileEnv, stdio: "inherit" },
    );
    chmodSync(cliPath, CLI_FILE_MODE);

    cleanBunBuildTemporaries(binStage);
    assertNoBunBuildFiles(binStage);

    // 2. Mach-O linkage inspection & codesign verification / optional signing.
    if (!options.skipVerify) {
      verifyDylibOtool(
        runCommand("/usr/bin/otool", ["-L", sidecarPath], { cwd: binStage }),
        SIDECAR_NAME,
      );
      verifyBinaryOtool(
        runCommand("/usr/bin/otool", ["-L", serverPath], { cwd: binStage }),
        SERVER_BINARY_NAME,
      );
      verifyBinaryOtool(
        runCommand("/usr/bin/otool", ["-L", cliPath], { cwd: binStage }),
        CLI_BINARY_NAME,
      );
    }

    if (options.signIdentity !== undefined) {
      for (const artifact of [sidecarPath, serverPath, cliPath]) {
        runCommand(
          "/usr/bin/codesign",
          buildCodesignSignArgs(options.signIdentity, artifact),
          { cwd: binStage, stdio: "inherit" },
        );
      }
    }

    if (!options.skipVerify) {
      for (const artifact of [sidecarPath, serverPath, cliPath]) {
        runCommand("/usr/bin/codesign", buildCodesignVerifyArgs(artifact), {
          cwd: binStage,
        });
      }
    }

    // 3. Verify --version alignment (always after any codesign step so Bun's __BUN trailer stays intact).
    let cliVersionString = "0.1.0";
    if (!options.skipVerify || options.signIdentity !== undefined) {
      const verifyHome = join(scratch.path, "verify-home");
      const verifyTmp = join(scratch.path, "verify-tmp");
      const verifyAliasDir = join(scratch.path, "verify-alias");
      mkdirSync(verifyHome, { recursive: true, mode: 0o700 });
      mkdirSync(verifyTmp, { recursive: true, mode: 0o700 });
      mkdirSync(verifyAliasDir, { recursive: true, mode: 0o755 });
      const verifyEnv: NodeJS.ProcessEnv = {
        HOME: verifyHome,
        USERPROFILE: verifyHome,
        TMPDIR: verifyTmp,
        PATH: "/usr/bin:/bin",
      };

      const cliStdout = runCommand(cliPath, ["--version"], {
        cwd: verifyHome,
        env: verifyEnv,
      });
      const serverStdout = runCommand(serverPath, ["--version"], {
        cwd: verifyHome,
        env: verifyEnv,
      });
      const aligned = assertVersionAlignment({
        cliStdout,
        serverStdout,
        expectedBuild: buildId,
        expectedContract: CONTRACT_ID,
      });
      cliVersionString = aligned.cli.version;

      const cliSymlink = join(verifyAliasDir, CLI_BINARY_NAME);
      symlinkSync(cliPath, cliSymlink);
      const symlinkStdout = runCommand(cliSymlink, ["--version"], {
        cwd: verifyHome,
        env: verifyEnv,
      });
      if (symlinkStdout !== cliStdout) {
        throw new Error(
          `Symlinked CLI --version output differed: ${JSON.stringify(symlinkStdout)} vs ${JSON.stringify(cliStdout)}`,
        );
      }
    }

    // 4. Write manifest.json and SHA256SUMS, then verify with shasum.
    const artifacts: ReadonlyArray<{
      readonly relPath: string;
      readonly fullPath: string;
      readonly mode: number;
    }> = [
      {
        relPath: `bin/${CLI_BINARY_NAME}`,
        fullPath: cliPath,
        mode: CLI_FILE_MODE,
      },
      {
        relPath: `bin/${SERVER_BINARY_NAME}`,
        fullPath: serverPath,
        mode: SERVER_FILE_MODE,
      },
      {
        relPath: `bin/${SIDECAR_NAME}`,
        fullPath: sidecarPath,
        mode: SIDECAR_FILE_MODE,
      },
    ];

    const manifestFiles: ReleaseFileEntry[] = artifacts.map(
      ({ relPath, fullPath, mode }) => {
        const bytes = readFileSync(fullPath);
        return {
          path: relPath,
          sha256: sha256Hex(bytes),
          bytes: lstatSync(fullPath).size,
          mode: formatOctalMode(mode),
        };
      },
    );

    const manifest = buildReleaseManifest({
      version: cliVersionString,
      buildId,
      gitCommit,
      dirty,
      contractId: CONTRACT_ID,
      platform: process.platform,
      arch: process.arch,
      sqliteVersion: sqlite.version,
      sqliteSourceId: sqlite.sourceId,
      signedIdentity: options.signIdentity ?? null,
      files: manifestFiles,
    });
    const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
    const manifestPath = join(bundleStage, "manifest.json");
    writeFileSync(manifestPath, manifestJson, { mode: 0o644 });
    chmodSync(manifestPath, 0o644);
    const manifestSha256 = sha256Hex(Buffer.from(manifestJson, "utf8"));

    const sumsText = formatSha256Sums([
      ...manifestFiles.map(({ path, sha256 }) => ({ path, sha256 })),
      { path: "manifest.json", sha256: manifestSha256 },
    ]);
    const sumsPath = join(bundleStage, "SHA256SUMS");
    writeFileSync(sumsPath, sumsText, { mode: 0o644 });
    chmodSync(sumsPath, 0o644);

    verifyManifestAndChecksums(manifest, sumsText, manifestSha256);
    if (!options.skipVerify) {
      runCommand("/usr/bin/shasum", ["-a", "256", "-c", "SHA256SUMS"], {
        cwd: bundleStage,
      });
    }

    // 5. Stage files atomically into `--out` and optionally produce `.tar.gz`.
    const outBinDir = join(options.outDir, "bin");
    mkdirSync(outBinDir, { recursive: true });
    for (const { relPath, fullPath, mode } of artifacts) {
      copyAtomic(fullPath, join(options.outDir, relPath), mode);
    }
    copyAtomic(manifestPath, join(options.outDir, "manifest.json"), 0o644);
    copyAtomic(sumsPath, join(options.outDir, "SHA256SUMS"), 0o644);
    cleanBunBuildTemporaries(outBinDir);
    assertNoBunBuildFiles(outBinDir);

    if (options.tarballPath !== undefined) {
      mkdirSync(dirname(options.tarballPath), { recursive: true });
      runCommand(
        "/usr/bin/tar",
        [
          "-czf",
          options.tarballPath,
          "-C",
          dirname(options.outDir),
          basename(options.outDir),
        ],
        { cwd: repoRoot },
      );
    }

    process.stdout.write(
      `${JSON.stringify({
        outDir: options.outDir,
        buildId,
        contractId: CONTRACT_ID,
        dirty,
        tarballPath: options.tarballPath ?? null,
      })}\n`,
    );
  } finally {
    scratch.remove();
  }
}

if (import.meta.main) {
  packageRelease(process.argv.slice(2));
}
