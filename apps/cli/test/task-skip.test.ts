import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import {
  exitStatus,
  InvalidTask,
  NotFound,
  Task,
  TaskWrite,
} from "@todo/contract";
import { Effect, Schema } from "effect";
import { Command } from "effect/cli";
import { withScratch } from "../../../harness/src/scratch.ts";
import { full, now } from "../../../packages/client-core/test/sync-fixture.ts";
import { type CommandHost, cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure } from "../src/output.ts";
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

const skippedWrite = Schema.decodeUnknownSync(TaskWrite)({
  ...taskFields,
  version: 4,
  status: "cancelled",
  attachments,
  operation_position: { generation: "g-1", seq: 42 },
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
      tags: [],
      attachments,
    }),
  ],
  series: [series],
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
  readonly show?: (arg: unknown) => Promise<unknown>;
  readonly skipOccurrence?: (arg: unknown) => Promise<unknown>;
}) {
  const calls: RouteCall[] = [];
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
        return write;
      },
      skipOccurrence: async (arg: { params: { profile: string } }) => {
        calls.push({
          route: "tasks.skipOccurrence",
          profile: arg.params.profile,
          arg,
        });
        if (handlers.skipOccurrence) return handlers.skipOccurrence(arg);
        return skippedWrite;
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
  return { calls, client };
}

