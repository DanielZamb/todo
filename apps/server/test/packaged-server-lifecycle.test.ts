import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  ManagedServerOutput,
  ManagedServerStatus,
  managedServiceLabel,
} from "@todo/contract/lifecycle";
import { Schema } from "effect";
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

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const decode = Schema.decodeUnknownSync(ManagedServerStatus);
const decodeOutput = Schema.decodeUnknownSync(ManagedServerOutput);
// "One line of JSON" on stdout: the JSON and its newline, nothing else.
const oneLine = (stdout: string) => {
  const lines = stdout.split("\n");
  expect(lines, stdout).toHaveLength(2);
  expect(lines[1]).toBe("");
};
const digest = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

// A plist as candidate 15 wrote one: its own label, in its own file name.
const c15Label = "com.todo-cli.server";
const c15Plist = (home: string) => `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${c15Label}</string>
<key>ProgramArguments</key><array><string>${home}/c15/todo-server</string></array>
<key>EnvironmentVariables</key><dict><key>TODO_DB</key><string>${home}/c15/todo.db</string><key>TODO_PORT</key><string>4310</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
</dict></plist>
`;
function plantC15(fake: FakeLaunchd, file: string) {
  const directory = join(fake.home, "Library", "LaunchAgents");
  mkdirSync(directory, { recursive: true });
  const path = join(directory, file);
  writeFileSync(path, c15Plist(fake.home));
  return path;
}
const refusedLabel = (as: string) =>
  `todo-server: Refusing to manage ${JSON.stringify(as)}: TODO_SERVICE_LABEL must be com.todo.server or com.todo.server.<suffix>\n`;

