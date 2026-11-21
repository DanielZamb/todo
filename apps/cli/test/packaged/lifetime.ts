import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  launchIdentity,
  ownsGroup,
  stopDetachedGroups,
} from "../../../../harness/src/cli/owned-groups.ts";
import {
  proveIsolation,
  sandboxExec,
} from "../../../../harness/src/isolation.ts";
import {
  countGroupMembers,
  runGroup,
  startGroup,
  stopGroup,
  untilAborted,
} from "../../../../harness/src/process-group.ts";
import { withScratch } from "../../../../harness/src/scratch.ts";

const bin = resolve(process.argv[2] ?? ".scratch/bin");
const server = join(bin, "todo-server");
const cli = join(bin, "todo");
const node = Bun.which("node");
assert(node);
const controlScript = resolve(
  import.meta.dirname,
  "../../../../harness/scripts/isolation-controls.mjs",
);
const client = join(import.meta.dirname, "socket-client.ts");
const digest = (file: string) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const inspect = (file: string, args: string[]) =>
  execFileSync(file, args, { encoding: "utf8", timeout: 2000 }).trim();
const serverHash = digest(server);
const cliHash = digest(cli);
const libraryHash = digest(join(bin, "libtodo-sqlite3.dylib"));
const census = () => inspect("/bin/ps", ["-ax", "-o", "pgid=,state="]);
const shell = (arg: string) => `'${arg.replaceAll("'", "'\\''")}'`;

async function waitFor<T>(read: () => T | undefined) {
  const deadline = performance.now() + 7000;
  for (;;) {
    const found = read();
    if (found !== undefined) return found;
    assert(
      performance.now() < deadline,
      "timed out waiting for the test barrier",
    );
    await delay(20);
  }
}

function empty(pgid: number, input = census()) {
  const { remaining, unreaped } = countGroupMembers(input, pgid);
  assert.equal(
    remaining + unreaped,
    0,
    `owned group ${pgid} still has members`,
  );
}

