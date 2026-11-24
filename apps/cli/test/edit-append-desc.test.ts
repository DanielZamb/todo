import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import {
  exitStatus,
  Forbidden,
  NotFound,
  Task,
  TaskConflict,
  TaskWrite,
  Unauthorized,
} from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { CliError, Command } from "effect/cli";
import { withScratch } from "../../../harness/src/scratch.ts";
import { full, now } from "../../../packages/client-core/test/sync-fixture.ts";
import { prepareArgv } from "../src/argv.ts";
import { type CommandHost, cliRoot } from "../src/command-context.ts";
import {
  appendDescription,
  resolveAppendedDescription,
  validateAppendDesc,
} from "../src/edit-description.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure, invalidArgs } from "../src/output.ts";
import { manualPage } from "../src/reference.ts";
import { sessionFile } from "../src/session-files.ts";
import { taskWrites } from "../src/task-writes.ts";
import { cliTrace } from "../src/trace.ts";
import {
  attachments,
  series,
  taskFields,
  write,
} from "./projection-fixtures.ts";

type RouteCall = {
  readonly route: string;
  readonly profile: string | null;
  readonly arg?: unknown;
};

const baseTask = Schema.decodeUnknownSync(TaskWrite)({
  ...taskFields,
  project_id: "proj-1",
  version: 2,
  description: "Existing line",
  attachments,
  operation_position: { generation: "g-1", seq: 7 },
});

const bootstrapFrame = full({
  profile: {
    id: write.profile_id,
    name: "work",
    created_at: now,
    updated_at: now,
  } as never,
  tasks: [
    Schema.decodeUnknownSync(Task)({
      ...taskFields,
      project_id: null,
      version: 2,
      description: "Existing line",
      tags: [],
      attachments,
    }),
  ],
  series: [series],
});

function makeServer(handlers: {
  readonly show?: (arg: unknown) => Promise<unknown>;
  readonly edit?: (arg: {
    readonly params: { readonly profile: string; readonly task: string };
    readonly payload: {
      readonly from_version: number;
      readonly changes: Record<string, unknown>;
    };
  }) => Promise<unknown>;
  readonly setRecurrence?: (arg: {
    readonly params: { readonly profile: string; readonly task: string };
    readonly payload: {
      readonly from_version: number;
      readonly changes: Record<string, unknown>;
      readonly recurrence: unknown;
    };
  }) => Promise<unknown>;
}) {
  const calls: RouteCall[] = [];
  let connectCount = 0;
  const api = {
    reads: {
      profiles: async (arg: unknown) => {
        calls.push({ route: "reads.profiles", profile: null, arg });
        return [{ id: write.profile_id, name: "work" }];
      },
    },
    tasks: {
      show: async (arg: { params: { profile: string } }) => {
        calls.push({ route: "tasks.show", profile: arg.params.profile, arg });
        if (handlers.show) return handlers.show(arg);
        return baseTask;
      },
      edit: async (arg: {
        params: { profile: string; task: string };
        payload: {
          from_version: number;
          changes: Record<string, unknown>;
        };
      }) => {
        calls.push({ route: "tasks.edit", profile: arg.params.profile, arg });
        if (handlers.edit) return handlers.edit(arg);
        return {
          ...baseTask,
          version: arg.payload.from_version + 1,
          ...arg.payload.changes,
        };
      },
      setRecurrence: async (arg: {
        params: { profile: string; task: string };
        payload: {
          from_version: number;
          changes: Record<string, unknown>;
          recurrence: unknown;
        };
      }) => {
        calls.push({
          route: "tasks.setRecurrence",
          profile: arg.params.profile,
          arg,
        });
        if (handlers.setRecurrence) return handlers.setRecurrence(arg);
        return {
          ...baseTask,
          version: arg.payload.from_version + 1,
          ...arg.payload.changes,
        };
      },
    },
  };
  const client = {
    setScope: ({ profile }: { profile: string | null }) => ({
      profile,
      request: async (
        fn: (api: unknown, profile: string | null) => Promise<unknown>,
      ) => fn(api, profile),
      patches: () => {
        calls.push({ route: "patches.stream", profile });
        return {
          next: async () => ({ done: false, value: bootstrapFrame }),
          return: async () => ({ done: true, value: undefined }),
        };
      },
    }),
    signOut: () => {},
  };
  return {
    calls,
    get connectCount() {
      return connectCount;
    },
    connect: async () => {
      connectCount += 1;
      return { client };
    },
  };
}

