import { writeFileSync } from "node:fs";
import { BunServices } from "@effect/platform-bun";
import { HttpRefusal, profileSnapshotFromBootstrap } from "@todo/client-core";
import {
  BatchEditReport,
  Bootstrap,
  ImportReport,
  Task,
  TaskRead,
} from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { CliError, Command } from "effect/cli";
import { afterAll, expect, it, vi } from "vitest";
import { withScratch } from "../../../harness/src/scratch.ts";
import { prepareArgv } from "../src/argv.ts";
import { bulkCommands } from "../src/bulk-commands.ts";
import {
  type BatchEditReport15,
  type ImportReport15,
  renderBatchEdit,
  renderImport,
} from "../src/bulk-shape.ts";
import { cliRoot } from "../src/command-context.ts";
import { CliErrorResponse } from "../src/error-shape.ts";
import { renderFailure } from "../src/failure-output.ts";
import {
  BATCH_EDIT_ITEM_FIELDS,
  COMPACT_BATCH_EDIT_FIELDS,
  COMPACT_IMPORT_FIELDS,
  COMPACT_LIST_FIELDS,
  COMPACT_SHOW_FIELDS,
  IMPORT_ITEM_FIELDS,
  parseFieldSelection,
  resolveFieldOptions,
  TASK_FIELDS,
} from "../src/field-selection.ts";
import { asCliFailure, invalidArgs, PrintedFailure } from "../src/output.ts";
import { sessionFile } from "../src/session-files.ts";
import { taskCommands } from "../src/task-commands.ts";
import {
  dueDay,
  renderList,
  renderTask,
  taskOutputRows,
  taskView,
} from "../src/task-output.ts";
import { cliTrace } from "../src/trace.ts";
import { extra, withExtras } from "./extras.ts";
import {
  attachments,
  cut,
  ids,
  task,
  taskFields,
  write,
} from "./projection-fixtures.ts";

vi.useFakeTimers();
vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
afterAll(() => vi.useRealTimers());

const NOW = "2030-11-24T12:00:00.000Z";
const DEFAULT_PROFILE = {
  id: Task.fields.profile_id.make("prof-1"),
  name: "Work",
} as const;

const sampleBatch = Schema.decodeUnknownSync(BatchEditReport)({
  operation_position: { generation: "gen-1", seq: 11 },
  generated_at: "2030-01-01T00:00:00.000Z",
  dry_run: false,
  items: [
    {
      task_id: ids.taskId,
      from_version: 1,
      current_version: 2,
      outcome: "updated",
    },
    {
      task_id: ids.blockerId,
      from_version: 1,
      current_version: null,
      outcome: "rejected",
      error: {
        exit_code: 3,
        exit_meaning: "not found or auth missing",
        generated_at: "2030-01-01T00:00:00.000Z",
        code: "not_found",
        message: "Task not found in Profile Work (profile-1).",
        details: {
          current_version: null,
          profile: { id: ids.profile, name: "Work" },
          task_id: ids.blockerId,
          recovery: "Run todo list --profile profile-1",
        },
      },
    },
  ],
  totals: { updated: 1, rejected: 1 },
});

const blockedTask = {
  ...taskFields,
  attachments,
  legacy_series_detached: true,
};

const sampleImport = Schema.decodeUnknownSync(ImportReport)({
  operation_position: { generation: "gen-1", seq: 14 },
  generated_at: "2030-01-01T00:00:00.000Z",
  dry_run: false,
  items: [
    {
      external_id: "ext-1",
      outcome: "created",
      task_id: ids.taskId,
      from_version: 1,
      changed_fields: ["title", "priority"],
    },
    {
      external_id: "ext-2",
      outcome: "rejected",
      task_id: null,
      from_version: null,
      changed_fields: [],
      error: {
        exit_code: 2,
        exit_meaning: "validation or usage",
        code: "blocked",
        message: "Blocked\tline1\nline2",
        details: {
          current_version: 2,
          dependency_error: {
            generated_at: "2030-01-01T00:00:00.000Z",
            code: "blocked",
            message: "Blocked dependency.",
            exit_code: 2,
            exit_meaning: "validation or usage",
            details: {
              task_id: ids.blockerId,
              blockers: [blockedTask],
            },
          },
          profile: { id: ids.profile, name: "Work" },
          task_id: ids.blockerId,
          recovery: "Run todo show",
        },
      },
    },
  ],
  totals: { created: 1, updated: 0, unchanged: 0, rejected: 1 },
});

