import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { ClientFailure, HttpRefusal } from "@todo/client-core";
import { exitStatus, QuickAddDraft } from "@todo/contract";
import { Effect, Schema } from "effect";
import { Command } from "effect/cli";
import { withScratch } from "../../../harness/src/scratch.ts";
import { type CommandHost, cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure } from "../src/output.ts";
import { parseCommand, prepareParseInput } from "../src/parse-command.ts";
import { sessionFile } from "../src/session-files.ts";
import { cliTrace } from "../src/trace.ts";

type RouteCall = {
  readonly route: string;
  readonly profile: string | null;
  readonly arg?: unknown;
};

const sampleDraft = Schema.decodeUnknownSync(QuickAddDraft)({
  title: "Buy milk",
  due_at: { kind: "date", date: "2030-11-25" },
  scheduled_at: null,
  priority: "P1",
  tags: ["home"],
  project: null,
});

const profileScopeForbidden = () =>
  new HttpRefusal(403, {
    _tag: "Forbidden",
    message: "profile_scope",
    exit_code: 3,
    exit_meaning: "not found or auth missing",
    generated_at: "2030-01-01T00:00:00Z",
    code: "forbidden",
  });

function makeServer(handlers: {
  readonly quickAdd?: (arg: unknown) => Promise<unknown>;
}) {
  const calls: RouteCall[] = [];
  const api = {
    reads: {
      profiles: async (arg: unknown) => {
        calls.push({ route: "reads.profiles", profile: null, arg });
        return [{ id: "profile-1", name: "work" }];
      },
      quickAdd: async (arg: { params: { profile: string } }) => {
        calls.push({
          route: "reads.quickAdd",
          profile: arg.params.profile,
          arg,
        });
        if (handlers.quickAdd) return handlers.quickAdd(arg);
        return sampleDraft;
      },
    },
  };
  const client = {
    setScope: ({ profile }: { profile: string | null }) => ({
      profile,
      request: async (
        fn: (api: unknown, profile: string | null) => Promise<unknown>,
      ) => fn(api, profile),
    }),
    signOut: () => {},
  };
  return { calls, client };
}

async function runParse(
  argv: readonly string[],
  server: ReturnType<typeof makeServer>,
) {
  return withScratch("cli-parse", async (root) => {
    const database = `${root}/todo.db`;
    sessionFile(database, { profile: "work" }).save("tok_test");
    const chunks: string[] = [];
    const format = argv.includes("json")
      ? "json"
      : argv.includes("table")
        ? "table"
        : "md";
    const host: CommandHost = {
      local: () =>
        ({
          database,
          mode: "server",
          connect: async () => ({ client: server.client }),
        }) as unknown as ReturnType<CommandHost["local"]>,
      write: (text) =>
        Effect.sync(() => {
          chunks.push(text);
        }),
      trace: cliTrace(undefined, "dev"),
      graphMermaid: false,
    };
    const program = cliRoot.pipe(
      Command.withSubcommands([parseCommand(host)] as never),
    );
    try {
      await Effect.runPromise(
        Command.runWith(program as never, {
          version: "test",
          renderErrors: false,
        })(["--db", database, "--profile", "work", ...argv]).pipe(
          Effect.provide(BunServices.layer),
        ) as never,
      );
      return { exitCode: 0, text: chunks.join("") };
    } catch (error) {
      const cliError = asCliFailure(error);
      return {
        exitCode: cliError.exitCode,
        text: renderFailure(cliError, format),
      };
    }
  });
}

it("joins words, calls reads.quickAdd without mutating Tasks, and renders json/md/table", async () => {
  const jsonServer = makeServer({});
  const jsonRes = await runParse(
    ["parse", "Buy", "milk", "tomorrow", "p1", "#home", "--format", "json"],
    jsonServer,
  );
  expect(jsonRes.exitCode).toBe(0);
  expect(jsonServer.calls.map((c) => c.route)).toEqual([
    "reads.profiles",
    "reads.quickAdd",
  ]);
  expect(jsonServer.calls[1]?.arg).toMatchObject({
    params: { profile: "profile-1" },
    payload: { text: "Buy milk tomorrow p1 #home" },
  });
  expect(JSON.parse(jsonRes.text)).toMatchObject({
    title: "Buy milk",
    due_at: "2030-11-25",
    scheduled_at: null,
    priority: "P1",
    tags: ["home"],
    project: null,
  });

  const mdRes = await runParse(["parse", "Buy milk"], makeServer({}));
  expect(mdRes.exitCode).toBe(0);
  expect(mdRes.text).toContain("# Parsed Task");
  expect(mdRes.text).toContain("- title: Buy milk");

  const tableRes = await runParse(
    ["parse", "Buy milk", "--format", "table"],
    makeServer({}),
  );
  expect(tableRes.exitCode).toBe(0);
  expect(tableRes.text).toBe(
    "TITLE\tPRIORITY\tDUE_AT\tSCHEDULED_AT\tPROJECT\tTAGS\nBuy milk\tP1\t2030-11-25\t\t\thome\n",
  );
});

it("refuses empty, whitespace-only, or oversized text pre-connect with exit 2", async () => {
  expect(() => prepareParseInput(["   "])).toThrow(
    "Quick-add text must not be empty",
  );
  expect(() => prepareParseInput(["a".repeat(2_001)])).toThrow(
    "at most 2000 characters",
  );

  for (const args of [
    ["parse", "--format", "json"],
    ["parse", "   ", "--format", "json"],
    ["parse", "x".repeat(2_001), "--format", "json"],
  ]) {
    const server = makeServer({});
    const res = await runParse(args, server);
    expect(res.exitCode, args.slice(0, 2).join(" ")).toBe(2);
    expect(JSON.parse(res.text)).toMatchObject({ code: "invalid_args" });
    expect(server.calls).toEqual([]);
  }
});

it("maps 422 InvalidTaskInput, write_outcome_unknown, 404, and 403 profile_scope", async () => {
  const badInputServer = makeServer({
    quickAdd: async () => {
      throw new HttpRefusal(422, {
        _tag: "InvalidTask",
        message: "invalid due date",
        ...exitStatus(2),
      });
    },
  });
  const badInput = await runParse(
    ["parse", "Buy", "milk", "--format", "json"],
    badInputServer,
  );
  expect(badInput.exitCode).toBe(2);
  expect(JSON.parse(badInput.text)).toMatchObject({
    code: "invalid_args",
    message: "invalid due date",
  });

  const unknownServer = makeServer({
    quickAdd: async () => {
      throw new ClientFailure(
        { code: "write_outcome_unknown", exitCode: 1 },
        "outcome unknown",
      );
    },
  });
  const unknown = await runParse(
    ["parse", "Buy", "milk", "--format", "json"],
    unknownServer,
  );
  expect(unknown.exitCode).toBe(1);
  expect(JSON.parse(unknown.text)).toMatchObject({ code: "server_required" });

  const notFoundServer = makeServer({
    quickAdd: async () => {
      throw new HttpRefusal(404, { message: "Profile not found" });
    },
  });
  const missing = await runParse(
    ["parse", "Buy", "milk", "--format", "json"],
    notFoundServer,
  );
  expect(missing.exitCode).toBe(3);
  expect(missing.text).toContain("Profile not found");

  const scopeServer = makeServer({
    quickAdd: async () => {
      throw profileScopeForbidden();
    },
  });
  const scoped = await runParse(
    ["parse", "Buy", "milk", "--format", "json"],
    scopeServer,
  );
  expect(scoped.exitCode).toBe(3);
  expect(scoped.text).toContain("Profile not found");
});
