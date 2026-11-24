import { BunServices } from "@effect/platform-bun";
import { HttpRefusal } from "@todo/client-core";
import { CatalogReply } from "@todo/contract";
import { Effect, Schema } from "effect";
import { CliError, Command } from "effect/cli";
import { afterAll, expect, it, vi } from "vitest";
import { withScratch } from "../../../harness/src/scratch.ts";
import { prepareArgv } from "../src/argv.ts";
import { catalogCommand } from "../src/catalog-commands.ts";
import { cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure, invalidArgs } from "../src/output.ts";
import { sessionFile } from "../src/session-files.ts";
import { cliTrace } from "../src/trace.ts";
import { attachments, ids, taskFields } from "./projection-fixtures.ts";

// P2 4dea301a: exercises `todo catalog` through `prepareArgv`, Effect CLI parsing, and `catalogCommand`
// against an in-memory client (zero ports, zero binaries).

vi.useFakeTimers();
vi.setSystemTime(new Date("2030-11-24T00:00:00.000Z"));
afterAll(() => vi.useRealTimers());

const decodeCatalog = Schema.decodeUnknownSync(CatalogReply);

const changedReply = decodeCatalog({
  unchanged: false,
  position: { generation: "gen-cat", seq: 8 },
  day: "2030-11-24",
  stamp: "stamp-1",
  now: "2030-11-24T12:00:00.000Z",
  profiles: [
    {
      id: ids.profile,
      name: "Work",
      created_at: "2030-11-20T00:00:00.000Z",
      updated_at: "2030-11-20T00:00:00.000Z",
      open_task_count: 1,
      inbox_task_count: 0,
    },
  ],
  projects: [
    {
      id: "project-1",
      profile_id: ids.profile,
      name: "Launch",
      created_at: "2030-11-20T00:00:00.000Z",
      updated_at: "2030-11-20T00:00:00.000Z",
      open_task_count: 1,
    },
  ],
  tags: [],
  counts: { all: 1, today: 1, overdue: 0, scheduled: 0, inbox: 0 },
  view: {
    name: "all",
    groups: [
      { name: "P1", task_ids: [ids.taskId] },
      { name: "P2", task_ids: [] },
      { name: "P3", task_ids: [] },
      { name: "P4", task_ids: [] },
    ],
  },
  tasks: [{ ...taskFields, attachments, tags: [] }],
});

const unchangedReply = decodeCatalog({
  unchanged: true,
  position: { generation: "gen-cat", seq: 8 },
  day: "2030-11-24",
  stamp: "stamp-1",
});

function makeMock(handlers: {
  readonly catalog?: (input: unknown) => Promise<unknown>;
  readonly refuse?: () => unknown;
}) {
  const calls: { route: string; input: unknown }[] = [];
  let signOuts = 0;
  let connects = 0;
  const api = {
    reads: {
      profiles: async () => [{ id: ids.profile, name: "Work" }],
      catalog: (input: unknown) => {
        calls.push({ route: "reads.catalog", input });
        if (handlers.refuse) return Promise.reject(handlers.refuse());
        return handlers.catalog
          ? handlers.catalog(input)
          : Promise.resolve(changedReply);
      },
    },
  };
  const client = {
    setScope: ({ profile }: { readonly profile: string | null }) => ({
      profile,
      request: async (fn: (a: typeof api, p: string) => Promise<unknown>) =>
        fn(api, profile ?? ids.profile),
    }),
    signOut: () => {
      signOuts++;
    },
  };
  return {
    calls,
    get connects() {
      return connects;
    },
    get signOuts() {
      return signOuts;
    },
    connect: async () => {
      connects++;
      return { client };
    },
  };
}