function makeFixtureTask(
  id: string,
  {
    title = `Title ${id}`,
    external_id = null,
    description = null,
    version = 2,
    priority = "P2" as const,
    status = "open" as const,
  }: {
    readonly title?: string;
    readonly external_id?: string | null;
    readonly description?: string | null;
    readonly version?: number;
    readonly priority?: "P1" | "P2" | "P3" | "P4";
    readonly status?: "open" | "done" | "cancelled" | "snoozed";
  } = {},
) {
  const raw = {
    id,
    profile_id: DEFAULT_PROFILE.id,
    version,
    title,
    description,
    project_id: null,
    priority,
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "manual" as const,
    tags: [] as string[],
    external_id,
    occurrence: null,
    attachments: [],
    created_at: NOW,
    updated_at: NOW,
    completed_at: status === "done" ? NOW : null,
    deleted_at: null,
    status,
  };
  return {
    base: Schema.decodeUnknownSync(Task)(raw),
    read: Schema.decodeUnknownSync(TaskRead)({
      ...raw,
      depends_on: [],
      blocks: [],
      ready: true,
      blocked: false,
    }),
  };
}

function makeBootstrap(visibleTasks: readonly Task[]) {
  return Schema.decodeUnknownSync(Bootstrap)({
    kind: "bootstrap",
    profile_id: DEFAULT_PROFILE.id,
    cursor: "cur-1",
    through: { generation: "g-1", seq: 1 },
    view_clock: { now: NOW, day: "2030-11-24", time_zone: "UTC" },
    tasks: visibleTasks,
    dependencies: [],
    graph: [],
    catalog: {
      profile: {
        id: DEFAULT_PROFILE.id,
        name: DEFAULT_PROFILE.name,
        created_at: NOW,
        updated_at: NOW,
      },
      projects: [],
      tags: [],
      counts: { all: 0, today: 0, overdue: 0, scheduled: 0, inbox: 0 },
      views: {
        all: [
          { name: "P1", task_ids: [] },
          { name: "P2", task_ids: [] },
          { name: "P3", task_ids: [] },
          { name: "P4", task_ids: [] },
        ],
        today: [
          { name: "Overdue", task_ids: [] },
          { name: "Due today", task_ids: [] },
          { name: "Scheduled today", task_ids: [] },
        ],
        overdue: [{ name: "Overdue", task_ids: [] }],
        scheduled: [{ name: "Scheduled", task_ids: [] }],
        inbox: [{ name: "Inbox", task_ids: [] }],
      },
      dependency_order: [],
      lightest_first: [],
    },
  });
}

