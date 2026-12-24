import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import {
  createManagedServer,
  engineSidecarName,
  serverDestination,
} from "@todo/client-core";
import { Console, Effect } from "effect";
import { Command } from "effect/cli";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { prepareArgv } from "../src/argv.ts";
import { commandHost } from "../src/command-context.ts";
import { nodeManagedServerPorts } from "../src/managed-server-ports.ts";
import { asCliFailure } from "../src/output.ts";
import { cliCommandTree } from "../src/program.ts";
import { cliTrace } from "../src/trace.ts";

function fakeServerProgram(stateFile: string) {
  return `#!/bin/sh
set -eu
state_file=${JSON.stringify(stateFile)}
verb="\${1:-}"
label="\${TODO_SERVICE_LABEL:-com.todo.server}"
plist="$HOME/Library/LaunchAgents/$label.plist"
case "$verb" in
  --version)
    if [ -n "\${TODO_DB+x}" ] || [ -n "\${TODO_PORT+x}" ] || [ -n "\${TODO_SERVICE_LABEL+x}" ]; then
      echo "leaked TODO_* env to --version" >&2
      exit 9
    fi
    echo "todo-server build=b-stub contract=c-stub"
    exit 0
    ;;
  status)
    if [ ! -f "$state_file" ]; then
      printf '{"build":"b-stub","contract":"c-stub","label":"%s","path":"%s","installed":false,"loaded":false,"configuration":null}\\n' "$label" "$plist"
      exit 0
    fi
    cat "$state_file"
    exit 0
    ;;
  install)
    case ":$PATH:" in
      *":/bin:"*) ;;
      *) echo "missing /bin in PATH: $PATH" >&2; exit 8 ;;
    esac
    mkdir -p "$(dirname "$plist")"
    payload=$(printf '{"build":"b-stub","contract":"c-stub","label":"%s","path":"%s","installed":true,"loaded":true,"configuration":{"executable":"%s","database":"%s","port":%s}}' "$label" "$plist" "$0" "$TODO_DB" "$TODO_PORT")
    printf '%s\\n' "$payload" > "$state_file"
    printf '%s\\n' "$payload"
    exit 0
    ;;
  uninstall)
    rm -f "$state_file"
    printf '{"build":"b-stub","contract":"c-stub","label":"%s","path":"%s","installed":false,"loaded":false,"configuration":null}\\n' "$label" "$plist"
    exit 0
    ;;
  *)
    echo "todo-server: unknown verb $verb" >&2
    exit 1
    ;;
esac
`;
}

async function runTree(
  argv: readonly string[],
  scratchHome: string,
  bundled: string,
  extraEnv: NodeJS.ProcessEnv = { PATH: "/usr/bin", TODO_PORT: "4310" },
) {
  const output: string[] = [];
  const directory = join(scratchHome, ".todo");
  const trace = cliTrace(prepareArgv(argv).command, "test-build");
  const host = commandHost(
    directory,
    trace,
    (text) =>
      Effect.sync(() => {
        output.push(text);
      }),
    false,
    {
      home: scratchHome,
      managedServer(label) {
        return {
          home: scratchHome,
          copyFolder: serverDestination(scratchHome).directory,
          server: createManagedServer(
            nodeManagedServerPorts({
              home: scratchHome,
              bundled,
              environment: extraEnv,
            }),
            label === undefined ? {} : { label },
          ),
        };
      },
    },
  );
  const program = cliCommandTree(host, directory);
  const run = Command.runWith(program, {
    version: "0.1.0",
    renderErrors: false,
  })(argv);
  const logs: string[] = [];
  await Effect.runPromise(
    Effect.gen(function* () {
      const console = yield* Console.Console;
      yield* run.pipe(
        Effect.provideService(Console.Console, {
          ...console,
          log: (...values: readonly unknown[]) => {
            logs.push(values.map(String).join(" "));
          },
        }),
      );
    }).pipe(Effect.provide(BunServices.layer)),
  );
  return { output: output.join(""), logs };
}

