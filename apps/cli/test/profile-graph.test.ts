import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { profileSnapshotFromBootstrap } from "@todo/client-core";
import { Effect, Schema } from "effect";
import { Command } from "effect/cli";
import { withScratch } from "../../../harness/src/scratch.ts";
import {
  edge,
  full,
  task,
} from "../../../packages/client-core/test/sync-fixture.ts";
import { prepareArgv } from "../src/argv.ts";
import { cliRoot } from "../src/command-context.ts";
import { ProfileGraphResponse } from "../src/dependency-shape.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure } from "../src/output.ts";
import { sessionFile } from "../src/session-files.ts";
import { taskCommands } from "../src/task-commands.ts";
import { cliTrace } from "../src/trace.ts";

// `todo graph` without a Task, `--depth` and `--critical` (ea65c0cb), over the Profile the Patch feed gives.

const cut = profileSnapshotFromBootstrap(
  full({
    tasks: [
      task("design", undefined, { energy: 3 }),
      task("code", undefined, { energy: 5 }),
      task("ship", undefined, { energy: 1 }),
      task("alone", undefined, { energy: 4 }),
    ],
    dependencies: [edge("code", "design"), edge("ship", "code")],
  }),
);

const run = (...argv: readonly string[]) =>
  withScratch("profile-graph", (root) => runIn(`${root}/todo.db`, argv));

async function runIn(database: string, argv: readonly string[]) {
  sessionFile(database, { profile: "work", credentialProfile: "tok" }).save(
    `td1.${"x".repeat(20)}.${"y".repeat(43)}`,
  );
  const { args, format, graphMermaid, validate } = prepareArgv([
    ...argv,
    "--profile",
    "work",
    "--credential-profile",
    "tok",
  ]);
  validate();
  const written: string[] = [];
  const requests: string[] = [];
  const stopped = Promise.withResolvers<void>();
  const client = {
    setScope: ({ profile }: { profile: string | null }) => ({
      profile,
      request: (call: (api: unknown, profile: string | null) => unknown) =>
        call(
          {
            reads: {
              profiles: () => {
                requests.push("reads.profiles");
                return Promise.resolve([{ id: cut.profile_id, name: "work" }]);
              },
            },
          },
          profile,
        ),
    }),
    syncProfile: () => {
      requests.push("sync");
      return {
        subscribe: () => () => undefined,
        getSnapshot: () => cut,
        done: stopped.promise,
        stop: () => stopped.resolve(),
        queryTasks: () =>
          Promise.resolve({ kind: "list", tasks: [...cut.tasks.values()] }),
      };
    },
    signOut: () => undefined,
  };
  const host = {
    trace: cliTrace(undefined, "test"),
    graphMermaid,
    write: (text: string) => Effect.sync(() => written.push(text)),
    local: () => ({
      database,
      connect: async () => ({ client }),
    }),
  } as never;
  const app = cliRoot.pipe(Command.withSubcommands(taskCommands(host)));
  try {
    await Effect.runPromise(
      Command.runWith(app, { version: "test", renderErrors: false })([
        ...args,
      ]).pipe(Effect.provide(BunServices.layer)),
    );
    return { exitCode: 0, text: written.join(""), requests };
  } catch (error) {
    const failure = asCliFailure(error);
    return {
      exitCode: failure.exitCode,
      text: renderFailure(failure, format),
      requests,
    };
  }
}
const json = async (...argv: readonly string[]) => {
  const { exitCode, text } = await run(...argv, "--format", "json");
  expect(exitCode, text).toBe(0);
  return Schema.decodeUnknownSync(ProfileGraphResponse)(JSON.parse(text));
};
const ids = (report: typeof ProfileGraphResponse.Type) =>
  report.nodes.map((node) => node.task.id);

it("prints the whole Profile's Dependencies with the Critical path", async () => {
  const report = await json("graph");
  expect(ids(report)).toEqual(["design", "code", "ship"]);
  expect(report.task_id).toBeNull();
  expect(report.unlinked_tasks).toBe(1);
  expect(report.critical_path).toEqual({
    chain: ["design", "code", "ship"],
    energy: 9,
    unweighted: 0,
  });
});

it("prints only direct prerequisites at --depth 1 and only the chain with --critical", async () => {
  const direct = await json("graph", "ship", "--depth", "1");
  expect(ids(direct)).toEqual(["code", "ship"]);
  expect(direct.depth).toBe(1);
  const critical = await json("graph", "code", "--critical");
  expect(ids(critical)).toEqual(["design", "code"]);
  expect(critical.critical_only).toBe(true);
});

it("prints Markdown and Mermaid", async () => {
  const md = await run("graph", "--format", "md");
  expect(md.text).toContain(
    "3 Tasks, 2 Dependencies. 1 Task without Dependencies not shown.",
  );
  expect(md.text).toContain("## Critical path\n\nEnergy 9\n\n1. ");
  expect(md.text).toContain("## Level 2");
  const mermaid = await run("graph", "--format", "mermaid");
  expect(mermaid.text).toMatch(/^flowchart TD/);
  expect(mermaid.exitCode).toBe(0);
});

it("refuses a depth without a Task or below 1 before it reads anything, and an unknown Task", async () => {
  for (const argv of [
    ["graph", "--depth", "1"],
    ["graph", "ship", "--depth", "0"],
  ]) {
    const refused = await run(...argv, "--format", "json");
    expect(refused.exitCode).toBe(2);
    expect(JSON.parse(refused.text).message).toContain("--depth");
    expect(refused.requests).toEqual([]);
  }
  const missing = await run("graph", "nope", "--critical", "--format", "json");
  expect(missing.exitCode).toBe(3);
});