function makeWorld({
  tasks = [],
  batchReport = sampleBatch,
  importReport = sampleImport,
}: {
  readonly tasks?: readonly ReturnType<typeof makeFixtureTask>[];
  readonly batchReport?: typeof BatchEditReport15.Type;
  readonly importReport?: typeof ImportReport15.Type;
} = {}) {
  const calls: { readonly route: string; readonly input?: unknown }[] = [];
  const api = {
    reads: {
      profiles: async () => [DEFAULT_PROFILE],
      history: async () => [],
    },
    tasks: {
      show: async (input: { params: { profile: string; task: string } }) => {
        calls.push({ route: "tasks.show", input });
        const found = tasks.find((t) => t.base.id === input.params.task);
        if (!found) {
          throw new HttpRefusal(404, {
            _tag: "NotFound",
            message: "Not found",
          });
        }
        return found.read;
      },
      batchEdit: async (input: unknown) => {
        calls.push({ route: "tasks.batchEdit", input });
        return batchReport;
      },
      importTasks: async (input: unknown) => {
        calls.push({ route: "tasks.importTasks", input });
        return importReport;
      },
    },
  };

  const client = {
    setScope: ({ profile }: { readonly profile: string | null }) => ({
      profile,
      request: async (
        fn: (a: typeof api, profile: string | null) => Promise<unknown>,
      ) => fn(api, profile),
      patches: () => {
        calls.push({ route: "patches.stream", input: profile });
        return {
          next: () =>
            Promise.resolve({
              done: false,
              value: makeBootstrap(tasks.map((t) => t.base)),
            }),
          return: () => Promise.resolve({ done: true, value: undefined }),
        };
      },
    }),
    syncProfile: ({ profile }: { readonly profile: string | null }) => {
      calls.push({ route: "patches.stream", input: profile });
      const snap = makeBootstrap(tasks.map((t) => t.base));
      const cutSnapshot = profileSnapshotFromBootstrap(snap);
      const stopped = Promise.withResolvers<void>();
      return {
        subscribe: () => () => undefined,
        getSnapshot: () => cutSnapshot,
        done: stopped.promise,
        stop: () => stopped.resolve(),
        queryTasks: async () => ({
          kind: "list",
          cursor: snap.cursor,
          typedWords: [],
          tasks: tasks.map((t) => t.read),
        }),
      };
    },
    signOut: () => undefined,
  };

  return { calls, client };
}

async function withCredential(runTest: (database: string) => Promise<void>) {
  await withScratch("cli-field-selection", async (root) => {
    const database = `${root}/todo.db`;
    writeFileSync(database, "");
    sessionFile(database, { profile: DEFAULT_PROFILE.id }).save(
      "ses_test_token",
    );
    await runTest(database);
  });
}

async function runCli(
  argv: readonly string[],
  world: ReturnType<typeof makeWorld>,
  database: string,
  readText?: (file: string) => string,
) {
  const fullArgv = ["--profile", DEFAULT_PROFILE.id, ...argv];
  const { args, format, graphMermaid, validate } = prepareArgv(fullArgv);
  const written: string[] = [];
  const host = {
    trace: cliTrace(undefined, "test"),
    graphMermaid,
    write: (text: string) =>
      Effect.sync(() => {
        written.push(text);
      }),
    local: () => ({
      database,
      connect: async () => ({ client: world.client }),
    }),
  } as never;
  const subcommands = readText
    ? bulkCommands(host, readText)
    : taskCommands(host);
  const app = cliRoot.pipe(Command.withSubcommands(subcommands));
  try {
    validate();
    await Effect.runPromise(
      Command.runWith(app, { version: "test", renderErrors: false })([
        ...args,
      ]).pipe(Effect.provide(BunServices.layer)),
    );
    return { exitCode: 0 as const, text: written.join("") };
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
          ? written.map((t) => t).join("")
          : renderFailure(failure, format),
    };
  }
}

it("validates --fields strictly for empty, empty-segment, duplicate, unknown, wrong-case, and trimmed inputs", () => {
  expect(
    resolveFieldOptions(Option.none(), false, TASK_FIELDS),
  ).toBeUndefined();
  expect(resolveFieldOptions(Option.none(), true, TASK_FIELDS)).toEqual({
    compact: true,
  });

  for (const blank of ["", "   \t"]) {
    expect(() => parseFieldSelection(blank, TASK_FIELDS)).toThrow(
      "must list at least one field",
    );
  }

  for (const emptySegment of [",id", "id,", "id,,title", "id, ,title"]) {
    expect(() => parseFieldSelection(emptySegment, TASK_FIELDS)).toThrow(
      "empty field name",
    );
  }

  expect(() => parseFieldSelection("id,title,id", TASK_FIELDS)).toThrow(
    'Duplicate --fields entry: "id"',
  );

  expect(() => parseFieldSelection("id,bogus", TASK_FIELDS)).toThrow(
    'Unknown --fields entry: "bogus"',
  );
  expect(() => parseFieldSelection("ID", TASK_FIELDS)).toThrow(
    'Unknown --fields entry: "ID"',
  );

  expect(parseFieldSelection(" title , id , status ", TASK_FIELDS)).toEqual([
    "title",
    "id",
    "status",
  ]);
  expect(parseFieldSelection("outcome,task_id", IMPORT_ITEM_FIELDS)).toEqual([
    "outcome",
    "task_id",
  ]);
  expect(
    parseFieldSelection("outcome,task_id", BATCH_EDIT_ITEM_FIELDS),
  ).toEqual(["outcome", "task_id"]);
});

