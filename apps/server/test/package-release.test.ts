import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { CONTRACT_ID } from "@todo/contract";
import {
  formatServerVersion,
  parseServerVersion,
} from "@todo/contract/lifecycle";
import {
  cleanBunBuildTemporaries,
  isValidBuildId as isValidCompileBuildId,
  resolveCompileBuildId,
} from "../../../scripts/compile.ts";
import {
  assertVersionAlignment,
  buildCodesignSignArgs,
  buildCodesignVerifyArgs,
  buildReleaseManifest,
  formatSha256Sums,
  isAllowedSystemLibrary,
  isValidBuildId,
  parseCliVersionLine,
  parseReleaseArgs,
  parseServerVersionLine,
  parseSha256Sums,
  resolveReleaseBuildId,
  verifyBinaryOtool,
  verifyDylibOtool,
  verifyManifestAndChecksums,
} from "../../../scripts/package-release-lib.ts";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { canLinkFiles } from "../../../scripts/test-files.ts";

const sampleSha = "0123456789abcdef0123456789abcdef01234567";
const sampleDigestA =
  "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const sampleDigestB =
  "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const sampleDigestM =
  "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

describe("release packaging helpers", () => {
  let scratch: ReturnType<typeof createScratchDirectory>;

  beforeAll(() => {
    scratch = createScratchDirectory("pkg-release-lib-");
  });

  afterAll(() => {
    scratch?.remove();
  });

  it("validates TODO_BUILD_ID strictly across package-release-lib and compile helpers", () => {
    for (const valid of [
      "deadbeef",
      sampleSha,
      "0123456789abcdef".repeat(4),
      "dev",
    ]) {
      expect(isValidBuildId(valid), valid).toBe(true);
      expect(isValidCompileBuildId(valid), valid).toBe(true);
    }

    for (const invalid of [
      "",
      "1234567",
      "DEADBEEF",
      "dev-1",
      "deadbeef ",
      "not-hex!",
      "$(id)",
      "0".repeat(65),
    ]) {
      expect(isValidBuildId(invalid), invalid).toBe(false);
      expect(isValidCompileBuildId(invalid), invalid).toBe(false);
    }

    expect(resolveCompileBuildId(undefined, () => sampleSha)).toBe(sampleSha);
    expect(resolveCompileBuildId(undefined, () => undefined)).toBe("dev");
    expect(resolveCompileBuildId("deadbeef", () => sampleSha)).toBe("deadbeef");
    expect(() => resolveCompileBuildId("BAD_ID", () => sampleSha)).toThrow(
      /Invalid TODO_BUILD_ID/,
    );
  });

  it("refuses a dirty git working tree unless --allow-dirty is given", () => {
    expect(() =>
      resolveReleaseBuildId({
        gitHead: sampleSha,
        gitStatusPorcelain: " M scripts/compile.ts\n",
        allowDirty: false,
      }),
    ).toThrow(/dirty git working tree/i);

    expect(
      resolveReleaseBuildId({
        gitHead: sampleSha,
        gitStatusPorcelain: " M scripts/compile.ts\n",
        allowDirty: true,
      }),
    ).toEqual({ buildId: sampleSha, gitCommit: sampleSha, dirty: true });

    expect(
      resolveReleaseBuildId({
        explicitBuildId: "deadbeef",
        envBuildId: "cafebabe",
        gitHead: sampleSha,
        gitStatusPorcelain: "",
        allowDirty: false,
      }),
    ).toEqual({ buildId: "deadbeef", gitCommit: sampleSha, dirty: false });

    expect(
      resolveReleaseBuildId({
        envBuildId: "cafebabe",
        gitHead: sampleSha,
        gitStatusPorcelain: "",
        allowDirty: false,
      }),
    ).toEqual({ buildId: "cafebabe", gitCommit: sampleSha, dirty: false });

    expect(() =>
      resolveReleaseBuildId({
        explicitBuildId: "invalid-id",
        gitHead: sampleSha,
        gitStatusPorcelain: "",
        allowDirty: false,
      }),
    ).toThrow(/Invalid build ID/);
  });

  it("parses release CLI flags and defaults", () => {
    const outRoot = join(scratch.path, "dist", "release");
    const defaults = { arch: "arm64", defaultOutRoot: outRoot };

    expect(parseReleaseArgs([], defaults)).toEqual({
      outDir: join(outRoot, "todo-darwin-arm64"),
      allowDirty: false,
      skipVerify: false,
    });

    expect(
      parseReleaseArgs(
        [
          "--out",
          join(scratch.path, "custom-bundle"),
          "--tarball",
          "--allow-dirty",
          "--build-id=deadbeef",
          "--sign",
          "Developer ID Application: Example",
          "--skip-verify",
        ],
        defaults,
      ),
    ).toEqual({
      outDir: join(scratch.path, "custom-bundle"),
      tarballPath: `${join(scratch.path, "custom-bundle")}.tar.gz`,
      allowDirty: true,
      buildId: "deadbeef",
      signIdentity: "Developer ID Application: Example",
      skipVerify: true,
    });

    expect(
      parseReleaseArgs(
        ["--tarball", join(scratch.path, "bundle.tar.gz")],
        defaults,
      ).tarballPath,
    ).toBe(join(scratch.path, "bundle.tar.gz"));

    expect(() => parseReleaseArgs(["--unknown"], defaults)).toThrow(/Unknown/);
    expect(() => parseReleaseArgs(["--out", "/"], defaults)).toThrow(
      /Refusing/,
    );
    expect(() => parseReleaseArgs(["--sign="], defaults)).toThrow(/non-empty/);
  });

  it("accepts Apple system libraries and rejects non-system otool -L entries", () => {
    expect(isAllowedSystemLibrary("/usr/lib/libSystem.B.dylib")).toBe(true);
    expect(
      isAllowedSystemLibrary(
        "/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation",
      ),
    ).toBe(true);
    expect(
      isAllowedSystemLibrary("/opt/homebrew/opt/sqlite/lib/libsqlite3.dylib"),
    ).toBe(false);
    expect(isAllowedSystemLibrary("/usr/local/lib/libfoo.dylib")).toBe(false);
    expect(isAllowedSystemLibrary("@rpath/libfoo.dylib")).toBe(false);

    const goodDylibOtool = [
      "/var/tmp/bundle/bin/libtodo-sqlite3.dylib:",
      "\t@loader_path/libtodo-sqlite3.dylib (compatibility version 0.0.0, current version 0.0.0)",
      "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
    ].join("\n");
    expect(verifyDylibOtool(goodDylibOtool)).toEqual({
      installId: "@loader_path/libtodo-sqlite3.dylib",
      dependencies: ["/usr/lib/libSystem.B.dylib"],
    });

    const wrongInstallId = [
      "/var/tmp/bundle/bin/libtodo-sqlite3.dylib:",
      "\t/usr/local/lib/libtodo-sqlite3.dylib (compatibility version 0.0.0, current version 0.0.0)",
      "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
    ].join("\n");
    expect(() => verifyDylibOtool(wrongInstallId)).toThrow(
      /Expected dylib install ID @loader_path\/libtodo-sqlite3\.dylib/,
    );

    const homebrewDylib = [
      "/var/tmp/bundle/bin/libtodo-sqlite3.dylib:",
      "\t@loader_path/libtodo-sqlite3.dylib (compatibility version 0.0.0, current version 0.0.0)",
      "\t/opt/homebrew/lib/libicuuc.dylib (compatibility version 1.0.0, current version 1.0.0)",
    ].join("\n");
    expect(() => verifyDylibOtool(homebrewDylib)).toThrow(
      /Disallowed non-system dylib dependencies/,
    );

    const goodBinary = [
      "/var/tmp/bundle/bin/todo:",
      "\t/System/Library/Frameworks/Security.framework/Versions/A/Security (compatibility version 1.0.0, current version 61439.1.1)",
      "\t/usr/lib/libc++.1.dylib (compatibility version 1.0.0, current version 1800.105.0)",
      "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
    ].join("\n");
    expect(verifyBinaryOtool(goodBinary, "todo")).toHaveLength(3);

    const badBinary = [
      "/var/tmp/bundle/bin/todo-server:",
      "\t/opt/homebrew/opt/openssl/lib/libcrypto.3.dylib (compatibility version 3.0.0, current version 3.0.0)",
    ].join("\n");
    expect(() => verifyBinaryOtool(badBinary, "todo-server")).toThrow(
      /Disallowed non-system dylib dependencies in todo-server/,
    );
  });

  it("verifies CLI and server --version alignment while preserving exact formats", () => {
    const cliStdout = `todo 0.1.0 build=${sampleSha} contract=${CONTRACT_ID}\n`;
    const serverStdout = `${formatServerVersion({ build: sampleSha, contract: CONTRACT_ID })}\n`;

    expect(parseCliVersionLine(cliStdout)).toEqual({
      version: "0.1.0",
      build: sampleSha,
      contract: CONTRACT_ID,
    });
    expect(parseServerVersionLine(serverStdout)).toEqual(
      parseServerVersion(serverStdout),
    );
    expect(
      assertVersionAlignment({
        cliStdout,
        serverStdout,
        expectedBuild: sampleSha,
        expectedContract: CONTRACT_ID,
      }),
    ).toMatchObject({
      cli: { build: sampleSha, contract: CONTRACT_ID },
      server: { build: sampleSha, contract: CONTRACT_ID },
    });

    expect(() =>
      assertVersionAlignment({
        cliStdout,
        serverStdout: `${formatServerVersion({ build: "deadbeef", contract: CONTRACT_ID })}\n`,
        expectedBuild: sampleSha,
        expectedContract: CONTRACT_ID,
      }),
    ).toThrow(/Server build mismatch/);

    expect(() =>
      assertVersionAlignment({
        cliStdout: `todo 0.1.0 build=${sampleSha} contract=wrong\n`,
        serverStdout,
        expectedBuild: sampleSha,
        expectedContract: CONTRACT_ID,
      }),
    ).toThrow(/CLI contract mismatch/);
  });

  it("formats and verifies deterministic manifest.json and SHA256SUMS", () => {
    const manifest = buildReleaseManifest({
      version: "0.1.0",
      buildId: sampleSha,
      gitCommit: sampleSha,
      dirty: false,
      contractId: CONTRACT_ID,
      platform: "darwin",
      arch: "arm64",
      sqliteVersion: "3.54.1",
      sqliteSourceId: "fixture source",
      signedIdentity: null,
      files: [
        {
          path: "bin/todo-server",
          sha256: sampleDigestB,
          bytes: 2048,
          mode: "0755",
        },
        {
          path: "bin/libtodo-sqlite3.dylib",
          sha256: sampleDigestA,
          bytes: 1024,
          mode: "0644",
        },
      ],
    });
    expect(manifest.files.map((file) => file.path)).toEqual([
      "bin/libtodo-sqlite3.dylib",
      "bin/todo-server",
    ]);

    const sums = formatSha256Sums([
      { path: "bin/todo-server", sha256: sampleDigestB },
      { path: "manifest.json", sha256: sampleDigestM },
      { path: "bin/libtodo-sqlite3.dylib", sha256: sampleDigestA },
    ]);
    expect(sums).toBe(
      `${[
        `${sampleDigestA}  bin/libtodo-sqlite3.dylib`,
        `${sampleDigestB}  bin/todo-server`,
        `${sampleDigestM}  manifest.json`,
      ].join("\n")}\n`,
    );
    expect(parseSha256Sums(sums)).toHaveLength(3);
    expect(() =>
      verifyManifestAndChecksums(manifest, sums, sampleDigestM),
    ).not.toThrow();

    expect(() =>
      verifyManifestAndChecksums(
        manifest,
        sums.replace(sampleDigestA, "f".repeat(64)),
        sampleDigestM,
      ),
    ).toThrow(/Checksum mismatch/);
    expect(() =>
      verifyManifestAndChecksums(
        manifest,
        `${sampleDigestA}  bin/libtodo-sqlite3.dylib\n`,
        sampleDigestM,
      ),
    ).toThrow(/entry count mismatch/);
    expect(() =>
      formatSha256Sums([{ path: "../escape", sha256: sampleDigestA }]),
    ).toThrow(/Invalid relative checksum path/);
  });

  it("constructs strict codesign verification and explicit signing commands", () => {
    expect(buildCodesignVerifyArgs("bin/todo")).toEqual([
      "--verify",
      "--strict",
      "bin/todo",
    ]);
    expect(
      buildCodesignSignArgs("Developer ID Application: Test", "bin/todo"),
    ).toEqual([
      "--force",
      "--sign",
      "Developer ID Application: Test",
      "bin/todo",
    ]);
    expect(() => buildCodesignSignArgs("   ", "bin/todo")).toThrow(/non-empty/);
  });

  it("removes regular .bun-build temporaries without deleting binaries or symlinks", () => {
    const dir = join(scratch.path, "compile-clean");
    const targetFile = join(scratch.path, "real-target.txt");
    mkdirSync(dir, { recursive: true });
    writeFileSync(targetFile, "keep-me");
    writeFileSync(join(dir, ".deadbeef-0.bun-build"), "tmp1");
    writeFileSync(join(dir, ".cafebabe-1.bun-build"), "tmp2");
    writeFileSync(join(dir, "todo"), "binary");
    if (canLinkFiles) symlinkSync(targetFile, join(dir, ".linked.bun-build"));

    const removed = cleanBunBuildTemporaries(dir);
    expect(removed).toEqual([".cafebabe-1.bun-build", ".deadbeef-0.bun-build"]);
    expect(readFileSync(join(dir, "todo"), "utf8")).toBe("binary");
    expect(readFileSync(targetFile, "utf8")).toBe("keep-me");
    expect(cleanBunBuildTemporaries(dir)).toEqual([]);
    expect(cleanBunBuildTemporaries(join(scratch.path, "missing-dir"))).toEqual(
      [],
    );
  });
});