await withScratch("m41-isolation", async (root, env) => {
  const profile = await proveIsolation(root, env, console.log);
  const lock = join(resolve(root, ".."), "todo-harness-port-14310.lock");
  const protectedHome = join(
    inspect(node, ["-p", "require('node:os').userInfo().homedir"]),
    ".todo-cli",
  );
  const controls = startGroup(
    [
      "/usr/bin/lockf",
      "-kt",
      "20",
      lock,
      node,
      join(import.meta.dirname, "listeners.mjs"),
    ],
    { cwd: root, env, streamStdin: true },
  );
  try {
    const allowedPort = await waitFor(() =>
      controls.stdout.includes("\n")
        ? Number(controls.stdout.trim())
        : undefined,
    );
    assert(allowedPort > 0 && ![4310, 4311, 14310].includes(allowedPort));
    console.log("outside: owned reserved listener connected");
    for (const interrupt of [false, true]) {
      const receipt = await withScratch("m41", async (root, env, cleanup) => {
        const database = join(env.HOME, ".todo", "a.db");
        const entry = {
          cli: join(root, "todo"),
          ownership: join(root, "cli-launch-0"),
          controls: join(root, "controls.json"),
          barrier: join(root, "awaiting-exec"),
          release: join(root, "exec-now"),
          log: join(root, "server.log"),
        };
        copyFileSync(cli, entry.cli);
        assert.equal(digest(entry.cli), cliHash);
        const inherited = [
          node,
          controlScript,
          "inside",
          profile,
          ".m41-sandbox-marker",
          String(allowedPort),
          protectedHome,
        ]
          .map(shell)
          .join(" ");
        const wrapper = `#!/bin/sh
set -eu
exec 3<>${shell(entry.ownership)}
test "$#" -eq 0
test "$HOME" = ${shell(env.HOME)}
test "$TODO_DB" = ${shell(database)}
test "$TODO_PORT" = 0
actual="$(/usr/bin/shasum -a 256 ${shell(server)} | /usr/bin/awk '{print $1}')"
test "$actual" = ${shell(serverHash)}
${inherited} >${shell(entry.controls)}
echo "$$" >${shell(entry.barrier)}
${
  interrupt
    ? `i=0
until test -f ${shell(entry.release)}; do
  i=$((i + 1))
  test "$i" -lt 250
  /bin/sleep 0.02
done`
    : ""
}
exec ${shell(server)} >${shell(entry.log)} 2>&1
`;
        writeFileSync(join(root, "todo-server"), wrapper, { mode: 0o700 });
        const inert = `m41-inert-${randomUUID()}`;
        const launch = launchIdentity(cleanup, 0);
        const child = startGroup(
          [
            sandboxExec,
            "-f",
            profile,
            entry.cli,
            "init",
            "--profile",
            "owned",
            "--format=json",
            ...(interrupt ? ["--password-stdin"] : ["--password", inert]),
          ],
          {
            cwd: root,
            env: { ...env, TODO_DB: database, TODO_PORT: "0" },
            launchFd: launch.fd,
            ...(interrupt && { stdin: `${inert}\n` }),
          },
        );
        launch.close();
        const cliGroup = child.pgid;
        assert(cliGroup);
        let serverGroup: number | undefined;
        try {
          serverGroup = await waitFor(() =>
            existsSync(entry.barrier)
              ? Number(readFileSync(entry.barrier, "utf8").trim()) || undefined
              : undefined,
          );
          assert.notEqual(serverGroup, cliGroup);
          if (interrupt) {
            assert(child.running);
            assert(await ownsGroup(launch, cliGroup));
            process.kill(-cliGroup, "SIGSTOP");
            writeFileSync(entry.release, "");
          }
          const ready = await waitFor(() => {
            if (!existsSync(entry.log)) return undefined;
            const line = readFileSync(entry.log, "utf8").split("\n")[0];
            return line ? JSON.parse(line) : undefined;
          });
          assert.equal(ready.name, "todo-server");
          assert.equal(ready.state, "ready");
          assert.equal(typeof ready.build, "string");
          assert.equal(typeof ready.engine, "object");
          assert(ready.port > 0 && ![4310, 4311, 14310].includes(ready.port));
          assert.equal(
            inspect("/bin/ps", ["-p", String(serverGroup), "-o", "comm="]),
            server,
          );
          assert(await ownsGroup(launch, serverGroup));
          const permissions = readFileSync(entry.controls, "utf8");
          assert.match(
            permissions,
            /reserved port EPERM, external EPERM, ephemeral connected, protected marker path resolution EPERM/u,
          );
          assert.match(permissions, /inherited: all four controls reproduced/u);
          console.log(permissions.trim());
          const health = await runGroup(
            [
              sandboxExec,
              "-f",
              profile,
              node,
              "--experimental-strip-types",
              client,
              database,
            ],
            { cwd: root, env, timeoutMs: 7000 },
          );
          assert.equal(health.exitCode, 0, health.stderr);
          const observed = JSON.parse(health.stdout);
          assert.equal(ready.port, observed.port);
          assert.equal(ready.build, observed.build);
          const processText = inspect("/bin/ps", [
            "eww",
            "-p",
            String(serverGroup),
            "-o",
            "command=",
          ]);
          assert.equal(processText.includes(inert), false);
          assert.equal(readFileSync(entry.log, "utf8").includes(inert), false);
          const readyGroup = serverGroup;
          assert.throws(
            () => empty(readyGroup, census()),
            /still has members/u,
          );
          if (interrupt) {
            assert(child.running);
            assert.equal(child.stdout, "");
            assert(await ownsGroup(launch, cliGroup));
            process.kill(-cliGroup, "SIGKILL");
          }
          const status = await untilAborted(
            AbortSignal.timeout(8000),
            () => child.exited,
          );
          assert.deepEqual(
            status,
            interrupt
              ? { exitCode: null, signal: "SIGKILL" }
              : { exitCode: 0, signal: null },
          );
          if (!interrupt) {
            assert.equal(JSON.parse(child.stdout).status, "initialized");
            assert.equal(
              child.stderr,
              "Notice: This CLI is optimized for agents and strict consistency. Human? run `todo --help-human-flag` for guided onboarding.\n" +
                "warning: --password is visible in shell history and process lists; prefer --password-stdin\n",
            );
          }
          return {
            root,
            cliGroup,
            serverGroup,
            ready,
            health: observed,
            status,
            scratchEnvironment: true,
            noPassphraseInServerArgvEnvOrLog: true,
          };
        } finally {
          await stopGroup(cliGroup, undefined, (gid) => ownsGroup(launch, gid));
          await stopDetachedGroups(cleanup, [launch]);
          if (serverGroup) empty(serverGroup);
          empty(cliGroup);
        }
      });
      assert.equal(existsSync(receipt.root), false);
      const listener = spawnSync(
        "/usr/sbin/lsof",
        ["-nP", `-iTCP:${receipt.ready.port}`, "-sTCP:LISTEN"],
        { encoding: "utf8", timeout: 2000 },
      );
      assert.equal(listener.status, 1);
      assert.equal(listener.stdout, "");
      const { root: _scratch, ...evidence } = receipt;
      console.log(
        JSON.stringify({
          ...evidence,
          mode: interrupt ? "killed" : "normal",
          wrapper: true,
          cliHash,
          serverHash,
          libraryHash,
          remaining: 0,
          scratchRemoved: true,
          listenerReleased: true,
        }),
      );
    }
  } finally {
    controls.stdinStream?.end();
    await stopGroup(controls.pgid);
  }
});