it("handles --fields and --compact in prepareArgv including --fields=<val> and -- Ambiguity guard", () => {
  const space = prepareArgv(["list", "--fields", "id,title", "--compact"]);
  space.validate();
  expect(space.args).toEqual(["list", "--fields", "id,title", "--compact"]);

  const eq = prepareArgv(["list", "--fields=id,title"]);
  eq.validate();
  expect(eq.args).toEqual(["list", "--fields=id,title"]);

  const ambig = prepareArgv(["list", "--fields", "--help"]);
  expect(ambig.validate).toThrow("--fields requires a value");
});

it("keeps default output byte-for-byte unchanged and strips nested extras under --fields and --compact", () => {
  const view = taskView(task, cut, "record");
  const listRows = taskOutputRows([task], cut);
  for (const format of ["json", "md", "table"] as const) {
    expect(
      renderTask(view, format, dueDay(task.due_at), write, {
        fields: undefined,
        compact: false,
      }),
    ).toBe(renderTask(view, format, dueDay(task.due_at), write));
    expect(
      renderList(
        listRows,
        format,
        { status: "open" },
        {
          fields: undefined,
          compact: false,
        },
      ),
    ).toBe(renderList(listRows, format, { status: "open" }));
    expect(
      renderImport(sampleImport, format, {
        fields: undefined,
        compact: false,
      }),
    ).toBe(renderImport(sampleImport, format));
    expect(
      renderBatchEdit(sampleBatch, format, {
        fields: undefined,
        compact: false,
      }),
    ).toBe(renderBatchEdit(sampleBatch, format));
  }

  const dirtyView = withExtras(view);
  const dirtyRows = taskOutputRows([withExtras(task)], cut);
  const dirtyImport = withExtras(sampleImport);
  const dirtyBatch = withExtras(sampleBatch);

  expect(JSON.stringify(dirtyView)).toContain(extra);
  expect(
    renderTask(dirtyView, "json", dueDay(task.due_at), write, {
      fields: ["title", "id", "attachments"],
      compact: false,
    }),
  ).toBe(
    renderTask(view, "json", dueDay(task.due_at), write, {
      fields: ["title", "id", "attachments"],
      compact: false,
    }),
  );
  expect(
    renderList(
      dirtyRows,
      "json",
      {},
      { fields: ["title", "id"], compact: true },
    ),
  ).toBe(
    renderList(
      listRows,
      "json",
      {},
      { fields: ["title", "id"], compact: true },
    ),
  );
  expect(
    renderImport(dirtyImport, "json", {
      fields: ["outcome", "error", "external_id"],
      compact: false,
    }),
  ).toBe(
    renderImport(sampleImport, "json", {
      fields: ["outcome", "error", "external_id"],
      compact: false,
    }),
  );
  expect(
    renderBatchEdit(dirtyBatch, "json", {
      fields: ["outcome", "error", "task_id"],
      compact: false,
    }),
  ).toBe(
    renderBatchEdit(sampleBatch, "json", {
      fields: ["outcome", "error", "task_id"],
      compact: false,
    }),
  );
});

