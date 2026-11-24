import { writeFileSync } from "node:fs";
import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import { exitStatus, NotFound } from "@todo/contract";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { withScratch } from "../../../harness/src/scratch.ts";
import { prepareArgv } from "../src/argv.ts";
import { cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure } from "../src/output.ts";
import { sessionFile } from "../src/session-files.ts";
import { taskCommands } from "../src/task-commands.ts";
import { cliTrace } from "../src/trace.ts";

// P1 886e3d5a. A credential that cannot reach the Profile a command names: the CLI sends the user's real
// operation to the Profile-scoped route and the server refuses it (403, `Forbidden`, `profile_scope`); the CLI
// prints candidate 15's answer, exit 3, in every format, and sends nothing after that first refusal. These tests
// run every Profile-scoped command (`taskCommands`, the list the program itself uses) against a stand-in server
// that refuses every Profile route and counts what reached it.

type Call = { readonly route: string; readonly profile: string | null };

const forbidden = (message: string) =>
  new HttpRefusal(403, {
    _tag: "Forbidden",
    message,
    exit_code: 3,
    exit_meaning: "not found or auth missing",
    generated_at: "2026-11-22T00:00:00Z",
    code: "forbidden",
  });
const profileScope = () => forbidden("profile_scope");

// The server: `reads.profiles` lists the Profiles the credential can reach; every other route answers `refuse`.
function standIn({
  reachable,
  refuse,
  tasks,
}: {
  readonly reachable: readonly { id: string; name: string }[];
  readonly refuse: () => unknown;
  /** When given, the Profile's Task query works and returns these Tasks; only the routes refuse. */
  readonly tasks?: readonly string[];
}) {
  const calls: Call[] = [];
  const api = new Proxy(
    {},
    {
      get: (_, group: string) =>
        new Proxy(
          {},
          {
            get:
              (_, endpoint: string) =>
              (input?: { params?: { profile?: string } }) => {
                calls.push({
                  route: `${group}.${endpoint}`,
                  profile: input?.params?.profile ?? null,
                });
                if (group === "reads" && endpoint === "profiles")
                  return Promise.resolve(reachable);
                return Promise.reject(refuse());
              },
          },
        ),
    },
  );
  const scoped = (profile: string | null) => ({
    profile,
    request: async (
      call: (api: unknown, profile: string | null) => Promise<unknown>,
    ) => call(api, profile),
    // The Patch feed a write's receipt and a Revert read: a refusal ends it before its first frame.
    patches: () => {
      calls.push({ route: "patches.stream", profile });
      return {
        next: () => Promise.reject(refuse()),
        return: () => Promise.resolve({ done: true, value: undefined }),
      };
    },
  });
  const client = {
    setScope: ({ profile }: { profile: string | null }) => scoped(profile),
    // The Profile Patch feed: a refusal ends the sync before its first cut, as client-core does.
    syncProfile: ({ profile }: { profile: string | null }) => {
      calls.push({ route: "patches.stream", profile });
      if (tasks !== undefined) {
        const cut = {};
        const stopped = Promise.withResolvers<void>();
        return {
          subscribe: () => () => undefined,
          getSnapshot: () => cut,
          done: stopped.promise,
          stop: () => stopped.resolve(),
          queryTasks: () =>
            Promise.resolve({
              kind: "list",
              tasks: tasks.map((id) => ({ id, version: 1, occurrence: null })),
            }),
        };
      }
      const done = Promise.reject(refuse());
      done.catch(() => undefined);
      return {
        subscribe: () => () => undefined,
        getSnapshot: () => null,
        done,
        stop: () => undefined,
        queryTasks: () => Promise.reject(new Error("no cut")),
      };
    },
    signOut: () => undefined,
  };
  return { calls, client };
}