async function runWriteCli(
  argv: readonly string[],
  server: ReturnType<typeof makeServer>,
) {
  return withScratch("cli-append-desc", async (root) => {
    const database = `${root}/todo.db`;
    sessionFile(database, { profile: "work" }).save("tok_test");
    const chunks: string[] = [];
    const prepared = prepareArgv([
      "--db",
      database,
      "--profile",
      "work",
      ...argv,
    ]);
    const host: CommandHost = {
      local: () =>
        ({
          database,
          mode: "server",
          connect: server.connect,
        }) as unknown as ReturnType<CommandHost["local"]>,
      write: (text) =>
        Effect.sync(() => {
          chunks.push(text);
        }),
      trace: cliTrace(prepared.command, "dev"),
      graphMermaid: false,
    };
    const program = cliRoot.pipe(
      Command.withSubcommands(taskWrites(host) as never),
    );
    try {
      prepared.validate();
      await Effect.runPromise(
        Command.runWith(program as never, {
          version: "test",
          renderErrors: false,
        })(prepared.args).pipe(Effect.provide(BunServices.layer)) as never,
      );
      return { exitCode: 0, text: chunks.join("") };
    } catch (error) {
      const cliError = CliError.isCliError(error)
        ? invalidArgs(String(error))
        : asCliFailure(error);
      return {
        exitCode: cliError.exitCode,
        text: renderFailure(cliError, prepared.format),
      };
    }
  });
}

it("validates --append-desc inputs, separator semantics, and 100k cap rules", () => {
  expect(validateAppendDesc(Option.none(), Option.none())).toBeUndefined();
  expect(
    validateAppendDesc(Option.none(), Option.some("  - indented\nline 2")),
  ).toBe("  - indented\nline 2");
  expect(() =>
    validateAppendDesc(Option.some("old"), Option.some("new")),
  ).toThrow("--append-desc cannot be combined with --desc");
  expect(() => validateAppendDesc(Option.some(""), Option.some("new"))).toThrow(
    "--append-desc cannot be combined with --desc",
  );
  expect(() => validateAppendDesc(Option.none(), Option.some(""))).toThrow(
    "--append-desc must not be empty",
  );
  expect(() =>
    validateAppendDesc(Option.none(), Option.some("   \n\t  ")),
  ).toThrow("--append-desc must not be empty");

  expect(appendDescription(null, "First line")).toBe("First line");
  expect(appendDescription("", "First line")).toBe("First line");
  expect(appendDescription("Line 1", "Line 2")).toBe("Line 1\nLine 2");
  expect(appendDescription("Line 1\n", "Line 2")).toBe("Line 1\nLine 2");
  expect(appendDescription("Line 1", "\nLine 2")).toBe("Line 1\nLine 2");

  const maxExisting = "a".repeat(99_995);
  expect(resolveAppendedDescription(maxExisting, "1234", true)).toBe(
    `${maxExisting}\n1234`,
  );
  expect(() => resolveAppendedDescription(maxExisting, "12345", true)).toThrow(
    "Description exceeds maximum length of 100000 characters.",
  );
  expect(resolveAppendedDescription(maxExisting, "12345", false)).toBe(
    `${maxExisting}\n12345`,
  );
});

it("handles --append-desc in prepareArgv for split single-dash, command words, and missing value errors", () => {
  const bullet = prepareArgv([
    "edit",
    taskFields.id,
    "--expected-version",
    "2",
    "--append-desc",
    "- bullet item",
    "--format",
    "json",
  ]);
  bullet.validate();
  expect(bullet.args).toContain("--append-desc=- bullet item");

  const keyword = prepareArgv([
    "--append-desc",
    "list",
    "edit",
    taskFields.id,
    "--expected-version",
    "2",
  ]);
  keyword.validate();
  expect(keyword.command).toBe("edit");

  const ambiguous = prepareArgv([
    "edit",
    taskFields.id,
    "--expected-version",
    "2",
    "--append-desc",
    "--title",
    "Next",
  ]);
  expect(() => ambiguous.validate()).toThrow(
    "--append-desc requires a value; use --append-desc=<value> for a value starting with --",
  );
});