// The compiled server's lifecycle verbs against a fake launchctl that is alone
// on PATH, a scratch HOME and throwaway labels. Every test first has the fake
// answer a `status`; if it has not, nothing is installed. A real launchctl is
// not on the PATH of any run here, and the source holds no absolute path to one.
describe.skipIf(!binary)("the compiled todo-server's lifecycle", () => {
  it("installs, reports, replaces and removes the service by candidate 15's launchctl calls, and keeps the database and the logs", {
    timeout: 30_000,
  }, () => {
    const scratch = createScratchDirectory("m67-life-");
    try {
      const server = copyServer(binary, scratch.path, "server");
      const fake = provenFake(server, scratch.path, "flow");
      const env = {
        TODO_SERVICE_LABEL: fake.label,
        TODO_DB: join(fake.home, "data", "todo.db"),
        TODO_PORT: "4400",
      };
      const expected = (port: number) => ({
        label: fake.label,
        path: plistPath(fake),
        installed: true,
        loaded: true,
        configuration: { executable: server, database: env.TODO_DB, port },
      });

      const installed = runServer(server, ["install"], fake, env);
      expect(installed.status, installed.stderr).toBe(0);
      expect(installed.stderr).toBe("");
      oneLine(installed.stdout);
      expect(decode(JSON.parse(installed.stdout))).toMatchObject(
        expected(4400),
      );
      expect(Object.keys(JSON.parse(installed.stdout))).toEqual([
        "build",
        "contract",
        "label",
        "path",
        "installed",
        "loaded",
        "configuration",
      ]);
      expect(calls(fake)).toEqual([
        ["print", target(fake)],
        ["bootstrap", `gui/${fake.uid}`, plistPath(fake)],
        ["print", target(fake)],
      ]);
      expect(statSync(plistPath(fake)).mode & 0o777).toBe(0o600);
      expect(existsSync(join(fake.home, "Library", "Logs", fake.label))).toBe(
        true,
      );

      // Status reports the same service, by one question to launchd.
      arrange(fake, { clear: true });
      const reported = runServer(server, ["status"], fake, {
        TODO_SERVICE_LABEL: fake.label,
      });
      oneLine(reported.stdout);
      expect(reported.stdout).toBe(installed.stdout);
      expect(calls(fake)).toEqual([["print", target(fake)]]);

      // Installing again over the loaded service boots it out, waits until
      // launchd has let go of it, then bootstraps the new configuration.
      arrange(fake, { clear: true, stopLingers: 1 });
      const replaced = runServer(server, ["install"], fake, {
        ...env,
        TODO_PORT: "4401",
      });
      expect(replaced.status, replaced.stderr).toBe(0);
      oneLine(replaced.stdout);
      expect(decode(JSON.parse(replaced.stdout))).toMatchObject(expected(4401));
      expect(calls(fake)).toEqual([
        ["print", target(fake)],
        ["bootout", target(fake)],
        ["print", target(fake)],
        ["print", target(fake)],
        ["bootstrap", `gui/${fake.uid}`, plistPath(fake)],
        ["print", target(fake)],
      ]);

      // Uninstall boots it out and removes the plist; the database and the logs stay.
      mkdirSync(join(fake.home, "data"), { recursive: true });
      writeFileSync(env.TODO_DB, "database");
      writeFileSync(
        join(fake.home, "Library", "Logs", fake.label, "stdout.log"),
        "log",
      );
      arrange(fake, { clear: true, stopLingers: 0 });
      const removed = runServer(server, ["uninstall"], fake, {
        TODO_SERVICE_LABEL: fake.label,
      });
      expect(removed.status, removed.stderr).toBe(0);
      oneLine(removed.stdout);
      expect(decode(JSON.parse(removed.stdout))).toMatchObject({
        label: fake.label,
        path: plistPath(fake),
        installed: false,
        loaded: false,
        configuration: null,
      });
      expect(calls(fake)).toEqual([
        ["print", target(fake)],
        ["bootout", target(fake)],
        ["print", target(fake)],
        ["print", target(fake)],
      ]);
      expect(existsSync(plistPath(fake))).toBe(false);
      expect(readFileSync(env.TODO_DB, "utf8")).toBe("database");
      expect(
        readFileSync(
          join(fake.home, "Library", "Logs", fake.label, "stdout.log"),
          "utf8",
        ),
      ).toBe("log");
    } finally {
      flushCalls();
      scratch.remove();
    }
  });

  it("refuses a label that is not ours, for every verb, leaving candidate 15's plist byte for byte as it was and asking launchctl nothing", {
    timeout: 30_000,
  }, () => {
    const scratch = createScratchDirectory("m67-life-");
    try {
      const server = copyServer(binary, scratch.path, "server");
      const fake = provenFake(server, scratch.path, "c15-label");
      const path = plantC15(fake, `${c15Label}.plist`);
      const before = digest(path);
      for (const verb of ["install", "uninstall", "status"] as const) {
        const run = runServer(server, [verb], fake, {
          TODO_SERVICE_LABEL: c15Label,
          TODO_DB: join(fake.home, "c15", "todo.db"),
          TODO_PORT: "4311",
        });
        expect(run.status, verb).toBe(1);
        oneLine(run.stdout);
        expect(run.stdout, verb).toBe('{"refused":"not_managed_label"}\n');
        expect(decodeOutput(JSON.parse(run.stdout)), verb).toEqual({
          refused: "not_managed_label",
        });
        expect(run.stderr, verb).toBe(refusedLabel(c15Label));
      }
      expect(digest(path)).toBe(before);
      expect(calls(fake)).toEqual([]);
      expect(existsSync(join(fake.home, "Library", "Logs"))).toBe(false);
      expect(readdirSync(join(fake.home, "Library", "LaunchAgents"))).toEqual([
        `${c15Label}.plist`,
      ]);
    } finally {
      flushCalls();
      scratch.remove();
    }
  });

  it("refuses a file at our own plist path that is not ours, for every verb, before any launchctl call, and leaves it as it was", {
    timeout: 30_000,
  }, () => {
    const scratch = createScratchDirectory("m67-life-");
    try {
      const server = copyServer(binary, scratch.path, "server");
      const fake = provenFake(server, scratch.path, "foreign");
      const path = plantC15(fake, `${fake.label}.plist`);
      const before = digest(path);
      for (const verb of ["install", "uninstall", "status"] as const) {
        const run = runServer(server, [verb], fake, {
          TODO_SERVICE_LABEL: fake.label,
          TODO_DB: join(fake.home, "data", "todo.db"),
        });
        expect(run.status, verb).toBe(1);
        oneLine(run.stdout);
        expect(run.stdout, verb).toBe('{"refused":"foreign_plist"}\n');
        expect(decodeOutput(JSON.parse(run.stdout)), verb).toEqual({
          refused: "foreign_plist",
        });
        expect(run.stderr, verb).toBe(
          `todo-server: Refusing to manage a foreign plist at ${path}\n`,
        );
      }
      expect(digest(path)).toBe(before);
      expect(calls(fake)).toEqual([]);
    } finally {
      flushCalls();
      scratch.remove();
    }
  });

  it("installs beside candidate 15's plist without touching it", {
    timeout: 30_000,
  }, () => {
    const scratch = createScratchDirectory("m67-life-");
    try {
      const server = copyServer(binary, scratch.path, "server");
      const fake = provenFake(server, scratch.path, "beside");
      const c15 = plantC15(fake, `${c15Label}.plist`);
      const before = digest(c15);
      const run = runServer(server, ["install"], fake, {
        TODO_SERVICE_LABEL: fake.label,
        TODO_DB: join(fake.home, "data", "todo.db"),
      });
      expect(run.status, run.stderr).toBe(0);
      oneLine(run.stdout);
      expect(decode(JSON.parse(run.stdout)).configuration?.port).toBe(4311);
      expect(digest(c15)).toBe(before);
      expect(
        readdirSync(join(fake.home, "Library", "LaunchAgents")).sort(),
      ).toEqual([`${c15Label}.plist`, `${fake.label}.plist`]);
    } finally {
      flushCalls();
      scratch.remove();
    }
  });

  it("refuses to install a server with no Engine beside it, and input that cannot work, writing nothing and asking launchctl nothing", {
    timeout: 30_000,
  }, () => {
    const scratch = createScratchDirectory("m67-life-");
    try {
      const server = copyServer(binary, scratch.path, "server");
      const lone = copyServer(binary, scratch.path, "lone", false);
      const fake = provenFake(server, scratch.path, "refusals");
      const db = join(fake.home, "data", "todo.db");
      const attempt = (
        path: string,
        env: Record<string, string>,
        message: string,
      ) => {
        const run = runServer(path, ["install"], fake, {
          TODO_SERVICE_LABEL: fake.label,
          ...env,
        });
        expect(run.status, message).toBe(1);
        expect(run.stdout).toBe("");
        expect(run.stderr, message).toBe(`todo-server: ${message}\n`);
      };
      attempt(
        lone,
        { TODO_DB: db },
        `Refusing to install: libtodo-sqlite3.dylib must be a file beside ${lone}`,
      );
      attempt(server, {}, "TODO_DB is required for install");
      attempt(
        server,
        { TODO_DB: "todo.db" },
        "TODO_DB must be absolute for install",
      );
      // Install only writes the plist; no port is bound here, so these only
      // show what is refused.
      for (const port of ["4310", "14310", "abc", "70000"])
        attempt(
          server,
          { TODO_DB: db, TODO_PORT: port },
          "TODO_PORT must be a decimal port from 0 to 65535, excluding 4310 and 14310.",
        );
      expect(calls(fake)).toEqual([]);
      expect(existsSync(join(fake.home, "Library"))).toBe(false);
      expect(managedServiceLabel).toBe("com.todo.server");
    } finally {
      flushCalls();
      scratch.remove();
    }
  });
});