async function run(
  argv: readonly string[],
  world: ReturnType<typeof standIn>,
  database: string,
) {
  const { args, format, graphMermaid, validate } = prepareArgv(argv);
  validate();
  const written: { text: string; stream: string }[] = [];
  const host = {
    trace: cliTrace(undefined, "test"),
    graphMermaid,
    write: (text: string, stream?: { fd?: number }) =>
      Effect.sync(() => {
        written.push({
          text,
          stream: stream === undefined ? "stdout" : "other",
        });
      }),
    local: () => ({
      database,
      connect: async () => ({ client: world.client }),
    }),
  } as never;
  const app = cliRoot.pipe(Command.withSubcommands(taskCommands(host)));
  try {
    await Effect.runPromise(
      Command.runWith(app, { version: "test", renderErrors: false })([
        ...args,
      ]).pipe(Effect.provide(BunServices.layer)),
    );
    return { exitCode: 0, text: written.map(({ text }) => text).join("") };
  } catch (error) {
    const failure = asCliFailure(error);
    return {
      exitCode: failure.exitCode,
      text: renderFailure(failure, format),
    };
  }
}

const profileNotFound = {
  code: "not_found",
  message: "Profile not found; run todo init --profile <name>",
  exit_code: 3,
  exit_meaning: "not found or auth missing",
};
const rendered = {
  json: profileNotFound,
  md: "# Error\n\nerror 3 - not found or auth missing\n\n- code: not_found\n- message: Profile not found; run todo init --profile <name>\n",
  table:
    "error 3 - not found or auth missing\nERROR\tnot_found\tProfile not found; run todo init --profile <name>\n",
} as const;
const text = (format: "json" | "md" | "table", output: string) =>
  format === "json"
    ? (() => {
        const { generated_at: _, ...rest } = JSON.parse(output) as Record<
          string,
          unknown
        >;
        return rest;
      })()
    : output;

// Every command, with its flags, and the one route its real operation reaches first.
const commands: readonly {
  readonly name: string;
  readonly argv: readonly string[] | ((root: string) => readonly string[]);
  readonly formats?: readonly (typeof formats)[number][];
  readonly route: string;
  /** A second request the command sends after its first is refused: only an edit's own PATCH. */
  readonly followedBy?: string;
}[] = [
  { name: "list", argv: ["list"], route: "patches.stream" },
  { name: "review daily", argv: ["review", "daily"], route: "patches.stream" },
  {
    name: "review weekly",
    argv: ["review", "weekly"],
    route: "patches.stream",
  },
  { name: "export", argv: ["export"], route: "patches.stream" },
  {
    name: "sync obsidian",
    argv: ["sync", "obsidian", "--vault", "./vault"],
    route: "patches.stream",
  },
  { name: "show", argv: ["show", "task-1"], route: "tasks.show" },
  {
    name: "attachment-image",
    argv: ["attachment-image", "task-1", "att-1"],
    route: "tasks.attachmentImage",
  },
  { name: "history", argv: ["history", "task-1"], route: "reads.history" },
  { name: "catalog", argv: ["catalog"], route: "reads.catalog" },
  { name: "add", argv: ["add", "Pay rent"], route: "tasks.create" },
  {
    name: "add --parse",
    argv: ["add", "--parse", "Pay rent p1"],
    route: "reads.quickAdd",
  },
  {
    name: "parse",
    argv: ["parse", "Pay rent p1"],
    route: "reads.quickAdd",
  },
  {
    // `edit` reads the Task first (it keeps the Project). That read is the CLI's own: its refusal does
    // not end the command, the edit is sent and the server's answer to it is printed.
    name: "edit",
    argv: ["edit", "task-1", "--title", "Renamed", "--expected-version", "1"],
    route: "tasks.show",
    followedBy: "tasks.edit",
  },
  {
    name: "edit --project",
    argv: ["edit", "task-1", "--project", "Home", "--expected-version", "1"],
    route: "tasks.edit",
  },
  {
    name: "edit without a Version",
    argv: ["edit", "task-1", "--title", "Renamed"],
    route: "tasks.show",
  },
  {
    name: "done",
    argv: ["done", "task-1", "--expected-version", "1"],
    route: "tasks.transition",
  },
  {
    name: "cancel",
    argv: ["cancel", "task-1", "--expected-version", "1"],
    route: "tasks.transition",
  },
  {
    name: "reopen",
    argv: ["reopen", "task-1", "--expected-version", "1"],
    route: "tasks.transition",
  },
  {
    name: "skip",
    argv: ["skip", "task-1", "--expected-version", "1"],
    route: "tasks.skipOccurrence",
  },
  {
    name: "rm",
    argv: ["rm", "task-1", "--expected-version", "1"],
    route: "tasks.delete",
  },
  {
    name: "rm --force",
    argv: ["rm", "task-1", "--force", "--expected-version", "1"],
    route: "tasks.purge",
  },
  {
    // The Task query is the first request on the Profile; the destination is looked at after it.
    name: "move",
    argv: ["move", "task-1", "--to", "other", "--expected-version", "1"],
    route: "patches.stream",
  },
  {
    name: "copy",
    argv: ["copy", "task-1", "--to", "other", "--expected-version", "1"],
    route: "patches.stream",
  },
  {
    // A Revert names an operation, not a Task: it reads the Profile's cut first.
    name: "revert",
    argv: ["revert", "5", "--expected-version", "1"],
    route: "patches.stream",
  },
  {
    name: "depend",
    argv: ["depend", "task-1", "--on", "task-2", "--expected-version", "1"],
    route: "tasks.depend",
  },
  {
    name: "undepend",
    argv: ["undepend", "task-1", "--from", "task-2", "--expected-version", "1"],
    route: "tasks.undepend",
  },
  {
    name: "graph",
    argv: ["graph", "task-1"],
    formats: ["json", "md"],
    route: "tasks.graph",
  },
  {
    name: "batch-depend",
    argv: (root) => ["batch-depend", "--file", `${root}/edges.json`],
    route: "tasks.batchDepend",
  },
  {
    // Without a Version a write first reads the Task, to name the Version it needs.
    name: "done without a Version",
    argv: ["done", "task-1"],
    route: "tasks.show",
  },
  {
    name: "skip without a Version",
    argv: ["skip", "task-1"],
    route: "tasks.show",
  },
  {
    name: "rm --force without a Version",
    argv: ["rm", "task-1", "--force"],
    route: "reads.history",
  },
];
const formats = ["json", "md", "table"] as const;