describe.skipIf(process.platform === "win32")("todo server commands", () => {
  it("runs status, install, update, repair, restart, and uninstall end-to-end in a scratch HOME with real Node fs/exec/probe ports", async () => {
    const scratch = createScratchDirectory("cli-server-");
    try {
      const home = join(scratch.path, "home");
      const bundleDir = join(scratch.path, "bundle");
      const stateFile = join(scratch.path, "service-state.json");
      const db = join(scratch.path, "data", "todo.db");
      mkdirSync(home, { recursive: true, mode: 0o700 });
      mkdirSync(bundleDir, { recursive: true, mode: 0o700 });

      const bundled = join(bundleDir, "todo-server");
      writeFileSync(bundled, fakeServerProgram(stateFile), { mode: 0o755 });
      writeFileSync(join(bundleDir, engineSidecarName), "sqlite-engine", {
        mode: 0o644,
      });

      const initial = JSON.parse(
        (await runTree(["server", "status", "--format", "json"], home, bundled))
          .output,
      );
      expect(initial.action).toBe("status");
      expect(initial.server.installed).toBe(false);
      expect(existsSync(join(home, ".todo"))).toBe(false);

      const installed = JSON.parse(
        (
          await runTree(
            [
              "server",
              "install",
              "--db",
              db,
              "--port",
              "0",
              "--label",
              "com.todo.server.cli1",
              "--format",
              "json",
            ],
            home,
            bundled,
          )
        ).output,
      );
      const dest = serverDestination(home);
      expect(installed.action).toBe("install");
      expect(installed.server.installed).toBe(true);
      expect(installed.server.loaded).toBe(true);
      expect(installed.server.configuration).toEqual({
        executable: dest.program,
        database: db,
        port: 0,
      });
      expect(lstatSync(dest.program).mode & 0o777).toBe(0o755);
      expect(lstatSync(dest.sidecar).mode & 0o777).toBe(0o644);
      expect(readFileSync(dest.sidecar, "utf8")).toBe("sqlite-engine");

      const updated = JSON.parse(
        (
          await runTree(
            [
              "server",
              "update",
              "--label",
              "com.todo.server.cli1",
              "--format",
              "json",
            ],
            home,
            bundled,
          )
        ).output,
      );
      expect(updated.action).toBe("update");
      expect(updated.server.configuration.port).toBe(0);

      const repaired = JSON.parse(
        (
          await runTree(
            [
              "server",
              "repair",
              "--label",
              "com.todo.server.cli1",
              "--format",
              "json",
            ],
            home,
            bundled,
          )
        ).output,
      );
      expect(repaired.action).toBe("repair");

      const restarted = JSON.parse(
        (
          await runTree(
            [
              "server",
              "restart",
              "--label",
              "com.todo.server.cli1",
              "--format",
              "json",
            ],
            home,
            bundled,
          )
        ).output,
      );
      expect(restarted.action).toBe("restart");

      const uninstalled = JSON.parse(
        (
          await runTree(
            [
              "server",
              "uninstall",
              "--label",
              "com.todo.server.cli1",
              "--format",
              "json",
            ],
            home,
            bundled,
          )
        ).output,
      );
      expect(uninstalled.action).toBe("uninstall");
      expect(uninstalled.server.installed).toBe(false);
      // Uninstall keeps staged binary and sidecar intact
      expect(existsSync(dest.program)).toBe(true);
      expect(existsSync(dest.sidecar)).toBe(true);
    } finally {
      scratch.remove();
    }
  }, 20_000);

  it("refuses real symlink paths and invalid reserved ports with exit codes 1 and 2", async () => {
    const scratch = createScratchDirectory("cli-server-err-");
    try {
      const home = join(scratch.path, "home");
      const bundleDir = join(scratch.path, "bundle");
      const stateFile = join(scratch.path, "state.json");
      const escapeDir = join(scratch.path, "escape");
      mkdirSync(home, { recursive: true, mode: 0o700 });
      mkdirSync(bundleDir, { recursive: true, mode: 0o700 });
      mkdirSync(escapeDir, { recursive: true, mode: 0o700 });

      const bundled = join(bundleDir, "todo-server");
      writeFileSync(bundled, fakeServerProgram(stateFile), { mode: 0o755 });
      chmodSync(bundled, 0o755);
      writeFileSync(join(bundleDir, engineSidecarName), "engine", {
        mode: 0o644,
      });

      const reservedErr = await runTree(
        ["server", "install", "--port", "4310"],
        home,
        bundled,
      ).catch(asCliFailure);
      expect(reservedErr).toMatchObject({
        exitCode: 2,
        code: "invalid_args",
      });

      symlinkSync(escapeDir, join(home, ".todo"));
      const symlinkErr = await runTree(
        [
          "server",
          "install",
          "--db",
          join(scratch.path, "d.db"),
          "--port",
          "0",
        ],
        home,
        bundled,
      ).catch(asCliFailure);
      expect(symlinkErr).toMatchObject({
        exitCode: 1,
        code: "managed_server_refused",
      });
    } finally {
      scratch.remove();
    }
  });
});

it.runIf(process.platform === "win32")(
  "refuses every managed server verb on Windows, says why, and writes nothing",
  async () => {
    const scratch = createScratchDirectory("cli-server-windows-");
    try {
      for (const verb of [
        ["status"],
        ["install"],
        ["install", "--port", "4399"],
        ["update"],
        ["repair"],
        ["restart"],
        ["uninstall"],
      ])
        await expect(
          runTree(
            ["server", ...verb],
            scratch.path,
            join(scratch.path, "todo-server.exe"),
          ),
          verb.join(" "),
        ).rejects.toThrow("The managed server needs macOS.");
      expect(existsSync(join(scratch.path, ".todo"))).toBe(false);
    } finally {
      scratch.remove();
    }
  },
);
