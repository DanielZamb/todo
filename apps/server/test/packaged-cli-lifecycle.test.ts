import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { serverDestination } from "@todo/client-core";
import { CONTRACT_ID } from "@todo/contract";
import { parseServerVersion } from "@todo/contract/lifecycle";
import { engineSidecarName } from "@todo/store";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import {
  arrange,
  calls,
  type FakeLaunchd,
  flushCalls,
  runServer,
} from "./fixtures/fake-launchctl.ts";
import {
  copyServer,
  plistPath,
  provenFake,
  target,
} from "./fixtures/packaged-lifecycle.ts";

const cliBinary = process.env.TODO_CLI_TEST_BINARY ?? "";
const serverBinary = process.env.TODO_HTTP_TEST_SERVER ?? "";

const digest = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

function realAccountHome(): string {
  if (process.platform === "darwin" && typeof process.getuid === "function") {
    const stdout = execFileSync(
      "/usr/bin/dscacheutil",
      ["-q", "user", "-a", "uid", String(process.getuid())],
      { encoding: "utf8", timeout: 2_000, stdio: ["ignore", "pipe", "ignore"] },
    );
    const match = /^dir:\s+(\/.+)$/mu.exec(stdout);
    if (match?.[1]) return match[1].trim();
  }
  return userInfo().homedir;
}

const c15Label = "com.todo-cli.server";