it("preserves exact requested key order, omits absent optional JSON keys, and sanitizes TSV cells", () => {
  const plain = makeFixtureTask("5c1f3a7e-0b1c-4d2e-9a3b-444444444444", {
    title: "Line1\tCol2\nLine2",
    external_id: null,
    description: null,
  });
  const row = taskView(plain.read, cut, "list");

  const jsonText = renderTask(row, "json", undefined, undefined, {
    fields: ["title", "external_id", "version", "id"],
    compact: false,
  });
  const parsed = JSON.parse(jsonText);
  expect(Object.keys(parsed.task)).toEqual(["title", "version", "id"]);
  expect("external_id" in parsed.task).toBe(false);

  const tableText = renderTask(row, "table", undefined, undefined, {
    fields: ["title", "external_id", "version", "id"],
    compact: false,
  });
  const lines = tableText.trimEnd().split("\n");
  expect(lines).toHaveLength(2);
  expect(lines[0]).toBe("TITLE\tEXTERNAL_ID\tVERSION\tID");
  expect(lines[1]).toBe(
    "Line1 Col2 Line2\t\t2\t5c1f3a7e-0b1c-4d2e-9a3b-444444444444",
  );

  const mdText = renderTask(row, "md", undefined, undefined, {
    fields: ["title", "external_id", "version"],
    compact: false,
  });
  expect(mdText).toBe(
    "# Task\n\n- title: Line1 Col2 Line2\n- external_id: (none)\n- version: 2\n",
  );
});

it("supports todo list --fields and --compact across json, table, and md (plus empty list)", async () => {
  const first = makeFixtureTask("461b5b5b-0000-4000-8000-000000000001", {
    external_id: "rw-1",
    title: "First Task",
    version: 5,
    status: "open",
  });
  const second = makeFixtureTask("461b5b5b-0000-4000-8000-000000000002", {
    external_id: null,
    title: "Second Task",
    version: 2,
    status: "done",
  });

  await withCredential(async (database) => {
    const world = makeWorld({ tasks: [first, second] });

    const tableRes = await runCli(
      [
        "list",
        "--fields",
        "external_id,id,version,status",
        "--format",
        "table",
      ],
      world,
      database,
    );
    expect(tableRes.exitCode).toBe(0);
    expect(tableRes.text).toBe(
      "EXTERNAL_ID\tID\tVERSION\tSTATUS\n" +
        "rw-1\t461b5b5b-0000-4000-8000-000000000001\t5\topen\n" +
        "\t461b5b5b-0000-4000-8000-000000000002\t2\tdone\n",
    );

    const compactTable = await runCli(
      ["list", "--compact", "--format", "table"],
      world,
      database,
    );
    expect(compactTable.exitCode).toBe(0);
    expect(compactTable.text).toBe(
      "461b5b5b-0000-4000-8000-000000000001\trw-1\t5\topen\tP2\tFirst Task\n" +
        "461b5b5b-0000-4000-8000-000000000002\t\t2\tdone\tP2\tSecond Task\n",
    );

    const compactJson = await runCli(
      ["list", "--compact", "--format", "json"],
      world,
      database,
    );
    expect(compactJson.exitCode).toBe(0);
    expect(compactJson.text.trimEnd().split("\n")).toHaveLength(1);
    const parsedCompact = JSON.parse(compactJson.text);
    expect(Object.keys(parsedCompact.tasks[0])).toEqual(
      COMPACT_LIST_FIELDS.filter((f) => f !== "external_id" || "rw-1"),
    );
    expect(Object.keys(parsedCompact.tasks[1])).toEqual(
      COMPACT_LIST_FIELDS.filter((f) => f !== "external_id"),
    );

    const compactWithFieldsMd = await runCli(
      ["list", "--compact", "--fields", "title,id", "--format", "md"],
      world,
      database,
    );
    expect(compactWithFieldsMd.exitCode).toBe(0);
    expect(compactWithFieldsMd.text).toBe(
      "- title=First Task | id=461b5b5b-0000-4000-8000-000000000001\n" +
        "- title=Second Task | id=461b5b5b-0000-4000-8000-000000000002\n",
    );

    const emptyWorld = makeWorld({ tasks: [] });
    const emptyMd = await runCli(
      ["list", "--compact", "--format", "md"],
      emptyWorld,
      database,
    );
    expect(emptyMd).toEqual({ exitCode: 0, text: "_No tasks found._\n" });

    const emptyTable = await runCli(
      ["list", "--compact", "--format", "table"],
      emptyWorld,
      database,
    );
    expect(emptyTable).toEqual({ exitCode: 0, text: "" });
  });
});

