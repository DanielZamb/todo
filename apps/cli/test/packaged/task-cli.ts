import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  proveIsolation,
  sandboxExec,
} from "../../../../harness/src/isolation.ts";
import { loopbackPort } from "../../../../harness/src/listener.ts";
import {
  runGroup,
  startGroup,
  stopGroup,
} from "../../../../harness/src/process-group.ts";
import {
  protectScratch,
  withScratch,
} from "../../../../harness/src/scratch.ts";

import { proveCredentials } from "./task-cli-credentials.ts";
import { proveDeferred } from "./task-cli-deferred.ts";
import { proveLifecycle } from "./task-cli-lifecycle.ts";
import { provePlanning } from "./task-cli-planning.ts";
import { proveQuickAddTransport, quickAddZone } from "./task-cli-quick-add.ts";
import { proveRecurrence } from "./task-cli-recurrence.ts";
import { proveSearch } from "./task-cli-search.ts";
import { proveTerminal } from "./task-cli-terminal.ts";
import type { Invoke } from "./task-cli-types.ts";
import { proveHistoryWire } from "./task-cli-wire.ts";

const bin = resolve(process.argv[2] ?? ".scratch/bin");
const cli = process.argv[3] ? resolve(process.argv[3]) : join(bin, "todo");
const selection = process.argv[4] ?? "all";
const digest = (file: string) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const serverBinary = join(bin, "todo-server");
const identity = {
  cli: digest(cli),
  server: digest(serverBinary),
  engine: digest(join(bin, "libtodo-sqlite3.dylib")),
};
const signal = AbortSignal.timeout(60_000);
process.umask(0o022);
console.log(JSON.stringify({ identity, selection }));

function group(pgid: number, remaining: number, unreaped: number) {
  assert.equal(remaining + unreaped, 0);
  console.log(JSON.stringify({ pgid, remaining, unreaped }));
}