function plantC15Plist(fake: FakeLaunchd): string {
  const directory = join(fake.home, "Library", "LaunchAgents");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, `${c15Label}.plist`);
  writeFileSync(
    path,
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${c15Label}</string>
<key>ProgramArguments</key><array><string>${fake.home}/c15/todo-server</string></array>
<key>EnvironmentVariables</key><dict><key>TODO_DB</key><string>${fake.home}/c15/todo.db</string><key>TODO_PORT</key><string>4310</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
</dict></plist>
`,
    { mode: 0o600 },
  );
  return path;
}

function runCli(
  executable: string,
  args: readonly string[],
  fake: FakeLaunchd,
  homeOverride?: string,
) {
  const result = spawnSync(executable, [...args], {
    cwd: fake.home,
    encoding: "utf8",
    timeout: 50_000,
    env: {
      PATH: fake.bin,
      HOME: homeOverride ?? fake.home,
      USERPROFILE: homeOverride ?? fake.home,
      TMPDIR: join(fake.home, "tmp"),
      FAKE_LAUNCHCTL_DIR: fake.dir,
      FAKE_LAUNCHCTL_UID: String(fake.uid),
      FAKE_LAUNCHCTL_LABEL: fake.label,
      FAKE_LAUNCHCTL_HOME: fake.home,
    },
  });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

describe.skipIf(!cliBinary || !serverBinary)(
  "packaged todo CLI managed-server lifecycle",
  () => {
    it("resolves symlinked todo to sibling todo-server + libtodo-sqlite3.dylib and runs status|install|update|repair|restart|uninstall with c15 preserved", {
      timeout: 60_000,
    }, () => {
      const scratch = createScratchDirectory("m75-cli-life-");
      try {
        const bundledServer = copyServer(
          serverBinary,
          scratch.path,
          "release-bin",
        );
        const releaseBin = dirname(bundledServer);
        const bundledCli = join(releaseBin, "todo");
        const bundledSidecar = join(releaseBin, engineSidecarName);
        copyFileSync(cliBinary, bundledCli, constants.COPYFILE_FICLONE);
        chmodSync(bundledCli, 0o755);
        chmodSync(bundledServer, 0o755);
        chmodSync(bundledSidecar, 0o644);

        const aliasDir = join(scratch.path, "usr-local-bin");
        mkdirSync(aliasDir, { recursive: true, mode: 0o755 });
        const symlinkCli = join(aliasDir, "todo");
        symlinkSync(bundledCli, symlinkCli);

        const fake = provenFake(bundledServer, scratch.path, "clie2e");
        const c15Path = plantC15Plist(fake);
        const c15Before = digest(c15Path);

        // Verify symlinked CLI and sibling server report matching build + contract.
        const cliVer = runCli(symlinkCli, ["--version"], fake);
        expect(cliVer.status, cliVer.stderr).toBe(0);
        const cliMatch = /^todo (\S+) build=(\S+) contract=(\S+)\n$/u.exec(
          cliVer.stdout,
        );
        expect(cliMatch).not.toBeNull();

        const srvVer = runServer(bundledServer, ["--version"], fake);
        expect(srvVer.status, srvVer.stderr).toBe(0);
        const parsedServer = parseServerVersion(srvVer.stdout);
        expect(parsedServer).toEqual({
          build: cliMatch?.[2],
          contract: CONTRACT_ID,
        });
        expect(cliMatch?.[3]).toBe(CONTRACT_ID);

        // Initial status works through symlink without creating `.todo`.
        const initial = runCli(
          symlinkCli,
          ["server", "status", "--label", fake.label, "--format", "json"],
          fake,
        );
        expect(initial.status, initial.stderr).toBe(0);
        const initialJson = JSON.parse(initial.stdout);
        expect(initialJson.action).toBe("status");
        expect(initialJson.server.installed).toBe(false);
        expect(initialJson.server.loaded).toBe(false);
        expect(initialJson.server.needs_update).toBe(false);
        expect(initialJson.server.bundled_build).toEqual(parsedServer);
        expect(existsSync(join(fake.home, ".todo"))).toBe(false);
        expect(calls(fake)).toEqual([["print", target(fake)]]);
        arrange(fake, { clear: true });

        // Install copies todo-server (0755) + libtodo-sqlite3.dylib (0644) and bootstraps fake launchd.
        const db = join(fake.home, "data", "todo.db");
        const installed = runCli(
          symlinkCli,
          [
            "server",
            "install",
            "--db",
            db,
            "--port",
            "0",
            "--label",
            fake.label,
            "--format",
            "json",
          ],
          fake,
        );
        expect(installed.status, installed.stderr).toBe(0);
        const installedJson = JSON.parse(installed.stdout);
        const dest = serverDestination(fake.home);
        expect(installedJson.action).toBe("install");
        expect(installedJson.copy_folder).toBe(realpathSync(dest.directory));
        expect(installedJson.server).toMatchObject({
          label: fake.label,
          path: plistPath(fake),
          installed: true,
          loaded: true,
          configuration: {
            executable: dest.program,
            database: db,
            port: 0,
          },
          installed_build: parsedServer,
          bundled_build: parsedServer,
          needs_update: false,
        });
        expect(statSync(dest.program).mode & 0o777).toBe(0o755);
        expect(statSync(dest.sidecar).mode & 0o777).toBe(0o644);
        expect(statSync(plistPath(fake)).mode & 0o777).toBe(0o600);
        expect(existsSync(join(fake.home, "Library", "Logs", fake.label))).toBe(
          true,
        );
        expect(calls(fake)).toEqual([
          ["print", target(fake)],
          ["print", target(fake)],
          ["bootstrap", `gui/${fake.uid}`, plistPath(fake)],
          ["print", target(fake)],
        ]);

        // Update preserves DB and port.
        const updated = runCli(
          symlinkCli,
          ["server", "update", "--label", fake.label, "--format", "json"],
          fake,
        );
        expect(updated.status, updated.stderr).toBe(0);
        expect(JSON.parse(updated.stdout).action).toBe("update");
        expect(JSON.parse(updated.stdout).server.configuration).toEqual({
          executable: dest.program,
          database: db,
          port: 0,
        });

        // Remove staged sidecar, then verify `repair` restores both program and sidecar cleanly.
        unlinkSync(dest.sidecar);
        expect(existsSync(dest.sidecar)).toBe(false);
        const repaired = runCli(
          symlinkCli,
          ["server", "repair", "--label", fake.label, "--format", "json"],
          fake,
        );
        expect(repaired.status, repaired.stderr).toBe(0);
        expect(JSON.parse(repaired.stdout).action).toBe("repair");
        expect(statSync(dest.sidecar).mode & 0o777).toBe(0o644);

        // Restart runs against the installed managed binary.
        const restarted = runCli(
          symlinkCli,
          ["server", "restart", "--label", fake.label, "--format", "json"],
          fake,
        );
        expect(restarted.status, restarted.stderr).toBe(0);
        expect(JSON.parse(restarted.stdout).action).toBe("restart");

        // Prepare DB and log files, then uninstall and verify plist is gone while data/logs/copy remain.
        mkdirSync(dirname(db), { recursive: true });
        writeFileSync(db, "sqlite-bytes");
        writeFileSync(
          join(fake.home, "Library", "Logs", fake.label, "stdout.log"),
          "server-log",
        );
        const uninstalled = runCli(
          symlinkCli,
          ["server", "uninstall", "--label", fake.label, "--format", "json"],
          fake,
        );
        expect(uninstalled.status, uninstalled.stderr).toBe(0);
        const uninstalledJson = JSON.parse(uninstalled.stdout);
        expect(uninstalledJson.action).toBe("uninstall");
        expect(uninstalledJson.server.installed).toBe(false);
        expect(existsSync(plistPath(fake))).toBe(false);
        expect(existsSync(dest.program)).toBe(true);
        expect(existsSync(dest.sidecar)).toBe(true);
        expect(readFileSync(db, "utf8")).toBe("sqlite-bytes");
        expect(
          readFileSync(
            join(fake.home, "Library", "Logs", fake.label, "stdout.log"),
            "utf8",
          ),
        ).toBe("server-log");

        // Candidate 15 plist remained untouched byte-for-byte throughout.
        expect(digest(c15Path)).toBe(c15Before);
        expect(readdirSync(join(fake.home, "Library", "LaunchAgents"))).toEqual(
          [`${c15Label}.plist`],
        );
      } finally {
        flushCalls();
        scratch.remove();
      }
    });

    it("refuses real HOME pre-cutover, reserved ports 4310/14310, and candidate 15 label without calling launchctl", {
      timeout: 60_000,
    }, () => {
      const scratch = createScratchDirectory("m75-cli-refuse-");
      try {
        const bundledServer = copyServer(
          serverBinary,
          scratch.path,
          "release-bin",
        );
        const releaseBin = dirname(bundledServer);
        const bundledCli = join(releaseBin, "todo");
        copyFileSync(cliBinary, bundledCli, constants.COPYFILE_FICLONE);
        chmodSync(bundledCli, 0o755);
        chmodSync(bundledServer, 0o755);
        chmodSync(join(releaseBin, engineSidecarName), 0o644);

        const aliasDir = join(scratch.path, "alias");
        mkdirSync(aliasDir, { recursive: true, mode: 0o755 });
        const symlinkCli = join(aliasDir, "todo");
        symlinkSync(bundledCli, symlinkCli);

        const fake = provenFake(bundledServer, scratch.path, "clirefuse");
        const c15Path = plantC15Plist(fake);
        const c15Before = digest(c15Path);

        // 1. Legacy real-home database folders are refused post-cutover under scratch HOME without calling launchctl.
        for (const legacyDb of [
          join(realAccountHome(), ".todo-cli", "todo.db"),
          join(
            realAccountHome(),
            "Library",
            "Application Support",
            "Todo",
            "todo.db",
          ),
        ]) {
          const legacyRun = runCli(
            symlinkCli,
            [
              "server",
              "install",
              "--db",
              legacyDb,
              "--port",
              "4311",
              "--label",
              fake.label,
              "--format",
              "json",
            ],
            fake,
          );
          expect(legacyRun.status, legacyDb).toBe(1);
          expect(JSON.parse(legacyRun.stdout), legacyDb).toMatchObject({
            code: "real_home_refused",
            exit_code: 1,
          });
        }

        // 2. Reserved ports 4310 and 14310 are rejected at argument validation (exit 2).
        const db = join(fake.home, "data", "todo.db");
        for (const port of ["4310", "14310"]) {
          const portRun = runCli(
            symlinkCli,
            [
              "server",
              "install",
              "--db",
              db,
              "--port",
              port,
              "--label",
              fake.label,
              "--format",
              "json",
            ],
            fake,
          );
          expect(portRun.status, port).toBe(2);
          expect(JSON.parse(portRun.stdout)).toMatchObject({
            code: "invalid_args",
            exit_code: 2,
          });
        }

        // 3. Candidate 15 label is refused before touching launchctl or c15 plist.
        const c15Run = runCli(
          symlinkCli,
          [
            "server",
            "install",
            "--db",
            db,
            "--port",
            "0",
            "--label",
            c15Label,
            "--format",
            "json",
          ],
          fake,
        );
        expect(c15Run.status).toBe(1);
        expect(JSON.parse(c15Run.stdout)).toMatchObject({
          code: "managed_server_refused",
          exit_code: 1,
        });
        expect(digest(c15Path)).toBe(c15Before);
        expect(calls(fake)).toEqual([]);
      } finally {
        flushCalls();
        scratch.remove();
      }
    });
  },
);
