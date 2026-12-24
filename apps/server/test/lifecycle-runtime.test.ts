import { spawnSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const fixture = process.env.TODO_LIFECYCLE_FIXTURE;

const label = "com.todo.server.t1";
const target = `gui/501/${label}`;
const here = (name: string) => `<ROOT>/${name}`;
const plistPath = (name: string) =>
  `${here(name)}/Library/LaunchAgents/${label}.plist`;
const print = ["print", target];
const bootstrap = (name: string) => ["bootstrap", "gui/501", plistPath(name)];
const configuration = (name: string, port = 4311) => ({
  executable: `${here(name)}/bin/todo-server`,
  database: `${here(name)}/data/todo.db`,
  port,
});
const status = (
  name: string,
  parts: { installed: boolean; loaded: boolean; configuration: unknown },
) => ({
  build: "test-build",
  contract: "test-contract",
  label,
  path: plistPath(name),
  ...parts,
});
const absent = (name: string) =>
  status(name, { installed: false, loaded: false, configuration: null });
const plist = (
  name: string,
  port: number,
) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${here(name)}/bin/todo-server</string></array>
<key>EnvironmentVariables</key><dict><key>HOME</key><string>${here(name)}</string><key>TODO_DB</key><string>${here(name)}/data/todo.db</string><key>TODO_PORT</key><string>${port}</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>${here(name)}/Library/Logs/${label}/stdout.log</string>
<key>StandardErrorPath</key><string>${here(name)}/Library/Logs/${label}/stderr.log</string>
</dict></plist>
`;
const foreign = (name: string) => ({
  ok: false,
  message: `Refusing to manage a foreign plist at ${plistPath(name)}`,
});
const refusedLabel = (as: string) =>
  `Refusing to manage ${JSON.stringify(as)}: TODO_SERVICE_LABEL must be com.todo.server or com.todo.server.<suffix>`;
const invalid = {
  ok: false,
  message:
    "LaunchAgent file operation failed: Invalid managed LaunchAgent configuration",
};

// The fixture runs every verb against an INJECTED launchctl (a fake in its own
// process that records each call) and a scratch HOME per scenario. No real
// launchctl is reachable, and plutil reads only files under the scratch folder.
// It runs under the section 5 profile with this test.
it.skipIf(!fixture)(
  "installs, reports and removes the service by the same launchctl calls as candidate 15, and touches nothing that is not its own",
  { timeout: 60_000 },
  () => {
    if (!fixture) throw new Error("Set TODO_LIFECYCLE_FIXTURE");
    const scratch = createScratchDirectory("m67-lifecycle-");
    try {
      const observed = spawnSync(fixture, [scratch.path], {
        cwd: scratch.path,
        env: {
          HOME: scratch.path,
          USERPROFILE: scratch.path,
          TMPDIR: scratch.path,
          PATH: process.env.PATH,
        },
        timeout: 50_000,
        encoding: "utf8",
      });
      expect(observed.error).toBeUndefined();
      expect(observed.status, observed.stderr).toBe(0);
      const result = JSON.parse(
        observed.stdout.trim().split("\n").at(-1) ?? "{}",
      );

      // A service that is not there: one question to launchd, nothing created.
      expect(result.absent).toEqual({
        status: { ok: true, value: absent("absent") },
        calls: [print],
        home: [],
      });

      // Install asks whether the service is loaded, bootstraps it from the
      // plist it wrote and reports it loaded. The plist is candidate 15's, and
      // only its owner can read it; the folders are private; no temporary file
      // is left.
      expect(result.install).toEqual({
        reported: {
          ok: true,
          value: status("install", {
            installed: true,
            loaded: true,
            configuration: configuration("install"),
          }),
        },
        calls: [print, bootstrap("install"), print],
        plist: plist("install", 4311),
        plistMode: 0o600,
        agentsMode: 0o700,
        logsMode: 0o700,
        agents: [`${label}.plist`],
      });

      // Over a loaded service: boot it out, look until launchd has let go (two
      // looks still see it), then bootstrap and report the new configuration.
      expect(result.reinstall).toEqual({
        reported: {
          ok: true,
          value: status("install", {
            installed: true,
            loaded: true,
            configuration: configuration("install", 4312),
          }),
        },
        calls: [
          print,
          ["bootout", target],
          print,
          print,
          print,
          bootstrap("install"),
          print,
        ],
        agents: [`${label}.plist`],
      });

      // launchd answers 5 while it is still tearing the old one down: again.
      expect(result.busy).toEqual({
        reported: {
          ok: true,
          value: status("busy", {
            installed: true,
            loaded: true,
            configuration: configuration("busy"),
          }),
        },
        calls: [
          print,
          bootstrap("busy"),
          bootstrap("busy"),
          bootstrap("busy"),
          print,
        ],
      });

      // Any other bootstrap failure says why, and the plist stays so the status
      // afterwards is true: installed, not loaded.
      expect(result.bootstrapFails).toEqual({
        reported: {
          ok: false,
          message: "launchctl bootstrap failed (1): boom",
        },
        callsBefore: 2,
        after: {
          ok: true,
          value: status("bootstrap-fails", {
            installed: true,
            loaded: false,
            configuration: configuration("bootstrap-fails"),
          }),
        },
      });

      // A print that fails is an error, never "not loaded".
      expect(result.printFails).toEqual({
        generic: { ok: false, message: "launchctl print failed (1): boom" },
        other: {
          ok: false,
          message: "launchctl print failed (113): something else",
        },
      });

      // Uninstall boots the loaded service out, removes the plist and leaves
      // the database and the logs. What is not there is not booted out.
      expect(result.uninstall).toEqual({
        removed: { ok: true, value: absent("install") },
        calls: [print, ["bootout", target], print, print],
        agents: [],
        database: "database",
        log: "log",
        again: { ok: true, value: absent("install") },
        againCalls: [print, print],
      });

      // A file at the plist's path that is not ours is refused by every verb,
      // before any call, and left as it was; so is something that is not a file.
      expect(result.foreign).toEqual({
        refused: {
          status: foreign("foreign"),
          install: foreign("foreign"),
          uninstall: foreign("foreign"),
        },
        unchanged: true,
        calls: [],
        folder: foreign("foreign-folder"),
        folderCalls: [],
      });

      // A label that is not the managed one is refused before any file is
      // made; candidate 15's plist beside ours is not touched by installing ours.
      expect(result.labels).toEqual({
        labels: [
          "com.todo-cli.server",
          "com.todo.server.T",
          "com.todo.server.",
          "",
          "x",
        ].map((as) => ({ label: as, message: refusedLabel(as), created: [] })),
        relativeHome: "HOME must be absolute",
        installed: true,
        c15Unchanged: true,
        agents: ["com.todo-cli.server.plist", `${label}.plist`],
        calls: [print, bootstrap("c15-beside"), print],
      });

      // Input that cannot work is refused before anything is written or asked
      // of launchd; port 0 (ask the kernel) is allowed.
      expect(result.invalid).toEqual({
        refused: {
          relativeExecutable: false,
          relativeDatabase: false,
          port70000: false,
          portNegative: false,
          portFraction: false,
          port4310: false,
          port14310: false,
        },
        folders: ["bin"],
        callsRefused: 0,
        zero: true,
      });

      // A program with no Engine file beside it (or a folder where the file
      // should be) is refused, naming the file; nothing is written.
      expect(result.sidecar).toEqual({
        refused: {
          missing: {
            ok: false,
            message: `Refusing to install: libtodo-sqlite3.dylib must be a file beside ${here("sidecar")}/no-engine/todo-server`,
          },
          folder: {
            ok: false,
            message: `Refusing to install: libtodo-sqlite3.dylib must be a file beside ${here("sidecar")}/folder-engine/todo-server`,
          },
        },
        agents: null,
        calls: [],
      });

      // What XML needs escaped goes into the plist escaped and comes back whole.
      expect(result.escape).toEqual({
        executable: `<HOME>/bin &<>"'/todo-server`,
        roundTrip: true,
        escaped: true,
      });

      // A plist with our label that is not a configuration we wrote is an
      // error, never a half-read one; a port of 0 is one.
      expect(result.badConfiguration).toEqual({
        twoArguments: invalid.message,
        relativeProgram: invalid.message,
        relativeDatabase: invalid.message,
        portText: invalid.message,
        portTooBig: invalid.message,
        portZero: {
          ok: true,
          value: status("good-plist", {
            installed: true,
            loaded: false,
            configuration: { executable: "/a", database: "/db", port: 0 },
          }),
        },
      });
    } finally {
      scratch.remove();
    }
  },
);