it("supports todo show --fields and --compact with both full UUID and short prefix", async () => {
  const fullId = "461b5b5b-1b94-4de1-ac3e-dcf5bcd98105";
  const target = makeFixtureTask(fullId, {
    external_id: "rw-show",
    title: "Prefix + Fields",
    version: 7,
  });

  await withCredential(async (database) => {
    const world = makeWorld({ tasks: [target] });

    const prefixFields = await runCli(
      ["show", "461b5b5b", "--fields", "title,id", "--format", "json"],
      world,
      database,
    );
    expect(prefixFields.exitCode).toBe(0);
    const parsed = JSON.parse(prefixFields.text);
    expect(Object.keys(parsed.task)).toEqual(["title", "id"]);
    expect(parsed.task).toEqual({ title: "Prefix + Fields", id: fullId });

    const fullCompactJson = await runCli(
      ["show", fullId, "--compact", "--format", "json"],
      world,
      database,
    );
    expect(fullCompactJson.exitCode).toBe(0);
    expect(fullCompactJson.text.trimEnd().split("\n")).toHaveLength(1);
    const compactObj = JSON.parse(fullCompactJson.text);
    expect(Object.keys(compactObj.task)).toEqual(
      COMPACT_SHOW_FIELDS.filter(
        (field) => field !== "project" && field !== "due_at",
      ),
    );

    const compactMd = await runCli(
      ["show", "461b5b5b", "--compact", "--format", "md"],
      world,
      database,
    );
    expect(compactMd.exitCode).toBe(0);
    expect(compactMd.text.startsWith("# Task")).toBe(false);
    expect(compactMd.text).toContain(`- id: ${fullId}`);
    expect(compactMd.text).toContain("- due_at: (none)");

    const compactTable = await runCli(
      ["show", "461b5b5b", "--compact", "--format", "table"],
      world,
      database,
    );
    expect(compactTable.exitCode).toBe(0);
    expect(compactTable.text).toBe(
      `${fullId}\trw-show\t7\topen\tP2\tPrefix + Fields\t\t\n`,
    );
  });
});