async function runCatalogCli(
  argv: readonly string[],
  mock: ReturnType<typeof makeMock>,
  database: string,
  defaultZone: () => string = () => "UTC",
) {
  const { args, format, validate } = prepareArgv(argv);
  const written: string[] = [];
  const host = {
    trace: cliTrace(undefined, "test"),
    write: (text: string) =>
      Effect.sync(() => {
        written.push(text);
      }),
    local: () => ({
      database,
      connect: mock.connect,
    }),
  } as never;
  const app = cliRoot.pipe(
    Command.withSubcommands([catalogCommand(host, defaultZone)]),
  );
  try {
    validate();
    await Effect.runPromise(
      Command.runWith(app, { version: "test", renderErrors: false })([
        ...args,
      ]).pipe(Effect.provide(BunServices.layer)),
    );
    return { exitCode: 0, text: written.join("") };
  } catch (error) {
    const failure = CliError.isCliError(error)
      ? invalidArgs(
          error._tag === "ShowHelp"
            ? error.errors.map(({ message }) => message).join("; ") ||
                "a subcommand is required; run todo --help"
            : String(error),
        )
      : asCliFailure(error);
    return {
      exitCode: failure.exitCode,
      text: renderFailure(failure, format),
    };
  }
}

async function withSession(fn: (database: string) => Promise<void>) {
  return withScratch("p2-catalog", async (root) => {
    const database = `${root}/todo.db`;
    sessionFile(database, {
      profile: "Work",
      credentialProfile: "ops key",
    }).save("sess_token");
    await fn(database);
  });
}