// A Token of another Profile: the credential lists only its own Profile, and the server refuses the route.
const foreignToken = () =>
  standIn({
    reachable: [{ id: "other", name: "other" }],
    refuse: profileScope,
  });

async function withCredential<A>(
  use: (database: string, root: string) => Promise<A>,
  secret = "tok_foreign",
): Promise<A> {
  return withScratch("p1-scope", async (root) => {
    const database = `${root}/todo.db`;
    sessionFile(database, { profile: "work", credentialProfile: "tok" }).save(
      secret,
    );
    writeFileSync(
      `${root}/edges.json`,
      JSON.stringify({
        items: [
          {
            action: "depend",
            dependent_id: "task-1",
            blocker_id: "task-2",
            from_version: 1,
          },
        ],
      }),
    );
    return use(database, root);
  });
}

for (const command of commands)
  for (const format of command.formats ?? formats)
    it(`${command.name} on a Profile the Token cannot reach: sends its real operation, then prints candidate 15's refusal (${format}), exit 3`, async () => {
      await withCredential(async (database, root) => {
        const world = foreignToken();
        const argv =
          typeof command.argv === "function"
            ? command.argv(root)
            : command.argv;
        const result = await run(
          [
            ...argv,
            "--profile",
            "work",
            "--credential-profile",
            "tok",
            "--format",
            format,
          ],
          world,
          database,
        );
        expect(result.exitCode).toBe(3);
        expect(text(format, result.text)).toEqual(rendered[format]);
        // The one discovery read, the Profile as named, and nothing after the first refusal.
        expect(world.calls).toEqual([
          { route: "reads.profiles", profile: null },
          { route: command.route, profile: "work" },
          ...(command.followedBy
            ? [{ route: command.followedBy, profile: "work" }]
            : []),
        ]);
      });
    });