it("supports todo import and todo batch-edit with --fields and --compact across json, table, and md", async () => {
  await withCredential(async (database) => {
    const world = makeWorld({});
    const readText = (path: string) =>
      path.includes("batch")
        ? JSON.stringify({
            items: [{ task_id: ids.taskId, from_version: 1 }],
            changes: { title: "Updated" },
          })
        : JSON.stringify([{ external_id: "ext-1", title: "Imported" }]);

    const importTable = await runCli(
      [
        "import",
        "tasks.json",
        "--fields",
        "external_id,outcome,task_id",
        "--format",
        "table",
      ],
      world,
      database,
      readText,
    );
    expect(importTable.exitCode).toBe(2);
    expect(importTable.text).toBe(
      "EXTERNAL_ID\tOUTCOME\tTASK_ID\n" +
        `ext-1\tcreated\t${ids.taskId}\n` +
        "ext-2\trejected\t\n",
    );

    const importCompactJson = await runCli(
      ["import", "tasks.json", "--compact", "--format", "json"],
      world,
      database,
      readText,
    );
    expect(importCompactJson.exitCode).toBe(2);
    expect(importCompactJson.text.trimEnd().split("\n")).toHaveLength(1);
    const impJson = JSON.parse(importCompactJson.text);
    expect(impJson.totals).toEqual(sampleImport.totals);
    expect(Object.keys(impJson.items[0])).toEqual([...COMPACT_IMPORT_FIELDS]);

    const importErrorTable = await runCli(
      [
        "import",
        "tasks.json",
        "--compact",
        "--fields",
        "external_id,outcome,error",
        "--format",
        "table",
      ],
      world,
      database,
      readText,
    );
    expect(importErrorTable.exitCode).toBe(2);
    expect(importErrorTable.text).toBe(
      "ext-1\tcreated\t\next-2\trejected\tblocked: Blocked line1 line2\n",
    );

    const importMd = await runCli(
      [
        "import",
        "tasks.json",
        "--fields",
        "external_id,outcome",
        "--format",
        "md",
      ],
      world,
      database,
      readText,
    );
    expect(importMd.exitCode).toBe(2);
    expect(importMd.text).toContain(
      "Created 1, updated 0, unchanged 0, rejected 1",
    );
    expect(importMd.text).toContain("- external_id=ext-1 | outcome=created");

    const batchCompactJson = await runCli(
      ["batch-edit", "batch.json", "--compact", "--format", "json"],
      world,
      database,
      readText,
    );
    expect(batchCompactJson.exitCode).toBe(3);
    expect(batchCompactJson.text.trimEnd().split("\n")).toHaveLength(1);
    const batchJson = JSON.parse(batchCompactJson.text);
    expect(batchJson.totals).toEqual(sampleBatch.totals);
    expect(Object.keys(batchJson.items[0])).toEqual([
      ...COMPACT_BATCH_EDIT_FIELDS,
    ]);

    const batchTable = await runCli(
      [
        "batch-edit",
        "batch.json",
        "--fields",
        "outcome,task_id,current_version",
        "--format",
        "table",
      ],
      world,
      database,
      readText,
    );
    expect(batchTable.exitCode).toBe(3);
    expect(batchTable.text).toBe(
      "OUTCOME\tTASK_ID\tCURRENT_VERSION\n" +
        `updated\t${ids.taskId}\t2\n` +
        `rejected\t${ids.blockerId}\t\n`,
    );

    const batchCompactMd = await runCli(
      [
        "batch-edit",
        "batch.json",
        "--compact",
        "--fields",
        "task_id,outcome",
        "--format",
        "md",
      ],
      world,
      database,
      readText,
    );
    expect(batchCompactMd.exitCode).toBe(3);
    expect(batchCompactMd.text).toBe(
      "updated=1 rejected=1\n" +
        `- task_id=${ids.taskId} | outcome=updated\n` +
        `- task_id=${ids.blockerId} | outcome=rejected\n`,
    );
  });
});

it("rejects invalid --fields with exit 2 and 0 RPCs on every supported command and rejects unsupported commands", async () => {
  await withCredential(async (database) => {
    for (const [argv, expectedMessage] of [
      [
        ["list", "--fields", "id,bogus", "--format", "json"],
        'Unknown --fields entry: "bogus"',
      ],
      [
        ["show", "461b5b5b", "--fields", "id,", "--format", "json"],
        "empty field name",
      ],
      [
        ["import", "tasks.json", "--fields", "title", "--format", "json"],
        'Unknown --fields entry: "title"',
      ],
      [
        [
          "batch-edit",
          "batch.json",
          "--fields",
          "outcome,outcome",
          "--format",
          "json",
        ],
        'Duplicate --fields entry: "outcome"',
      ],
    ] as const) {
      const world = makeWorld({});
      const isBulk = argv[0] === "import" || argv[0] === "batch-edit";
      const res = await runCli(
        argv,
        world,
        database,
        isBulk
          ? () => {
              throw new Error("should not read file on invalid --fields");
            }
          : undefined,
      );
      expect(res.exitCode, argv.join(" ")).toBe(2);
      expect(world.calls).toEqual([]);
      const parsed = Schema.decodeUnknownSync(CliErrorResponse)(
        JSON.parse(res.text),
      );
      expect(parsed.code).toBe("invalid_args");
      expect(parsed.message).toContain(expectedMessage);
    }

    const unsupported = await runCli(
      ["history", "461b5b5b", "--fields", "id", "--format", "json"],
      makeWorld({}),
      database,
    );
    expect(unsupported.exitCode).toBe(2);
  });
});