async function runSkip(
  argv: readonly string[],
  server: ReturnType<typeof makeServer>,
) {
  return withScratch("cli-skip", async (root) => {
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
      Command.withSubcommands(taskWrites(host) as never),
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

it("skips a recurring Occurrence across json, md, and table with explicit --expected-version", async () => {
  const jsonServer = makeServer({});
  const jsonRes = await runSkip(
    ["skip", taskFields.id, "--expected-version", "3", "--format", "json"],
    jsonServer,
  );
  expect(jsonRes.exitCode).toBe(0);
  const parsed = JSON.parse(jsonRes.text) as Record<string, unknown>;
  expect(Object.keys(parsed)).toEqual([
    "generated_at",
    "task",
    "operation_position",
  ]);
  const taskObj = parsed.task as Record<string, unknown>;
  expect(taskObj.version).toBe(4);
  expect(taskObj.status).toBe("cancelled");
  expect(taskObj).toHaveProperty("series_id", "series-1");
  expect(taskObj).toHaveProperty("recurrence");
  expect(taskObj).toHaveProperty("occurrence");
  expect(taskObj).not.toHaveProperty("row_version");
  expect(taskObj).not.toHaveProperty("entity_version");
  expect(jsonServer.calls.map((c) => c.route)).toEqual([
    "reads.profiles",
    "tasks.skipOccurrence",
    "patches.stream",
  ]);
  expect(jsonServer.calls[1]?.arg).toEqual({
    params: { profile: write.profile_id, task: taskFields.id },
    payload: { from_version: 3 },
  });

  const mdRes = await runSkip(
    ["skip", taskFields.id, "--expected-version", "3", "--format", "md"],
    makeServer({}),
  );
  expect(mdRes.exitCode).toBe(0);
  expect(mdRes.text).toContain("# Task");
  expect(mdRes.text).toContain("cancelled");

  const tableRes = await runSkip(
    ["skip", taskFields.id, "--expected-version", "3", "--format", "table"],
    makeServer({}),
  );
  expect(tableRes.exitCode).toBe(0);
  expect(tableRes.text).toContain("Prepare launch notes");
  expect(tableRes.text).toContain("cancelled");
});

it("refuses empty task-id before touching the server and enforces Version-seen when --expected-version is omitted or non-positive", async () => {
  const emptyServer = makeServer({});
  const emptyId = await runSkip(
    ["skip", "", "--expected-version", "3", "--format", "json"],
    emptyServer,
  );
  expect(emptyId.exitCode).toBe(2);
  expect(JSON.parse(emptyId.text)).toMatchObject({
    code: "invalid_args",
    message: "Task id must not be empty.",
  });
  expect(emptyServer.calls).toEqual([]);

  for (const args of [
    ["skip", taskFields.id, "--format", "json"],
    ["skip", taskFields.id, "--expected-version", "0", "--format", "json"],
    ["skip", taskFields.id, "--expected-version", "-1", "--format", "json"],
  ]) {
    const server = makeServer({});
    const res = await runSkip(args, server);
    expect(res.exitCode, args.join(" ")).toBe(2);
    expect(JSON.parse(res.text)).toMatchObject({
      code: "invalid_args",
      message: "--expected-version is required; pass --expected-version 3",
      details: {
        current_version: 3,
        latest: { id: taskFields.id, version: 3 },
      },
    });
    expect(server.calls.map((c) => c.route)).toEqual([
      "reads.profiles",
      "tasks.show",
      "patches.stream",
    ]);
    expect(server.calls.some((c) => c.route === "tasks.skipOccurrence")).toBe(
      false,
    );
  }

  const missingOnVersionCheck = makeServer({
    show: async () => {
      throw new HttpRefusal(
        404,
        new NotFound({
          message: "Task not found",
          ...exitStatus(3),
          details: {
            profile: { id: write.profile_id, name: "work" },
            task_id: taskFields.id,
            recovery: "Run todo list",
          },
        }),
      );
    },
  });
  const missingVersionRes = await runSkip(
    ["skip", taskFields.id, "--format", "json"],
    missingOnVersionCheck,
  );
  expect(missingVersionRes.exitCode).toBe(2);
  expect(JSON.parse(missingVersionRes.text)).toMatchObject({
    code: "invalid_args",
    message:
      "--expected-version is required and must be > 0; read the Task's current Version",
  });
  expect(
    missingOnVersionCheck.calls.some((c) => c.route === "tasks.skipOccurrence"),
  ).toBe(false);
});

it("maps skip server refusals (409 conflict, 422 validation/input, 404 task vs profile, 403 scope)", async () => {
  const conflictServer = makeServer({
    skipOccurrence: async () => {
      throw new HttpRefusal(409, {
        _tag: "Conflict",
        ...exitStatus(4),
        latest: write,
      });
    },
  });
  const conflict = await runSkip(
    ["skip", taskFields.id, "--expected-version", "1", "--format", "json"],
    conflictServer,
  );
  expect(conflict.exitCode).toBe(4);
  expect(JSON.parse(conflict.text)).toMatchObject({
    code: "occ_conflict",
    details: { current_version: 3 },
  });

  const genericValidationServer = makeServer({
    skipOccurrence: async () => {
      throw new HttpRefusal(422, new InvalidTask({ message: "validation" }));
    },
  });
  const genericValidation = await runSkip(
    ["skip", taskFields.id, "--expected-version", "3", "--format", "json"],
    genericValidationServer,
  );
  expect(genericValidation.exitCode).toBe(2);
  expect(JSON.parse(genericValidation.text)).toMatchObject({
    code: "invalid_args",
    message:
      "Task cannot be skipped; skip requires an open or snoozed Occurrence of an active recurring Series.",
  });

  const specificValidationServer = makeServer({
    skipOccurrence: async () => {
      throw new HttpRefusal(422, {
        _tag: "InvalidTask",
        message: "occurrence already cancelled",
        ...exitStatus(2),
      });
    },
  });
  const specificValidation = await runSkip(
    ["skip", taskFields.id, "--expected-version", "3", "--format", "json"],
    specificValidationServer,
  );
  expect(specificValidation.exitCode).toBe(2);
  expect(JSON.parse(specificValidation.text)).toMatchObject({
    code: "invalid_args",
    message: "occurrence already cancelled",
  });

  const missingTaskServer = makeServer({
    skipOccurrence: async () => {
      throw new HttpRefusal(
        404,
        new NotFound({
          message: "Task not found",
          ...exitStatus(3),
          details: {
            profile: { id: write.profile_id, name: "work" },
            task_id: taskFields.id,
            recovery: "Run todo list",
          },
        }),
      );
    },
  });
  const missingTask = await runSkip(
    ["skip", taskFields.id, "--expected-version", "3", "--format", "json"],
    missingTaskServer,
  );
  expect(missingTask.exitCode).toBe(3);
  expect(missingTask.text).toContain("Task not found in Profile work");

  const absentProfileServer = makeServer({
    skipOccurrence: async () => {
      throw new HttpRefusal(
        404,
        new NotFound({ message: "Task not found", ...exitStatus(3) }),
      );
    },
  });
  const absentProfile = await runSkip(
    ["skip", taskFields.id, "--expected-version", "3", "--format", "json"],
    absentProfileServer,
  );
  expect(absentProfile.exitCode).toBe(3);
  expect(absentProfile.text).toContain("Profile not found");

  const scopeServer = makeServer({
    skipOccurrence: async () => {
      throw profileScopeForbidden();
    },
  });
  const scoped = await runSkip(
    ["skip", taskFields.id, "--expected-version", "3", "--format", "json"],
    scopeServer,
  );
  expect(scoped.exitCode).toBe(3);
  expect(scoped.text).toContain("Profile not found");
});
