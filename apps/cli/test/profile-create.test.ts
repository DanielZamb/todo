import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { ClientFailure } from "@todo/client-core";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { withScratch } from "../../../harness/src/scratch.ts";
import { prepareArgv } from "../src/argv.ts";
import { cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure } from "../src/output.ts";
import { profileCommands } from "../src/profile-commands.ts";
import { initFailure } from "../src/profile-create.ts";
import { sessionFile } from "../src/session-files.ts";
import { cliTrace } from "../src/trace.ts";

const run = (
  argv: readonly string[],
  { token = false }: { token?: boolean | undefined } = {},
) =>
  withScratch("profile-create", async (root) => {
    const database = `${root}/todo.db`;
    sessionFile(database, { profile: "default" }).save("sess_owner_token");
    const { args, format, validate } = prepareArgv(argv);
    const written: string[] = [];
    const created: string[] = [];
    const listed = ["Work"];
    const api = {
      credentials: {
        whoami: async () => ({ body: { profile: token ? "prof-work" : null } }),
      },
      reads: {
        profiles: async () =>
          listed.map((name) => ({ id: `id-${name}`, name })),
      },
    };
    const host = {
      trace: cliTrace(undefined, "test"),
      write: (text: string) => Effect.sync(() => written.push(text)),
      local: () => ({
        database,
        connect: async () => ({
          client: {
            setScope: () => ({
              request: async (call: (value: typeof api) => unknown) =>
                call(api),
            }),
          },
        }),
        initialize: async ({ profile }: { profile: string }) => {
          created.push(profile);
          listed.push(profile);
          return { kind: "initialized" };
        },
      }),
    } as never;
    const app = cliRoot.pipe(Command.withSubcommands(profileCommands(host)));
    try {
      validate();
      await Effect.runPromise(
        Command.runWith(app, { version: "test", renderErrors: false })([
          ...args,
        ]).pipe(Effect.provide(BunServices.layer)),
      );
      return { exitCode: 0, text: written.join(""), created };
    } catch (error) {
      const failure = asCliFailure(error);
      return {
        exitCode: failure.exitCode,
        text: renderFailure(failure, format),
        created,
      };
    }
  });

it("creates a Profile and prints its id, in json and md", async () => {
  const json = await run(["profile", "create", " Home ", "--format", "json"]);
  expect(json.exitCode, json.text).toBe(0);
  expect(JSON.parse(json.text)).toMatchObject({
    profile: { id: "id-Home", name: "Home" },
    dry_run: false,
  });
  expect(json.created).toEqual(["Home"]);
  expect((await run(["profile", "create", "Home"])).text).toBe(
    'Created Profile "Home" (id-Home)\n',
  );
});

it("writes nothing in a dry run", async () => {
  const dry = await run([
    "profile",
    "create",
    "Home",
    "--dry-run",
    "--format",
    "json",
  ]);
  expect(JSON.parse(dry.text)).toMatchObject({
    profile: { id: null, name: "Home" },
    dry_run: true,
  });
  expect(dry.created).toEqual([]);
});

it("refuses a taken name, an empty or long one, and a Token, without writing", async () => {
  const cases = [
    { argv: ["work"], code: "profile_exists", exit: 2 },
    { argv: ["work", "--dry-run"], code: "profile_exists", exit: 2 },
    { argv: ["  "], code: "invalid_args", exit: 2 },
    { argv: ["n".repeat(201)], code: "invalid_args", exit: 2 },
    { argv: ["Home"], token: true, code: "forbidden", exit: 3 },
  ];
  for (const { argv, token, code, exit } of cases) {
    const refused = await run(
      ["profile", "create", ...argv, "--format", "json"],
      { token },
    );
    expect(refused.exitCode).toBe(exit);
    expect(JSON.parse(refused.text).code).toBe(code);
    expect(refused.created).toEqual([]);
  }
});

it("says after a second init with a passphrase which command to run", () => {
  const refusal = () =>
    new ClientFailure(
      { code: "auth_required", exitCode: 3 },
      "invalid or expired session",
    );
  const again = initFailure(refusal(), "home", "a long passphrase");
  expect(again).toMatchObject({ exitCode: 3, code: "auth_required" });
  expect(again.message).toContain("todo login --profile home");
  expect(again.message).toContain("todo profile create <name>");
  // A passphrase the server cannot accept is not told that an Owner exists.
  expect(initFailure(refusal(), "home", "short").message).toBe(
    "invalid or expired session",
  );
});