for (const kind of ["move", "copy"] as const)
  for (const format of formats)
    it(`${kind} to a Profile the Token cannot reach, from a Profile it cannot reach: the named Profile's refusal comes first (${format})`, async () => {
      await withCredential(async (database) => {
        const world = foreignToken();
        const result = await run(
          [
            kind,
            "task-1",
            "--to",
            "nowhere",
            "--expected-version",
            "1",
            "--profile",
            "work",
            "--credential-profile",
            "tok",
            "--format",
            format,
          ],
          world,
          database,
        );
        expect(result.exitCode).toBe(3);
        expect(text(format, result.text)).toEqual(rendered[format]);
        expect(world.calls).toEqual([
          { route: "reads.profiles", profile: null },
          { route: "patches.stream", profile: "work" },
        ]);
      });
    });

// The destination of a Move or Copy. The source Profile is reachable and its Task query works; the
// destination is not in the credential's list. A Token sends the real operation and the server answers;
// a session's list is the whole answer.
const destinationText = {
  json: {
    code: "not_found",
    message: "target Profile not found; run todo init --profile <name>",
    exit_code: 3,
    exit_meaning: "not found or auth missing",
  },
  md: "# Error\n\nerror 3 - not found or auth missing\n\n- code: not_found\n- message: target Profile not found; run todo init --profile <name>\n",
  table:
    "error 3 - not found or auth missing\nERROR\tnot_found\ttarget Profile not found; run todo init --profile <name>\n",
} as const;
const transferArgv = (kind: string, format: string, ids = ["task-1"]) => [
  kind,
  ...ids,
  "--to",
  "elsewhere",
  "--expected-version",
  "1",
  "--profile",
  "work",
  "--credential-profile",
  "tok",
  "--format",
  format,
];
const invalidTask = () =>
  new HttpRefusal(422, {
    _tag: "InvalidTask",
    message: "validation",
    exit_code: 2,
    exit_meaning: "validation or usage",
  });
const sentCalls = (route: string) => [
  { route: "reads.profiles", profile: null },
  { route: "patches.stream", profile: "work" },
  { route: "reads.profiles", profile: null },
  { route, profile: "work" },
];

for (const kind of ["move", "copy"] as const)
  for (const format of formats)
    for (const [name, refuse] of [
      ["403 profile_scope", profileScope],
      ["403 write_scope, a read-only Token", () => forbidden("write_scope")],
      ["422 validation", invalidTask],
    ] as const)
      it(`${kind} to a Profile the Token does not list is sent, and the server's ${name} prints the destination text (${format})`, async () => {
        await withCredential(async (database) => {
          const world = standIn({
            reachable: [{ id: "work", name: "work" }],
            refuse,
            tasks: ["task-1"],
          });
          const result = await run(transferArgv(kind, format), world, database);
          expect(result.exitCode).toBe(3);
          expect(text(format, result.text)).toEqual(destinationText[format]);
          expect(world.calls).toEqual(sentCalls(`tasks.${kind}`));
        });
      });

it("answers a session from its list alone: an unlisted destination is not sent", async () => {
  await withCredential(async (database) => {
    const world = standIn({
      reachable: [{ id: "work", name: "work" }],
      refuse: profileScope,
      tasks: ["task-1"],
    });
    const result = await run(transferArgv("move", "json"), world, database);
    expect(result.exitCode).toBe(3);
    expect(text("json", result.text)).toEqual(destinationText.json);
    expect(world.calls).toEqual(sentCalls("tasks.move").slice(0, 3));
  }, "ses_owner");
});

it("sends nothing when no Task is there to send, and the list answers", async () => {
  await withCredential(async (database) => {
    const world = standIn({
      reachable: [{ id: "work", name: "work" }],
      refuse: profileScope,
      tasks: [],
    });
    const result = await run(transferArgv("copy", "json"), world, database);
    expect(result.exitCode).toBe(3);
    expect(text("json", result.text)).toEqual(destinationText.json);
    expect(world.calls).toEqual(sentCalls("tasks.copy").slice(0, 3));
  });
});

it("keeps a destination the Token lists as it was: found, sent to its id", async () => {
  await withCredential(async (database) => {
    const world = standIn({
      reachable: [
        { id: "work", name: "work" },
        { id: "p-9", name: "Elsewhere" },
      ],
      refuse: () => invalidTask(),
      tasks: ["task-1"],
    });
    const result = await run(
      [...transferArgv("move", "json")].map((word) =>
        word === "elsewhere" ? "Elsewhere" : word,
      ),
      world,
      database,
    );
    // A listed destination's 422 is the Task's own outcome, not the destination's.
    expect(result.text).not.toContain("target Profile not found");
    expect(world.calls.at(-1)).toEqual({
      route: "tasks.move",
      profile: "work",
    });
  });
});