it("routes `catalog` through api.reads.catalog with machine zone default or explicit override and renders JSON / Markdown", async () => {
  await withSession(async (database) => {
    const mock = makeMock({});
    const jsonRes = await runCatalogCli(
      [
        "catalog",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      mock,
      database,
      () => "Pacific/Kiritimati",
    );
    expect(jsonRes.exitCode).toBe(0);
    expect(mock.calls[0]?.input).toEqual({
      params: { profile: ids.profile },
      query: { time_zone: "Pacific/Kiritimati" },
    });
    const parsed = JSON.parse(jsonRes.text) as Record<string, unknown>;
    expect(parsed.unchanged).toBe(false);
    expect(parsed.stamp).toBe("stamp-1");

    const unchangedMock = makeMock({ catalog: async () => unchangedReply });
    const explicitRes = await runCatalogCli(
      [
        "catalog",
        "--view",
        "today",
        "--tasks",
        "matching",
        "--project",
        "  ",
        "--attachment",
        "-x",
        "--text",
        "",
        "--prefix",
        "-dead",
        "--ready",
        "--blocked",
        "--time-zone",
        "America/Bogota",
        "--known-generation",
        "gen-cat",
        "--known-seq",
        "8",
        "--known-day",
        "2030-11-24",
        "--known-stamp",
        "stamp-1",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "md",
      ],
      unchangedMock,
      database,
      () => "UTC",
    );
    expect(explicitRes.exitCode).toBe(0);
    expect(unchangedMock.calls[0]?.input).toEqual({
      params: { profile: ids.profile },
      query: {
        view: "today",
        tasks: "matching",
        project: "  ",
        attachment: "-x",
        text: "",
        prefix: "-dead",
        ready: true,
        blocked: true,
        time_zone: "America/Bogota",
        known_generation: "gen-cat",
        known_seq: 8,
        known_day: "2030-11-24",
        known_stamp: "stamp-1",
      },
    });
    expect(explicitRes.text).toBe(
      "# Catalog\n\nUnchanged since seq 8, generation gen-cat, day 2030-11-24.\n",
    );

    const mdRes = await runCatalogCli(
      [
        "catalog",
        "--view",
        "all",
        "--time-zone",
        "America/Bogota",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "md",
      ],
      mock,
      database,
    );
    expect(mdRes.exitCode).toBe(0);
    expect(mdRes.text).toContain(
      "# Catalog\n\nAs of seq 8, generation gen-cat",
    );
    expect(mock.calls[1]?.input).toEqual({
      params: { profile: ids.profile },
      query: { view: "all", time_zone: "America/Bogota" },
    });
    expect(mock.signOuts).toBe(2);
  });
});

it("refuses invalid flags before connecting (0 connects) and translates server 400/422/403/404 refusals with signOut", async () => {
  await withSession(async (database) => {
    const parserMock = makeMock({});
    for (const badArgs of [
      ["--view", "tomorrow"],
      ["--project-id", ""],
      ["--text", "x".repeat(201)],
      ["--known-seq", "nope"],
      ["--known-generation", "gen-1"],
      ["--time-zone", "Mars/Olympus"],
      ["--ready=false"],
    ]) {
      const res = await runCatalogCli(
        ["catalog", ...badArgs, "--format", "json"],
        parserMock,
        database,
      );
      expect(res.exitCode, badArgs.join(" ")).toBe(2);
      expect(JSON.parse(res.text).code, badArgs.join(" ")).toBe("invalid_args");
    }
    expect(parserMock.connects).toBe(0);

    const filterUsageMock = makeMock({
      refuse: () =>
        new HttpRefusal(400, {
          exit_code: 2,
          exit_meaning: "validation or usage",
          generated_at: "2030-11-24T00:00:00Z",
          code: "invalid_args",
          message:
            "known_generation, known_seq, known_day and known_stamp go together",
        }),
    });
    const filterUsageRes = await runCatalogCli(
      [
        "catalog",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      filterUsageMock,
      database,
    );
    expect(filterUsageRes.exitCode).toBe(2);
    expect(JSON.parse(filterUsageRes.text)).toMatchObject({
      code: "invalid_args",
      message:
        "known_generation, known_seq, known_day and known_stamp go together",
    });

    const queryRejectedMock = makeMock({
      refuse: () =>
        new HttpRefusal(400, {
          exit_code: 2,
          exit_meaning: "validation or usage",
          generated_at: "2030-11-24T00:00:00Z",
          code: "invalid_query",
          message: "query rejected by server",
        }),
    });
    const queryRejectedRes = await runCatalogCli(
      [
        "catalog",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      queryRejectedMock,
      database,
    );
    expect(queryRejectedRes.exitCode).toBe(2);
    expect(JSON.parse(queryRejectedRes.text)).toMatchObject({
      code: "invalid_args",
      message: "query rejected by server",
    });

    const broadMock = makeMock({
      refuse: () =>
        new HttpRefusal(422, {
          exit_code: 2,
          exit_meaning: "validation or usage",
          generated_at: "2030-11-24T00:00:00Z",
          code: "search_too_broad",
          message: "narrow search query",
        }),
    });
    const broadRes = await runCatalogCli(
      [
        "catalog",
        "--text",
        "a",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      broadMock,
      database,
    );
    expect(broadRes.exitCode).toBe(2);
    expect(JSON.parse(broadRes.text)).toMatchObject({
      code: "search_too_broad",
      message: "narrow search query",
    });

    const notFoundMock = makeMock({
      refuse: () =>
        new HttpRefusal(404, {
          _tag: "ProfileNotFound",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
          generated_at: "2030-11-24T00:00:00Z",
          code: "not_found",
          message: "Profile not found",
        }),
    });
    const notFoundRes = await runCatalogCli(
      [
        "catalog",
        "--profile",
        "missing",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      notFoundMock,
      database,
    );
    expect(notFoundRes.exitCode).toBe(3);
    expect(JSON.parse(notFoundRes.text).message).toBe(
      "Profile not found; run todo init --profile <name>",
    );

    const authMock = makeMock({
      refuse: () =>
        new HttpRefusal(403, {
          _tag: "Forbidden",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
          message: "session expired",
        }),
    });
    const authRes = await runCatalogCli(
      [
        "catalog",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      authMock,
      database,
    );
    expect(authRes.exitCode).toBe(3);
    expect(JSON.parse(authRes.text).code).toBe("auth_required");

    expect(filterUsageMock.signOuts).toBe(1);
    expect(queryRejectedMock.signOuts).toBe(1);
    expect(broadMock.signOuts).toBe(1);
    expect(notFoundMock.signOuts).toBe(1);
    expect(authMock.signOuts).toBe(1);
  });
});
