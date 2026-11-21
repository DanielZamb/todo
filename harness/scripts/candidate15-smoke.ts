import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { Schema } from "effect";
import { withCleanup } from "../src/cleanup-error.mjs";
import {
  type Candidate15Session,
  withCandidate15Build,
  withCandidate15Runner,
} from "../src/index.ts";

const onGroupExit = (pgid: number, remaining: number) =>
  console.log(JSON.stringify({ pgid, remaining }));
const interrupted = new AbortController();
const taskList = Schema.decodeUnknownSync(
  Schema.Struct({
    tasks: Schema.Array(
      Schema.Struct({ id: Schema.String, title: Schema.String }),
    ),
  }),
);
const authError = Schema.decodeUnknownSync(
  Schema.Struct({ code: Schema.Literal("auth_required") }),
);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => interrupted.abort(new Error(signal)));

async function cli(
  session: Candidate15Session,
  args: string[],
  stdin?: string,
  expectedExit = 0,
): Promise<unknown> {
  const result = await session.cli([...args, "--format", "json"], {
    ...(stdin !== undefined && { stdin }),
  });
  console.log(JSON.stringify({ command: args[0], exit: result.exitCode }));
  assert.equal(
    result.exitCode,
    expectedExit,
    `Unexpected ${args[0]} result: ${result.stderr || result.stdout}`,
  );
  return JSON.parse(result.stdout);
}

async function initialize(session: Candidate15Session) {
  const passphrase = `${randomBytes(24).toString("hex")}\n`;
  await cli(session, ["init", "--password-stdin"], passphrase);
  await cli(session, ["login", "--password-stdin"], passphrase);
}

const smoke = (binDirectory: string) =>
  withCandidate15Runner(
    {
      binDirectory,
      onIsolation: console.log,
      onGroupExit,
      onListen: (pgid, port) => console.log(JSON.stringify({ pgid, port })),
      signal: AbortSignal.any([
        interrupted.signal,
        AbortSignal.timeout(45_000),
      ]),
    },
    async (runner) => {
      console.log(JSON.stringify({ ...runner.identity, versionExit: 0 }));
      const failure = new Error("intentional Scenario callback failure");
      const roots: string[] = [];
      const run = async () => {
        await runner.withSession(async (first) => {
          roots.push(dirname(first.home));
          const response = await first.request("/health");
          assert.equal(response.status, 200);
          assert.deepEqual(await response.json(), first.health);
          console.log(
            JSON.stringify({ status: response.status, ...first.health }),
          );
          await initialize(first);
          await cli(first, ["add", "reset-passphrase"]);
          const added = taskList(await cli(first, ["list"])).tasks[0];
          assert.equal(added?.title, "reset-passphrase");
          const id = added?.id;
          assert.ok(id);
          await cli(first, [
            "edit",
            id,
            "--title",
            "reset-passphrase",
            "--desc",
            "Runner isolation sentinel",
            "--expected-version",
            "1",
          ]);
          assert.throws(
            () => first.cli(["--profile", "default", "reset-passphrase"]),
            {
              message:
                "Candidate 15 reset-passphrase requires macOS account authentication",
            },
          );
          console.log(
            "CLI accepted the literal Task title and refused the OS-auth subcommand before launch",
          );
          const before = taskList(await cli(first, ["list"]));
          assert.deepEqual(
            before.tasks.map((task) => task.title),
            ["reset-passphrase"],
          );

          await assert.rejects(
            runner.withSession(async (second) => {
              roots.push(dirname(second.home));
              assert.notEqual(second.home, first.home);
              assert.notEqual(second.database, first.database);
              assert.notEqual(second.port, first.port);
              assert.equal(existsSync(first.database), true);
              assert.equal(existsSync(second.database), true);
              authError(await cli(second, ["whoami"], undefined, 3));
              console.log(
                "intentional negative: second HOME has no Session (auth_required)",
              );
              await initialize(second);
              const secondList = taskList(await cli(second, ["list"]));
              assert.deepEqual(secondList.tasks, []);
              console.log("second database lists zero Tasks");
              throw failure;
            }),
            (error: unknown) => error === failure,
          );
          assert.equal(roots.length, 2);
          assert.equal(existsSync(roots[1] ?? ""), false);
          const after = taskList(await cli(first, ["list"]));
          assert.deepEqual(after.tasks, before.tasks);
          console.log("first database still lists its sentinel Task");
        });
      };
      await withCleanup(run, () => {
        for (const root of roots) assert.equal(existsSync(root), false);
      });
      console.log("scratch roots removed after success and callback failure");
    },
  );

const [mode, path, store] = process.argv.slice(2);
if (mode === "--built" && path && !store) {
  await smoke(path);
} else if (mode === "--build" && path && store) {
  await withCandidate15Build(
    {
      sourceRepo: path,
      pnpmStore: store,
      signal: interrupted.signal,
      onLog: console.log,
      onGroupExit,
    },
    smoke,
  );
} else {
  throw new Error(
    "Usage: candidate15-smoke.ts --built <bin directory> | --build <repo> <pnpm store>",
  );
}