let scratch = "";
try {
  await withScratch("m42-products", async (root, env) => {
    scratch = root;
    const sandbox = await proveIsolation(
      root,
      { ...env, PATH: process.env.PATH ?? env.PATH },
      console.log,
      group,
    );
    const secret = `Inert fixture ${randomUUID()}`;
    const stdin = `  ${secret}\r\nnot a passphrase\n`;
    const db = (name: string) => join(root, `${name}.db`);
    const servers: ReturnType<typeof startGroup>[] = [];

    const invoke: Invoke = async (
      database: string,
      args: readonly string[],
      format = "json",
      input?: string,
    ) => {
      signal.throwIfAborted();
      const argv = [...args, "--db", database, "--format", format];
      const result = await runGroup(
        [sandboxExec, "-f", sandbox, cli, ...argv],
        {
          cwd: root,
          env: {
            ...env,
            TODO_PORT: "0",
            ...(selection === "quick-add-transport" && { TZ: quickAddZone }),
          },
          timeoutMs: 9000,
          signal,
          evidence: group,
          ...(input && { stdin: input }),
        },
      );
      assert(
        !result.stdout.includes(secret) && !result.stderr.includes(secret),
      );
      assert.equal(result.signal, null);
      const diagnosticPrefix = "M4-2 interaction ";
      const lines = result.stderr.split("\n");
      const events = lines
        .filter((line) => line.startsWith(diagnosticPrefix))
        .map((line) => JSON.parse(line.slice(diagnosticPrefix.length)));
      const stderr = lines
        .filter((line) => !line.startsWith(diagnosticPrefix))
        .join("\n");
      const observation = {
        ...result,
        stderr,
        events,
        ...(format === "json" && { value: JSON.parse(result.stdout) }),
      };
      console.log(
        JSON.stringify({
          args,
          format,
          observation,
          ...(selection === "planning" && { argv, signal: result.signal }),
        }),
      );
      return observation;
    };
    const start = async (database: string) => {
      const server = startGroup([sandboxExec, "-f", sandbox, serverBinary], {
        cwd: root,
        env: { ...env, TODO_DB: database, TODO_PORT: "0" },
      });
      servers.push(server);
      const ready = AbortSignal.timeout(6000);
      assert(server.pgid);
      for (;;) {
        ready.throwIfAborted();
        assert(server.running, server.stderr);
        const port = loopbackPort(server.pgid);
        if (port !== undefined) {
          console.log(
            JSON.stringify({
              serverPid: server.pgid,
              port,
              ready: server.stdout,
            }),
          );
          return port;
        }
        await delay(50, undefined, { signal: ready });
      }
    };
    const a = db("a");
    const b = db("b");
    const login = ["login", "--username", "ignored", "--password-stdin"];
    const sessionPath = (database: string, profile: string) =>
      join(
        `${database}.credentials`,
        `session-${createHash("sha256").update(profile).digest("hex")}`,
      );
    try {
      if (selection === "planning") {
        const argv = ["--version"];
        const version = await runGroup(
          [sandboxExec, "-f", sandbox, cli, ...argv],
          {
            cwd: root,
            env,
            timeoutMs: 5000,
            signal,
            evidence: group,
          },
        );
        assert.equal(version.exitCode, 0);
        assert.match(
          version.stdout,
          /^todo 0\.1\.0 build=[0-9a-f]{40} contract=[0-9a-f]{64}\n$/u,
        );
        console.log(JSON.stringify({ argv, ...version }));
      }
      if (selection === "reference" || selection === "all") {
        const addHelp = await invoke(a, ["help", "add"]);
        assert.equal(addHelp.exitCode, 0);
        assert.match(addHelp.value.text, /--parse/u);
        const help = await invoke(a, ["help", "done"]);
        assert.equal(help.exitCode, 0);
        assert.match(help.value.text, /--expected-version/u);
        const man = await invoke(a, ["man", "rm"], "md");
        assert.equal(man.exitCode, 0);
        assert.match(man.stdout, /confirm_from_version/u);
        assert.match(man.stdout, /--with-dependencies/u);
        const schema = await invoke(a, ["schema", "error"]);
        assert.equal(schema.exitCode, 0);
        assert.match(schema.stdout, /"current_version"/u);
        assert.match(schema.stdout, /"latest"/u);
        assert.doesNotMatch(schema.stdout, /"row_version"|"entity_version"/u);
        const history = await invoke(a, ["schema", "history"]);
        assert.match(history.stdout, /"row_version"/u);
        assert.match(history.stdout, /"entity_version"/u);
        assert(!existsSync(a));
      }
      if (selection === "reference") return;
      if (selection === "deferred" || selection === "all") {
        await proveDeferred(invoke, db, sessionPath);
      }
      if (selection === "deferred") return;

      const port = await start(a);
      const initialized = await invoke(
        a,
        ["init", "--password-stdin"],
        "json",
        `${secret}\n`,
      );
      assert.equal(initialized.exitCode, 0);
      assert.equal(
        initialized.stderr,
        selection === "all"
          ? ""
          : "Notice: This CLI is optimized for agents and strict consistency. Human? run `todo --help-human-flag` for guided onboarding.\n",
      );
      const signed = await invoke(a, login, "json", stdin);
      assert.equal(signed.exitCode, 0);
      assert.deepEqual(Object.keys(signed.value), [
        "generated_at",
        "owner",
        "profile",
        "expires_at",
      ]);
      assert.equal(signed.value.owner, "owner");
      assert.equal(signed.value.profile, "default");
      const file = sessionPath(a, "default");
      assert.equal(statSync(`${a}.credentials`).mode & 0o777, 0o700);
      assert.equal(statSync(file).mode & 0o777, 0o600);
      const bearer = readFileSync(file, "utf8");
      assert.match(bearer, /^\S+$/u);
      assert(!bearer.includes(secret));
      if (selection === "planning") {
        await provePlanning(invoke, a);
        return;
      }
      if (selection === "recurrence") {
        const ready = JSON.parse(servers[0]?.stdout.split("\n")[0] ?? "{}");
        assert.equal(typeof ready.build, "string");
        await proveRecurrence({
          invoke,
          database: a,
          proxied: b,
          sessionPath: sessionPath(b, "default"),
          port,
          build: ready.build,
          bearer,
        });
        return;
      }
      if (selection === "quick-add-transport") {
        const ready = JSON.parse(servers[0]?.stdout.split("\n")[0] ?? "{}");
        assert.equal(typeof ready.build, "string");
        await proveQuickAddTransport({
          invoke,
          database: a,
          proxied: b,
          sessionPath: sessionPath(b, "default"),
          port,
          build: ready.build,
          bearer,
        });
        return;
      }
      if (selection === "search" || selection === "search-baseline") {
        await proveSearch(invoke, a, selection === "search-baseline");
        return;
      }
      if (selection === "credentials" || selection === "all") {
        await proveCredentials({
          invoke,
          a,
          b,
          login,
          stdin,
          start,
          sessionPath,
          file,
          bearer,
          servers,
          root,
          secret,
        });
      }
      if (selection === "all" || selection === "terminal")
        await proveTerminal({
          root,
          env,
          sandbox,
          cli,
          database: a,
          secret,
          group,
        });
      if (!["credentials", "terminal", "wire"].includes(selection))
        await proveLifecycle(
          invoke,
          a,
          signed,
          selection,
          selection === "all"
            ? (task) =>
                proveTerminal({
                  root,
                  env,
                  sandbox,
                  cli,
                  database: a,
                  secret,
                  group,
                  task,
                })
            : undefined,
        );
      if (selection === "wire" || selection === "all") {
        const node = Bun.which("node");
        assert(node);
        await proveHistoryWire({
          invoke,
          database: a,
          readerFile: sessionPath(a, "fixture-read"),
          async wire(operation, id) {
            const result = await runGroup(
              [
                sandboxExec,
                "-f",
                sandbox,
                node,
                join(import.meta.dirname, "task-http.mjs"),
                String(port),
                operation,
                ...(id ? [id] : []),
              ],
              {
                cwd: root,
                env,
                stdin: bearer,
                timeoutMs: 8000,
                signal,
                evidence: group,
              },
            );
            assert.equal(result.exitCode, 0, result.stderr);
            return JSON.parse(result.stdout);
          },
        });
      }
    } finally {
      for (const server of servers.reverse()) {
        await protectScratch(root, () => stopGroup(server.pgid, group));
        assert(server.pgid);
        assert.equal(loopbackPort(server.pgid), undefined);
        if (selection === "recurrence" || selection === "planning")
          console.log(JSON.stringify({ serverExit: await server.exited }));
      }
    }
  });
} finally {
  assert(!existsSync(scratch), "scratch root remained");
  assert.deepEqual(
    {
      cli: digest(cli),
      server: digest(serverBinary),
      engine: digest(join(bin, "libtodo-sqlite3.dylib")),
    },
    identity,
  );
  console.log(JSON.stringify({ scratchReleased: scratch }));
}