it("sends the Profile as the user typed it when the credential cannot list it, and the id when it can", async () => {
  await withCredential(async (database) => {
    const unreachable = foreignToken();
    await run(
      ["show", "task-1", "--profile", "Work", "--credential-profile", "tok"],
      unreachable,
      database,
    );
    expect(unreachable.calls.at(-1)).toEqual({
      route: "tasks.show",
      profile: "Work",
    });
    const reachable = standIn({
      reachable: [{ id: "p-7", name: "Work" }],
      refuse: profileScope,
    });
    await run(
      ["show", "task-1", "--profile", "Work", "--credential-profile", "tok"],
      reachable,
      database,
    );
    expect(reachable.calls.at(-1)).toEqual({
      route: "tasks.show",
      profile: "p-7",
    });
  });
});

it("answers an absent Profile the same way, from the server's 404, in every format", async () => {
  for (const format of formats)
    await withCredential(async (database) => {
      const world = standIn({
        reachable: [],
        refuse: () =>
          new HttpRefusal(404, {
            _tag: "ProfileNotFound",
            ...profileNotFound,
            message: "Profile not found; choose a Profile from GET /profiles",
          }),
      });
      const result = await run(
        [
          "show",
          "task-1",
          "--profile",
          "nowhere",
          "--credential-profile",
          "tok",
          "--format",
          format,
        ],
        world,
        database,
      );
      expect(result.exitCode).toBe(3);
      expect(text(format, result.text)).toEqual(rendered[format]);
    });
});

// An Owner's credential reaches every Profile there is, so an absent Profile is answered by the server's
// 404 on the Task route, which carries no Profile detail: the answer is still candidate 15's Profile text.
const absent = () =>
  new HttpRefusal(
    404,
    new NotFound({ message: "Task not found", ...exitStatus(3) }),
  );
for (const command of commands.filter(({ route }) =>
  route.startsWith("tasks."),
))
  for (const format of command.formats ?? formats)
    it(`${command.name} on a Profile that is not there: the Profile text, not the Task's (${format})`, async () => {
      await withCredential(async (database, root) => {
        const world = standIn({ reachable: [], refuse: absent });
        const argv =
          typeof command.argv === "function"
            ? command.argv(root)
            : command.argv;
        const result = await run(
          [
            ...argv,
            "--profile",
            "nowhere",
            "--credential-profile",
            "tok",
            "--format",
            format,
          ],
          world,
          database,
        );
        expect(result.exitCode).toBe(3);
        expect(text(format, result.text)).toEqual(rendered[format]);
        // A missing Profile ends the command at the first request: no edit follows the read that found it out.
        expect(world.calls).toEqual([
          { route: "reads.profiles", profile: null },
          { route: command.route, profile: "nowhere" },
        ]);
      });
    });

it("keeps every other refusal as it was: a 403 that is not profile_scope, a 401 and a 404 on a Task", async () => {
  await withCredential(async (database) => {
    const answer = async (refuse: () => unknown) =>
      run(
        [
          "show",
          "task-1",
          "--profile",
          "work",
          "--credential-profile",
          "tok",
          "--format",
          "json",
        ],
        standIn({ reachable: [{ id: "work", name: "work" }], refuse }),
        database,
      );
    for (const refuse of [
      () => forbidden("write_scope"),
      () => forbidden("owner_required"),
      () => new HttpRefusal(401, { _tag: "Unauthorized" }),
      // The status decides, not the body alone: a 401 that carries the same body is not a Profile refusal.
      () => new HttpRefusal(401, forbidden("profile_scope").body),
    ]) {
      const result = await answer(refuse);
      expect(result.exitCode).toBe(3);
      expect(text("json", result.text)).toEqual({
        code: "auth_required",
        message:
          "invalid or expired session; run todo login --profile work --credential-profile tok",
        exit_code: 3,
        exit_meaning: "not found or auth missing",
      });
    }
  });
});