it("supports standalone --append-desc across null, empty, newline, and split-dash descriptions", async () => {
  for (const [existing, addition, expected] of [
    [null, "First note", "First note"],
    ["", "First note", "First note"],
    ["Line 1", "- split bullet", "Line 1\n- split bullet"],
    ["Line 1\n", "Line 2", "Line 1\nLine 2"],
    ["Line 1", "\nLine 2", "Line 1\nLine 2"],
  ] as const) {
    const server = makeServer({
      show: async () => ({ ...baseTask, version: 2, description: existing }),
    });
    const res = await runWriteCli(
      [
        "edit",
        taskFields.id,
        "--expected-version",
        "2",
        "--append-desc",
        addition,
        "--format",
        "json",
      ],
      server,
    );
    expect(res.exitCode).toBe(0);
    const parsed = JSON.parse(res.text) as { task: { description: string } };
    expect(parsed.task.description).toBe(expected);
    const editCall = server.calls.find(({ route }) => route === "tasks.edit");
    expect(editCall?.arg).toMatchObject({
      payload: {
        from_version: 2,
        changes: {
          project_id: "proj-1",
          description: expected,
        },
      },
    });
  }
});

it("composes --append-desc with --project, --title, --tag, and --recurrence without dropping the append", async () => {
  const projServer = makeServer({});
  const projRes = await runWriteCli(
    [
      "edit",
      taskFields.id,
      "--expected-version",
      "2",
      "--project",
      "NewProj",
      "--title",
      "Renamed",
      "--tag",
      "ops",
      "--append-desc",
      "Follow-up",
      "--format",
      "json",
    ],
    projServer,
  );
  expect(projRes.exitCode).toBe(0);
  const editCall = projServer.calls.find(({ route }) => route === "tasks.edit");
  expect(
    projServer.calls.filter(({ route }) => route === "tasks.show"),
  ).toHaveLength(1);
  expect(editCall?.arg).toMatchObject({
    payload: {
      from_version: 2,
      changes: {
        title: "Renamed",
        project_name: "NewProj",
        tag_names: ["ops"],
        description: "Existing line\nFollow-up",
      },
    },
  });
  expect(
    (
      editCall?.arg as
        | { payload?: { changes?: Record<string, unknown> } }
        | undefined
    )?.payload?.changes,
  ).not.toHaveProperty("project_id");

  const recServer = makeServer({});
  const recRes = await runWriteCli(
    [
      "edit",
      taskFields.id,
      "--expected-version",
      "2",
      "--append-desc",
      "Recurring detail",
      "--recurrence",
      JSON.stringify(series.recurrence),
      "--format",
      "json",
    ],
    recServer,
  );
  expect(recRes.exitCode).toBe(0);
  const recCall = recServer.calls.find(
    ({ route }) => route === "tasks.setRecurrence",
  );
  expect(recCall?.arg).toMatchObject({
    payload: {
      from_version: 2,
      changes: {
        project_id: "proj-1",
        description: "Existing line\nRecurring detail",
      },
      recurrence: series.recurrence,
    },
  });
});

