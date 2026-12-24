import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { HttpRefusal } from "@todo/client-core";
import { exitStatus } from "@todo/contract";
import { Effect } from "effect";
import { CliError, Command } from "effect/cli";
import { afterAll, expect, it, vi } from "vitest";
import { withScratch } from "../../../harness/src/scratch.ts";
import { prepareArgv } from "../src/argv.ts";
import { bulkCommands } from "../src/bulk-commands.ts";
import { cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure, invalidArgs, PrintedFailure } from "../src/output.ts";
import { sessionFile } from "../src/session-files.ts";
import { cliTrace } from "../src/trace.ts";
import { ids } from "./projection-fixtures.ts";

// P2 6f5e8cc3: exercises `todo batch-edit` and `todo import` through Effect's CLI parser and `bulkCommands(host)`
// against an in-memory client (zero ports, zero binaries).

vi.useFakeTimers();
vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
afterAll(() => vi.useRealTimers());

function makeMock(handlers: {
  readonly batchEdit?: (input: unknown) => Promise<unknown>;
  readonly importTasks?: (input: unknown) => Promise<unknown>;
  readonly refuse?: () => unknown;
  readonly projects?: readonly { readonly id: string; readonly name: string }[];
}) {
  const calls: { route: string; input: unknown }[] = [];
  let signOuts = 0;
  const api = {
    reads: {
      profiles: async () => [
        { id: "prof-work", name: "Work", projects: handlers.projects ?? [] },
      ],
    },
    tasks: {
      batchEdit: (input: unknown) => {
        calls.push({ route: "tasks.batchEdit", input });
        if (handlers.refuse) return Promise.reject(handlers.refuse());
        return handlers.batchEdit
          ? handlers.batchEdit(input)
          : Promise.reject(new Error("unexpected batchEdit"));
      },
      importTasks: (input: unknown) => {
        calls.push({ route: "tasks.importTasks", input });
        if (handlers.refuse) return Promise.reject(handlers.refuse());
        return handlers.importTasks
          ? handlers.importTasks(input)
          : Promise.reject(new Error("unexpected importTasks"));
      },
    },
  };
  const client = {
    setScope: ({ profile }: { readonly profile: string | null }) => ({
      profile,
      request: async (fn: (a: typeof api) => Promise<unknown>) => fn(api),
    }),
    signOut: () => {
      signOuts++;
    },
  };
  return {
    calls,
    get signOuts() {
      return signOuts;
    },
    connect: async () => ({ client }),
  };
}

async function runBulkCli(
  argv: readonly string[],
  mock: ReturnType<typeof makeMock>,
  database: string,
  readText?: (file: string) => string,
) {
  const { args, format, validate } = prepareArgv(argv);
  const written: { text: string; final: boolean }[] = [];
  const host = {
    trace: cliTrace(undefined, "test"),
    write: (text: string, _stream?: unknown, final = true) =>
      Effect.sync(() => {
        written.push({ text, final });
      }),
    local: () => ({
      database,
      connect: mock.connect,
    }),
  } as never;
  const app = cliRoot.pipe(
    Command.withSubcommands(bulkCommands(host, readText)),
  );
  try {
    validate();
    await Effect.runPromise(
      Command.runWith(app, { version: "test", renderErrors: false })([
        ...args,
      ]).pipe(Effect.provide(BunServices.layer)),
    );
    return {
      exitCode: 0,
      text: written.map(({ text }) => text).join(""),
      finals: written.map(({ final }) => final),
    };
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
      text:
        failure instanceof PrintedFailure
          ? written.map(({ text }) => text).join("")
          : renderFailure(failure, format),
      finals: written.map(({ final }) => final),
    };
  }
}

async function withSession(
  fn: (root: string, database: string) => Promise<void>,
) {
  return withScratch("p2-bulk", async (root) => {
    const database = `${root}/todo.db`;
    sessionFile(database, {
      profile: "Work",
      credentialProfile: "ops key",
    }).save("sess_token");
    await fn(root, database);
  });
}

