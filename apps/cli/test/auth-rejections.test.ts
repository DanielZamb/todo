import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { createClient } from "@todo/client-core";
import { CONTRACT_MAJOR, CONTRACT_MAJOR_HEADER } from "@todo/contract";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { prepareArgv } from "../src/argv.ts";
import { type CommandHost, cliRoot } from "../src/command-context.ts";
import { diagnosticsCommands } from "../src/diagnostics-commands.ts";
import { asCliFailure } from "../src/output.ts";
import { sessionFile } from "../src/session-files.ts";
import { cliTrace } from "../src/trace.ts";

const page = {
  rejections: [
    {
      seq: 42,
      occurred_at: "2030-01-01T00:00:05.000Z",
      action: "mutate",
      detail: "write_scope",
      actor: "credential-1",
      actor_kind: "token",
      actor_label: "night\treader",
      profile: "work",
      later_field: "strip-me",
    },
    {
      seq: 40,
      occurred_at: "2030-01-01T00:00:00.000Z",
      action: "signIn",
      detail: "invalid_passphrase",
      actor: "anonymous",
      actor_kind: "anonymous",
      profile: null,
    },
  ],
  next_before: 40,
};

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      [CONTRACT_MAJOR_HEADER]: `${CONTRACT_MAJOR}`,
    },
  });

async function run(argv: readonly string[], answer = () => reply(200, page)) {
  const scratch = createScratchDirectory("cli-rejections-");
  try {
    const database = join(scratch.path, "todo.db");
    sessionFile(database, { profile: "default" }).save("ses_rejections");
    const requests: string[] = [];
    let output = "";
    const { args, command } = prepareArgv(argv);
    const host: CommandHost = {
      trace: cliTrace(command, "dev"),
      write: (text) =>
        Effect.sync(() => {
          output += text;
        }),
      graphMermaid: false,
      local: () =>
        ({ database, mode: "server" }) as unknown as ReturnType<
          CommandHost["local"]
        >,
      connectServer: (baseUrl) =>
        createClient({
          baseUrl,
          http: async (request) => {
            const { pathname, search } = new URL(request.url);
            requests.push(`${request.method} ${pathname}${search}`);
            return answer();
          },
        }),
    };
    try {
      await Effect.runPromise(
        Command.runWith(
          cliRoot.pipe(
            Command.withSubcommands([...diagnosticsCommands(host)]),
          ) as never,
          { version: "test", renderErrors: false },
        )([...args]).pipe(Effect.provide(BunServices.layer)) as never,
      );
      return { exitCode: 0, output, requests };
    } catch (error) {
      const { exitCode, code, message } = asCliFailure(error);
      return { exitCode, code, message, output, requests };
    }
  } finally {
    scratch.remove();
  }
}

const command = [
  "diagnostics",
  "rejections",
  "--server",
  "http://127.0.0.1:4311",
];

it("prints a page of refused attempts as JSON, a table and text, and passes the page asked for", async () => {
  const printed = await run([
    ...command,
    "--limit",
    "2",
    "--before",
    "50",
    "--format",
    "json",
  ]);
  expect(printed.requests).toEqual([
    "GET /diagnostics/auth-rejections?limit=2&before=50",
  ]);
  const { generated_at, ...body } = JSON.parse(printed.output);
  expect(generated_at).toMatch(/Z$/u);
  const [first, second] = page.rejections;
  const { later_field: _dropped, ...kept } = first as Record<string, unknown>;
  expect(body).toEqual({ rejections: [kept, second], next_before: 40 });

  const table = await run([...command, "--format", "table"]);
  expect(table.requests).toEqual(["GET /diagnostics/auth-rejections"]);
  expect(table.output.split("\n")).toEqual([
    "SEQ\tTIME\tACTION\tREASON\tACTOR\tTOKEN\tPROFILE",
    "42\t2030-01-01T00:00:05Z\tmutate\twrite_scope\ttoken\tnight reader\twork",
    "40\t2030-01-01T00:00:00Z\tsignIn\tinvalid_passphrase\tanonymous\t-\t-",
    "",
  ]);

  const text = await run([...command, "--format", "md"]);
  expect(text.output).toBe(
    [
      "# Refused access attempts",
      "",
      "- 2030-01-01T00:00:05Z Write: Read-only credential (Token night reader, Profile work)",
      "- 2030-01-01T00:00:00Z Sign in: Wrong passphrase (Unknown caller)",
      "",
      "Older ones: todo diagnostics rejections --before 40",
      "",
    ].join("\n"),
  );
});

it("says so when nothing was refused", async () => {
  const none = await run([...command, "--format", "md"], () =>
    reply(200, { rejections: [], next_before: null }),
  );
  expect(none.output).toBe("# Refused access attempts\n\n_None._\n");
});

it("refuses a page size or a position it cannot ask for before any request, and says a Token may not read it", async () => {
  for (const [flag, value] of [
    ["--limit", "0"],
    ["--limit", "201"],
    ["--limit", "many"],
    ["--before", "0"],
    ["--before", "1.5"],
  ] as const)
    expect(await run([...command, flag, value])).toMatchObject({
      exitCode: 2,
      code: "invalid_args",
      requests: [],
      message: expect.stringContaining(flag),
    });
  expect(
    await run(command, () =>
      reply(403, {
        _tag: "Forbidden",
        message: "owner_required",
        exit_code: 3,
        exit_meaning: "not found or auth missing",
      }),
    ),
  ).toMatchObject({ exitCode: 3, code: "forbidden" });
});