it("enforces OCC without silent version rebasing and handles missing/stale/refused edge cases", async () => {
  // Missing --expected-version refuses with current Version before tasks.edit.
  const noVerServer = makeServer({});
  const noVer = await runWriteCli(
    ["edit", taskFields.id, "--append-desc", "Follow-up", "--format", "json"],
    noVerServer,
  );
  expect(noVer.exitCode).toBe(2);
  expect(JSON.parse(noVer.text)).toMatchObject({
    code: "invalid_args",
    message: "--expected-version is required; pass --expected-version 2",
  });
  expect(noVerServer.calls.some(({ route }) => route === "tasks.edit")).toBe(
    false,
  );

  // Stale --expected-version 1 on Version 2 Task (even >100k merged): sends from_version 1 and surfaces 409 OCC.
  const latestV2 = Schema.decodeUnknownSync(Task)({
    ...taskFields,
    project_id: "proj-1",
    version: 2,
    description: "x".repeat(99_995),
    attachments,
  });
  const staleServer = makeServer({
    show: async () => ({
      ...baseTask,
      version: 2,
      description: "x".repeat(99_995),
    }),
    edit: async ({ payload }) => {
      expect(payload.from_version).toBe(1);
      throw new HttpRefusal(
        409,
        Schema.decodeUnknownSync(TaskConflict)({
          _tag: "Conflict",
          ...exitStatus(4),
          latest: latestV2,
        }),
      );
    },
  });
  const stale = await runWriteCli(
    [
      "edit",
      taskFields.id,
      "--expected-version",
      "1",
      "--append-desc",
      "123456",
      "--format",
      "json",
    ],
    staleServer,
  );
  expect(stale.exitCode).toBe(4);
  expect(JSON.parse(stale.text)).toMatchObject({
    code: "occ_conflict",
    details: { current_version: 2 },
  });

  // Missing / deleted Task on preparatory tasks.show still sends tasks.edit with addition and from_version.
  const missingTaskServer = makeServer({
    show: async () => {
      throw new HttpRefusal(
        404,
        new NotFound({
          ...exitStatus(3),
          message: "Task not found",
          details: {
            profile: { id: write.profile_id, name: "work" },
            task_id: taskFields.id,
            recovery: "todo list",
          },
        }),
      );
    },
    edit: async () => {
      throw new HttpRefusal(
        404,
        new NotFound({
          ...exitStatus(3),
          message: "Task not found in Profile work (work)",
          details: {
            profile: { id: write.profile_id, name: "work" },
            task_id: taskFields.id,
            recovery: "todo list",
          },
        }),
      );
    },
  });
  const missingTask = await runWriteCli(
    [
      "edit",
      taskFields.id,
      "--expected-version",
      "2",
      "--append-desc",
      "Still sent",
      "--format",
      "json",
    ],
    missingTaskServer,
  );
  expect(missingTask.exitCode).toBe(3);
  const missingEditCall = missingTaskServer.calls.find(
    ({ route }) => route === "tasks.edit",
  );
  expect(missingEditCall?.arg).toMatchObject({
    payload: { from_version: 2, changes: { description: "Still sent" } },
  });

  // Preparatory 401/403 is ignored so authoritative refusal comes from tasks.edit.
  const authServer = makeServer({
    show: async () => {
      throw new HttpRefusal(
        403,
        new Forbidden({
          ...exitStatus(3),
          message: "profile_scope",
        }),
      );
    },
    edit: async () => {
      throw new HttpRefusal(
        401,
        new Unauthorized({
          ...exitStatus(3),
          message: "expired",
        }),
      );
    },
  });
  const authRes = await runWriteCli(
    [
      "edit",
      taskFields.id,
      "--expected-version",
      "2",
      "--append-desc",
      "Forward 401",
      "--format",
      "json",
    ],
    authServer,
  );
  expect(authRes.exitCode).toBe(3);
  expect(
    authServer.calls.find(({ route }) => route === "tasks.edit")?.arg,
  ).toMatchObject({
    payload: { from_version: 2, changes: { description: "Forward 401" } },
  });

  // Absent Profile 404 (no details) stops on currentTask and maps to profile not found without tasks.edit.
  const absentProfileServer = makeServer({
    show: async () => {
      throw new HttpRefusal(
        404,
        new NotFound({
          ...exitStatus(3),
          message: "Profile not found",
        }),
      );
    },
  });
  const absentProf = await runWriteCli(
    [
      "edit",
      taskFields.id,
      "--expected-version",
      "2",
      "--append-desc",
      "No profile",
      "--format",
      "json",
    ],
    absentProfileServer,
  );
  expect(absentProf.exitCode).toBe(3);
  expect(JSON.parse(absentProf.text)).toMatchObject({
    code: "not_found",
    message: "Profile not found; run todo init --profile <name>",
  });
  expect(
    absentProfileServer.calls.some(({ route }) => route === "tasks.edit"),
  ).toBe(false);
});

it("refuses conflicting/empty inputs with zero connects, excludes --append-desc from add, and documents edit guide", async () => {
  const zeroServer = makeServer({});
  for (const argv of [
    [
      "edit",
      taskFields.id,
      "--expected-version",
      "2",
      "--desc",
      "x",
      "--append-desc",
      "y",
      "--format",
      "json",
    ],
    [
      "edit",
      taskFields.id,
      "--expected-version",
      "2",
      "--desc",
      "",
      "--append-desc",
      "y",
      "--format",
      "json",
    ],
    [
      "edit",
      taskFields.id,
      "--expected-version",
      "2",
      "--append-desc",
      "",
      "--format",
      "json",
    ],
    [
      "edit",
      taskFields.id,
      "--expected-version",
      "2",
      "--append-desc",
      "   ",
      "--format",
      "json",
    ],
    ["add", "New task", "--append-desc", "not allowed", "--format", "json"],
  ]) {
    const res = await runWriteCli(argv, zeroServer);
    expect(res.exitCode).toBe(2);
    expect(JSON.parse(res.text).code).toBe("invalid_args");
  }
  expect(zeroServer.connectCount).toBe(0);

  const editGuide = manualPage("edit");
  expect(editGuide).toContain("--append-desc");
  expect(manualPage("show")).not.toContain("--append-desc");
});