it("runs `batch-edit` from file or stdin, lifts operation_position on live apply, omits on dry-run, and signs out", async () => {
  await withSession(async (root, database) => {
    const file = join(root, "changes.json");
    writeFileSync(
      file,
      JSON.stringify({
        items: [{ task_id: ids.taskId, from_version: 1 }],
        changes: { priority: "P1" },
      }),
    );

    const mock = makeMock({
      batchEdit: async (input) => {
        const payload = (input as { payload: { dry_run: boolean } }).payload;
        return {
          operation_position: { generation: "gen-1", seq: 42 },
          generated_at: "2030-01-01T00:00:00.000Z",
          dry_run: payload.dry_run,
          items: [
            {
              task_id: ids.taskId,
              from_version: 1,
              current_version: payload.dry_run ? 1 : 2,
              outcome: "updated",
            },
          ],
          totals: { updated: 1, rejected: 0 },
          extra_server_field: "drop",
        };
      },
    });

    const liveJson = await runBulkCli(
      [
        "batch-edit",
        file,
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      mock,
      database,
    );
    expect(liveJson.exitCode).toBe(0);
    expect(liveJson.finals).toEqual([true]);
    expect(JSON.parse(liveJson.text)).toMatchObject({
      operation_position: { generation: "gen-1", seq: 42 },
      dry_run: false,
      totals: { updated: 1, rejected: 0 },
    });
    expect(JSON.parse(liveJson.text).extra_server_field).toBeUndefined();

    const flagDry = await runBulkCli(
      [
        "batch-edit",
        file,
        "--dry-run",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      mock,
      database,
    );
    expect(flagDry.exitCode).toBe(0);
    expect(JSON.parse(flagDry.text).operation_position).toBeUndefined();
    expect(JSON.parse(flagDry.text).dry_run).toBe(true);

    const payloadDry = await runBulkCli(
      [
        "batch-edit",
        "-",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      mock,
      database,
      () =>
        JSON.stringify({
          items: [{ task_id: ids.taskId, from_version: 1 }],
          changes: { priority: "P2" },
          dry_run: true,
        }),
    );
    expect(payloadDry.exitCode).toBe(0);
    expect(JSON.parse(payloadDry.text).dry_run).toBe(true);
    expect(JSON.parse(payloadDry.text).operation_position).toBeUndefined();
    expect(mock.signOuts).toBe(3);
  });
});

it("enforces batch-edit exit code precedence (4 > 3 > 2), rewrites not_found recovery, and rejects invalid inputs", async () => {
  await withSession(async (_root, database) => {
    const conflictMock = makeMock({
      batchEdit: async () => ({
        generated_at: "2030-01-01T00:00:00.000Z",
        dry_run: false,
        items: [
          {
            task_id: ids.blockerId,
            from_version: 1,
            current_version: null,
            outcome: "rejected",
            error: {
              ...exitStatus(3),
              generated_at: "2030-01-01T00:00:00.000Z",
              code: "not_found",
              message: "server message",
              details: {
                current_version: null,
                profile: { id: "prof-work", name: "Work" },
                task_id: ids.blockerId,
                recovery: "HTTP: GET /tasks/lookup",
              },
            },
          },
          {
            task_id: ids.taskId,
            from_version: 1,
            current_version: 2,
            outcome: "rejected",
            error: {
              ...exitStatus(4),
              generated_at: "2030-01-01T00:00:00.000Z",
              code: "occ_conflict",
              message: "Conflict.",
              details: { current_version: 2 },
            },
          },
        ],
        totals: { updated: 0, rejected: 2 },
      }),
    });

    const res4 = await runBulkCli(
      [
        "batch-edit",
        "-",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      conflictMock,
      database,
      () =>
        JSON.stringify({
          items: [{ task_id: ids.taskId, from_version: 1 }],
          changes: { priority: "P1" },
        }),
    );
    expect(res4.exitCode).toBe(4);
    expect(res4.finals).toEqual([false]);
    const parsed = JSON.parse(res4.text);
    expect(parsed.items[0].error.message).toContain(
      "--credential-profile 'ops key'",
    );
    expect(parsed.items[0].error.message).not.toContain("HTTP:");
    expect(parsed.items[0].error.details.current_version).toBeNull();

    const notFoundMock = makeMock({
      batchEdit: async () => ({
        generated_at: "2030-01-01T00:00:00.000Z",
        dry_run: false,
        items: [
          {
            task_id: ids.blockerId,
            from_version: 1,
            current_version: null,
            outcome: "rejected",
            error: {
              ...exitStatus(3),
              generated_at: "2030-01-01T00:00:00.000Z",
              code: "not_found",
              message: "server message",
              details: { current_version: null },
            },
          },
          {
            task_id: ids.taskId,
            from_version: 1,
            current_version: 1,
            outcome: "rejected",
            error: {
              ...exitStatus(2),
              generated_at: "2030-01-01T00:00:00.000Z",
              code: "invalid_field",
              message: "Change rejected.",
              details: { current_version: 1 },
            },
          },
        ],
        totals: { updated: 0, rejected: 2 },
      }),
    });
    const res3 = await runBulkCli(
      [
        "batch-edit",
        "-",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      notFoundMock,
      database,
      () =>
        JSON.stringify({
          items: [{ task_id: ids.taskId, from_version: 1 }],
          changes: { priority: "P1" },
        }),
    );
    expect(res3.exitCode).toBe(3);

    const valMock = makeMock({
      batchEdit: async () => ({
        generated_at: "2030-01-01T00:00:00.000Z",
        dry_run: false,
        items: [
          {
            task_id: ids.taskId,
            from_version: 1,
            current_version: 1,
            outcome: "rejected",
            error: {
              ...exitStatus(2),
              generated_at: "2030-01-01T00:00:00.000Z",
              code: "invalid_field",
              message: "Change rejected.",
              details: { current_version: 1 },
            },
          },
        ],
        totals: { updated: 0, rejected: 1 },
      }),
    });
    const res2 = await runBulkCli(
      [
        "batch-edit",
        "-",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      valMock,
      database,
      () =>
        JSON.stringify({
          items: [{ task_id: ids.taskId, from_version: 1 }],
          changes: { priority: "P1" },
        }),
    );
    expect(res2.exitCode).toBe(2);

    const invalidMock = makeMock({});
    const bad = await runBulkCli(
      [
        "batch-edit",
        "-",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      invalidMock,
      database,
      () =>
        JSON.stringify({
          items: [{ task_id: ids.taskId, from_version: 1 }],
          changes: { priority: "P1" },
          excess: true,
        }),
    );
    expect(bad.exitCode).toBe(2);
    expect(JSON.parse(bad.text)).toMatchObject({ code: "invalid_args" });
    expect(JSON.parse(bad.text).message).toContain(
      "Check todo schema batch-edit-input.",
    );
    expect(invalidMock.calls).toEqual([]);
    expect(invalidMock.signOuts).toBe(1);
  });
});

it("runs `import` with basename/stdin file_name, close_missing, operation_position rules, partial failures, and refusals", async () => {
  await withSession(async (root, database) => {
    const importFile = join(root, "subdir", "tasks.ndjson");
    const mock = makeMock({
      importTasks: async (input) => {
        const payload = (
          input as { payload: { dry_run?: boolean; items: unknown[] } }
        ).payload;
        return {
          operation_position: { generation: "gen-1", seq: 77 },
          generated_at: "2030-01-01T00:00:00.000Z",
          dry_run: payload.dry_run === true,
          items: [
            {
              external_id: "ext-1",
              outcome: "created",
              task_id: ids.taskId,
              from_version: 1,
              changed_fields: ["title"],
            },
          ],
          totals: { created: 1, updated: 0, unchanged: 0, rejected: 0 },
        };
      },
    });

    const jsonRes = await runBulkCli(
      [
        "import",
        importFile,
        "--close-missing",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      mock,
      database,
      () => '{"external_id":"ext-1","title":"One"}\n',
    );
    expect(jsonRes.exitCode).toBe(0);
    expect(jsonRes.finals).toEqual([true]);
    expect(mock.calls[0]).toEqual({
      route: "tasks.importTasks",
      input: {
        params: { profile: "prof-work" },
        payload: {
          items: [{ external_id: "ext-1", title: "One" }],
          file_name: "tasks.ndjson",
          dry_run: false,
          close_missing: true,
        },
      },
    });
    expect(JSON.parse(jsonRes.text).operation_position).toEqual({
      generation: "gen-1",
      seq: 77,
    });

    const stdinPreview = await runBulkCli(
      [
        "import",
        "-",
        "--dry-run",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      mock,
      database,
      () => '[{"external_id":"ext-1","title":"One"}]',
    );
    expect(stdinPreview.exitCode).toBe(0);
    expect(
      (
        mock.calls[1]?.input as
          | { readonly payload?: { readonly file_name?: string } }
          | undefined
      )?.payload?.file_name,
    ).toBe("stdin");
    expect(JSON.parse(stdinPreview.text).operation_position).toBeUndefined();

    const importFailMock = makeMock({
      importTasks: async () => ({
        generated_at: "2030-01-01T00:00:00.000Z",
        dry_run: false,
        items: [
          {
            external_id: "ext-2",
            outcome: "rejected",
            task_id: null,
            from_version: null,
            changed_fields: [],
            error: {
              ...exitStatus(2),
              code: "not_found",
              message: "server not found",
              details: {
                current_version: null,
                task_id: ids.taskId,
                recovery: "HTTP: GET",
              },
            },
          },
        ],
        totals: { created: 0, updated: 0, unchanged: 0, rejected: 1 },
      }),
    });
    const imp2 = await runBulkCli(
      [
        "import",
        "-",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      importFailMock,
      database,
      () => '[{"external_id":"ext-2","title":"Two"}]',
    );
    expect(imp2.exitCode).toBe(2);
    expect(imp2.finals).toEqual([false]);
    expect(JSON.parse(imp2.text).items[0].error.message).toContain(
      "--credential-profile 'ops key'",
    );

    const impConflict = await runBulkCli(
      [
        "import",
        "-",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      makeMock({
        importTasks: async () => ({
          generated_at: "2030-01-01T00:00:00.000Z",
          dry_run: false,
          items: [
            {
              external_id: "ext-3",
              outcome: "rejected",
              task_id: ids.taskId,
              from_version: 1,
              changed_fields: [],
              error: {
                ...exitStatus(4),
                code: "occ_conflict",
                message: "Conflict.",
                details: { current_version: 2 },
              },
            },
          ],
          totals: { created: 0, updated: 0, unchanged: 0, rejected: 1 },
        }),
      }),
      database,
      () => '[{"external_id":"ext-3","title":"Three"}]',
    );
    expect(impConflict.exitCode).toBe(4);

    const emptyErr = await runBulkCli(
      [
        "import",
        "-",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      makeMock({}),
      database,
      () => "   ",
    );
    expect(emptyErr.exitCode).toBe(2);
    expect(JSON.parse(emptyErr.text).message).toContain(
      "Cannot read import file:",
    );

    const refused = await runBulkCli(
      [
        "import",
        "-",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      makeMock({
        refuse: () =>
          new HttpRefusal(403, {
            _tag: "Forbidden",
            message: "profile_scope",
            ...exitStatus(3),
          }),
      }),
      database,
      () => '[{"external_id":"ext-1","title":"One"}]',
    );
    expect(refused.exitCode).toBe(3);
    expect(JSON.parse(refused.text).code).toBe("not_found");
  });
});

it("sends the close-missing scope and the additive Dependency mode, and prints the Snapshot an apply took", async () => {
  await withSession(async (_root, database) => {
    const snapshot_id = "0b8f7c52-3f0e-4a53-9f1b-5a5a1d0c7e11";
    const mock = makeMock({
      importTasks: async (input) => {
        const { payload } = input as { payload: { dry_run?: boolean } };
        return {
          generated_at: "2030-01-01T00:00:00.000Z",
          dry_run: payload.dry_run === true,
          items: [],
          totals: { created: 0, updated: 0, unchanged: 0, rejected: 0 },
          ...(!payload.dry_run && { snapshot_id }),
        };
      },
      projects: [{ id: "proj-1", name: "Launch plan" }],
    });
    const run = (...flags: string[]) =>
      runBulkCli(
        [
          "import",
          "-",
          ...flags,
          "--profile",
          "Work",
          "--credential-profile",
          "ops key",
        ],
        mock,
        database,
        () => '[{"external_id":"ext-1","title":"One"}]',
      );
    const sent = () =>
      (
        mock.calls.at(-1)?.input as
          | { payload?: Record<string, unknown> }
          | undefined
      )?.payload ?? {};

    const json = await run(
      "--close-missing",
      "--close-missing-project",
      "Launch plan",
      "--close-missing-prefix",
      "plan-",
      "--add-dependencies",
      "--format",
      "json",
    );
    expect(json.exitCode).toBe(0);
    expect(sent()).toMatchObject({
      close_missing: true,
      close_missing_scope: {
        project_id: "proj-1",
        external_id_prefix: "plan-",
      },
      depends_on_mode: "add",
    });
    expect(Object.keys(JSON.parse(json.text)).at(-1)).toBe("snapshot_id");
    expect(JSON.parse(json.text).snapshot_id).toBe(snapshot_id);

    await run("--close-missing", "--close-missing-project", "proj-1");
    expect(sent().close_missing_scope).toEqual({ project_id: "proj-1" });
    for (const format of ["md", "table"]) {
      const text = await run("--format", format);
      expect(text.text).toContain(`Snapshot before the import: ${snapshot_id}`);
    }
    expect(sent()).not.toHaveProperty("close_missing_scope");
    expect(sent()).not.toHaveProperty("depends_on_mode");
    const preview = await run("--dry-run", "--format", "json");
    expect(JSON.parse(preview.text)).not.toHaveProperty("snapshot_id");

    const count = mock.calls.length;
    const unknown = await run(
      "--close-missing",
      "--close-missing-project",
      "Lunch plan",
    );
    expect(unknown.exitCode).toBe(3);
    expect(unknown.text).toContain('Project "Lunch plan" not found');
    const alone = await run("--close-missing-prefix", "plan-");
    expect(alone.exitCode).toBe(2);
    expect(alone.text).toContain("need --close-missing");
    expect(mock.calls).toHaveLength(count);
  });
});
