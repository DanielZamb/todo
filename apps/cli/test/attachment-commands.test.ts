import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { HttpRefusal } from "@todo/client-core";
import { AttachManyReport, TaskRead, TaskWrite } from "@todo/contract";
import { Effect, Schema } from "effect";
import { CliError, Command } from "effect/cli";
import { afterAll, expect, it, vi } from "vitest";
import { withScratch } from "../../../harness/src/scratch.ts";
import {
  full,
  task as syncTask,
  work,
} from "../../../packages/client-core/test/sync-fixture.ts";
import { prepareArgv } from "../src/argv.ts";
import { attachmentCommands } from "../src/attachment-commands.ts";
import { cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure, invalidArgs, PrintedFailure } from "../src/output.ts";
import { sessionFile } from "../src/session-files.ts";
import { cliTrace } from "../src/trace.ts";
import { attachments, ids, taskFields } from "./projection-fixtures.ts";

// P2 26b557b0: exercises `attach`, `detach`, `label-attachment`, and `attach-many` through
// Effect CLI and `attachmentCommands(host)` against an in-memory client (zero ports, zero binaries).

vi.useFakeTimers();
vi.setSystemTime(new Date("2030-11-24T00:00:00.000Z"));
afterAll(() => vi.useRealTimers());

const decodeRead = Schema.decodeUnknownSync(TaskRead);
const decodeWrite = Schema.decodeUnknownSync(TaskWrite);
const decodeBatch = Schema.decodeUnknownSync(AttachManyReport);

const currentTask = decodeRead({
  ...taskFields,
  version: 2,
  attachments,
});

const updatedWrite = decodeWrite({
  ...taskFields,
  version: 3,
  attachments,
  operation_position: { generation: "gen-att", seq: 15 },
});

function makeMock(handlers: {
  readonly show?: (input: unknown) => Promise<unknown>;
  readonly attach?: (input: unknown) => Promise<unknown>;
  readonly detach?: (input: unknown) => Promise<unknown>;
  readonly labelAttachment?: (input: unknown) => Promise<unknown>;
  readonly attachMany?: (input: unknown) => Promise<unknown>;
  readonly refuse?: () => unknown;
}) {
  const calls: { route: string; input: unknown }[] = [];
  let signOuts = 0;
  let connects = 0;
  const api = {
    reads: {
      profiles: async () => [{ id: ids.profile, name: "Work" }],
    },
    tasks: {
      show: (input: unknown) => {
        calls.push({ route: "tasks.show", input });
        if (handlers.refuse) return Promise.reject(handlers.refuse());
        return handlers.show
          ? handlers.show(input)
          : Promise.resolve(currentTask);
      },
      attach: (input: unknown) => {
        calls.push({ route: "tasks.attach", input });
        if (handlers.refuse) return Promise.reject(handlers.refuse());
        return handlers.attach
          ? handlers.attach(input)
          : Promise.resolve(updatedWrite);
      },
      detach: (input: unknown) => {
        calls.push({ route: "tasks.detach", input });
        if (handlers.refuse) return Promise.reject(handlers.refuse());
        return handlers.detach
          ? handlers.detach(input)
          : Promise.resolve(updatedWrite);
      },
      labelAttachment: (input: unknown) => {
        calls.push({ route: "tasks.labelAttachment", input });
        if (handlers.refuse) return Promise.reject(handlers.refuse());
        return handlers.labelAttachment
          ? handlers.labelAttachment(input)
          : Promise.resolve(updatedWrite);
      },
      attachMany: (input: unknown) => {
        calls.push({ route: "tasks.attachMany", input });
        if (handlers.refuse) return Promise.reject(handlers.refuse());
        return handlers.attachMany
          ? handlers.attachMany(input)
          : Promise.reject(new Error("unexpected attachMany"));
      },
    },
  };
  const client = {
    setScope: ({ profile }: { readonly profile: string | null }) => ({
      profile,
      request: async (fn: (a: typeof api, p: string) => Promise<unknown>) =>
        fn(api, profile ?? ids.profile),
      patches: () =>
        (async function* () {
          yield full({
            profile: work,
            tasks: [
              syncTask(ids.taskId, work.id, { title: currentTask.title }),
            ],
          });
        })(),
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

async function runAttachmentCli(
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
    Command.withSubcommands(attachmentCommands(host, readText)),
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
  return withScratch("p2-attachments", async (root) => {
    const database = `${root}/todo.db`;
    sessionFile(database, {
      profile: "Work",
      credentialProfile: "ops key",
    }).save("sess_token");
    await fn(root, database);
  });
}

it("runs `attach` with auto Version or explicit --expected-version, Ledger version JSON, md inspect, and signOut", async () => {
  await withSession(async (root, database) => {
    const mock = makeMock({});
    const autoRes = await runAttachmentCli(
      [
        "attach",
        ids.taskId,
        "diagrams/arch.png",
        "--label",
        "spec",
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
    expect(autoRes.exitCode).toBe(0);
    expect(mock.calls.map(({ route }) => route)).toEqual([
      "tasks.show",
      "tasks.attach",
    ]);
    expect(mock.calls[1]?.input).toEqual({
      params: { profile: ids.profile, task: ids.taskId },
      payload: {
        from_version: 2,
        location: { kind: "image", path: resolve("diagrams/arch.png") },
        label: "spec",
      },
    });
    const parsed = JSON.parse(autoRes.text) as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual([
      "generated_at",
      "dry_run",
      "task",
      "operation_position",
    ]);
    expect(parsed.task).not.toHaveProperty("row_version");
    expect((parsed.task as { version: number }).version).toBe(3);

    const existing = join(root, "existing.txt");
    writeFileSync(existing, "ok\n");
    const explicitMock = makeMock({
      attach: async () =>
        decodeWrite({
          ...taskFields,
          version: 5,
          attachments: [
            {
              id: "att-real",
              name: "existing.txt",
              added_at: "2030-11-24T00:00:00.000Z",
              kind: "file",
              path: existing,
            },
          ],
          operation_position: { generation: "gen-att", seq: 16 },
        }),
    });
    const explicitRes = await runAttachmentCli(
      [
        "attach",
        ids.taskId,
        "https://example.test/pr/1",
        "--expected-version",
        "4",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "md",
      ],
      explicitMock,
      database,
    );
    expect(explicitRes.exitCode).toBe(0);
    expect(explicitMock.calls.map(({ route }) => route)).toEqual([
      "tasks.attach",
    ]);
    expect(explicitMock.calls[0]?.input).toEqual({
      params: { profile: ids.profile, task: ids.taskId },
      payload: {
        from_version: 4,
        location: { kind: "link", url: "https://example.test/pr/1" },
      },
    });
    expect(explicitRes.text).toContain("## Attachments");
    expect(explicitRes.text).not.toContain("(missing file)");
    expect(mock.signOuts).toBe(1);
    expect(explicitMock.signOuts).toBe(1);
  });
});

it("refuses `detach --label` at argv parsing before connecting and handles live vs `--dry-run` detach", async () => {
  await withSession(async (_root, database) => {
    const parserMock = makeMock({});
    const refused = await runAttachmentCli(
      [
        "detach",
        ids.taskId,
        "attachment-1",
        "--label",
        "forbidden",
        "--format",
        "json",
      ],
      parserMock,
      database,
    );
    expect(refused.exitCode).toBe(2);
    expect(JSON.parse(refused.text).code).toBe("invalid_args");
    expect(parserMock.connects).toBe(0);

    // Dry run: matching version filters removed attachment, omits operation_position, never calls tasks.detach.
    const dryMock = makeMock({});
    const dryOk = await runAttachmentCli(
      [
        "detach",
        ids.taskId,
        "attachment-1",
        "--dry-run",
        "--expected-version",
        "2",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      dryMock,
      database,
    );
    expect(dryOk.exitCode).toBe(0);
    expect(dryMock.calls.map(({ route }) => route)).toEqual(["tasks.show"]);
    const dryJson = JSON.parse(dryOk.text) as Record<string, unknown>;
    expect(dryJson.dry_run).toBe(true);
    expect(dryJson).not.toHaveProperty("operation_position");
    expect(
      (dryJson.task as { attachments: { id: string }[] }).attachments.map(
        ({ id }) => id,
      ),
    ).toEqual(["attachment-2", "attachment-3"]);

    // Dry run in md format prefixes `Dry run\n\n`.
    const dryMd = await runAttachmentCli(
      [
        "detach",
        ids.taskId,
        "attachment-1",
        "--dry-run",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "md",
      ],
      dryMock,
      database,
    );
    expect(dryMd.exitCode).toBe(0);
    expect(dryMd.text.startsWith("Dry run\n\n# Task")).toBe(true);

    // Dry run stale Version exits 4 occ_conflict.
    const dryConflict = await runAttachmentCli(
      [
        "detach",
        ids.taskId,
        "attachment-1",
        "--dry-run",
        "--expected-version",
        "1",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      dryMock,
      database,
    );
    expect(dryConflict.exitCode).toBe(4);
    expect(JSON.parse(dryConflict.text)).toMatchObject({
      code: "occ_conflict",
      message: "Task changed; current Version is 2",
    });

    // Dry run missing attachment exits 3 not_found with Attachment message.
    const dryMissing = await runAttachmentCli(
      [
        "detach",
        ids.taskId,
        "missing-att",
        "--dry-run",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      dryMock,
      database,
    );
    expect(dryMissing.exitCode).toBe(3);
    expect(JSON.parse(dryMissing.text)).toMatchObject({
      code: "not_found",
      message: "Attachment not found; read todo show <id>",
    });

    // Live detach sends payload and includes operation_position in JSON.
    const liveMock = makeMock({});
    const liveOk = await runAttachmentCli(
      [
        "detach",
        ids.taskId,
        "attachment-2",
        "--expected-version",
        "2",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      liveMock,
      database,
    );
    expect(liveOk.exitCode).toBe(0);
    expect(liveMock.calls.map(({ route }) => route)).toEqual(["tasks.detach"]);
    expect(JSON.parse(liveOk.text).operation_position).toEqual({
      generation: "gen-att",
      seq: 15,
    });
    expect(dryMock.signOuts).toBe(4);
    expect(liveMock.signOuts).toBe(1);
  });
});

it("distinguishes missing Attachment 404 from missing Profile 404 and missing Task 404", async () => {
  await withSession(async (_root, database) => {
    const missingAttachment = makeMock({
      detach: () =>
        Promise.reject(
          new HttpRefusal(404, {
            _tag: "NotFound",
            exit_code: 3,
            exit_meaning: "not found or auth missing",
            code: "not_found",
            message:
              "Attachment not found; read the Task and use a current Attachment id.",
          }),
        ),
    });
    const attErr = await runAttachmentCli(
      [
        "detach",
        ids.taskId,
        "missing-att",
        "--expected-version",
        "2",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      missingAttachment,
      database,
    );
    expect(attErr.exitCode).toBe(3);
    expect(JSON.parse(attErr.text)).toMatchObject({
      code: "not_found",
      message: "Attachment not found; read todo show <id>",
    });

    const missingProfile = makeMock({
      detach: () =>
        Promise.reject(
          new HttpRefusal(404, {
            _tag: "NotFound",
            exit_code: 3,
            exit_meaning: "not found or auth missing",
            code: "not_found",
            message: "Profile not found",
          }),
        ),
    });
    const profErr = await runAttachmentCli(
      [
        "detach",
        ids.taskId,
        "attachment-1",
        "--expected-version",
        "2",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      missingProfile,
      database,
    );
    expect(profErr.exitCode).toBe(3);
    expect(JSON.parse(profErr.text).message).toBe(
      "Profile not found; run todo init --profile <name>",
    );

    const missingTask = makeMock({
      labelAttachment: () =>
        Promise.reject(
          new HttpRefusal(404, {
            _tag: "NotFound",
            exit_code: 3,
            exit_meaning: "not found or auth missing",
            code: "not_found",
            message: "Task not found",
            details: {
              profile: { id: ids.profile, name: "Work" },
              task_id: ids.taskId,
              recovery: "Run todo list",
            },
          }),
        ),
    });
    const taskErr = await runAttachmentCli(
      [
        "label-attachment",
        ids.taskId,
        "attachment-1",
        "--expected-version",
        "2",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      missingTask,
      database,
    );
    expect(taskErr.exitCode).toBe(3);
    expect(JSON.parse(taskErr.text).message).toContain(
      `Task not found in Profile Work (${ids.profile}).`,
    );
    expect(missingAttachment.signOuts).toBe(1);
    expect(missingProfile.signOuts).toBe(1);
    expect(missingTask.signOuts).toBe(1);
  });
});

it("runs `label-attachment` setting or clearing label and matching text vs JSON output", async () => {
  await withSession(async (_root, database) => {
    const mock = makeMock({});
    const clearMd = await runAttachmentCli(
      [
        "label-attachment",
        ids.taskId,
        "attachment-1",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
      ],
      mock,
      database,
    );
    expect(clearMd.exitCode).toBe(0);
    expect(clearMd.text).toBe("Attachment label updated");
    expect(mock.calls[1]?.input).toEqual({
      params: { profile: ids.profile, task: ids.taskId },
      payload: {
        from_version: 2,
        attachment_id: "attachment-1",
        label: null,
      },
    });

    const setJson = await runAttachmentCli(
      [
        "label-attachment",
        ids.taskId,
        "attachment-1",
        "--label",
        "jira",
        "--expected-version",
        "2",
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
    expect(setJson.exitCode).toBe(0);
    expect(mock.calls[2]?.input).toEqual({
      params: { profile: ids.profile, task: ids.taskId },
      payload: {
        from_version: 2,
        attachment_id: "attachment-1",
        label: "jira",
      },
    });
    expect(JSON.parse(setJson.text).operation_position).toEqual({
      generation: "gen-att",
      seq: 15,
    });
    expect(mock.signOuts).toBe(2);
  });
});

it("runs `attach-many` with body.dry_run OR-ing, not_found row rewrite, and 4 > 2 PrintedFailure exits", async () => {
  await withSession(async (root, database) => {
    const file = join(root, "batch.json");
    writeFileSync(
      file,
      JSON.stringify({
        items: [
          {
            task_id: ids.taskId,
            from_version: 2,
            attachments: [{ kind: "link", url: "https://example.test/spec" }],
          },
        ],
        dry_run: true,
      }),
    );
    const stdinText = JSON.stringify({
      items: [
        {
          task_id: ids.taskId,
          from_version: 2,
          attachments: [{ kind: "link", url: "https://example.test/stdin" }],
        },
      ],
    });
    let mode: "clean-dry" | "not-found" | "conflict" = "clean-dry";
    const mock = makeMock({
      attachMany: async (input) => {
        const { payload } = input as { payload: { dry_run?: boolean } };
        if (mode === "clean-dry")
          return decodeBatch({
            operation_position: { generation: "gen-b", seq: 4 },
            generated_at: "2030-11-24T00:00:00.000Z",
            dry_run: payload.dry_run ?? false,
            items: [
              {
                task_id: ids.taskId,
                from_version: 2,
                current_version: 2,
                outcome: "attached",
                attached: 1,
              },
            ],
            totals: { attached: 1, unchanged: 0, rejected: 0 },
          });
        if (mode === "not-found")
          return decodeBatch({
            operation_position: { generation: "gen-b", seq: 5 },
            generated_at: "2030-11-24T00:00:00.000Z",
            dry_run: false,
            items: [
              {
                task_id: ids.blockerId,
                from_version: 1,
                current_version: 3,
                outcome: "rejected",
                attached: 0,
                error: {
                  exit_code: 3,
                  exit_meaning: "not found or auth missing",
                  code: "not_found",
                  message: "server not found",
                  details: {
                    current_version: 3,
                    profile: { id: ids.profile, name: "Work" },
                    task_id: ids.blockerId,
                  },
                },
              },
            ],
            totals: { attached: 0, unchanged: 0, rejected: 1 },
          });
        return decodeBatch({
          operation_position: { generation: "gen-b", seq: 6 },
          generated_at: "2030-11-24T00:00:00.000Z",
          dry_run: false,
          items: [
            {
              task_id: ids.blockerId,
              from_version: 1,
              current_version: null,
              outcome: "rejected",
              attached: 0,
              error: {
                exit_code: 3,
                exit_meaning: "not found or auth missing",
                code: "not_found",
                message: "server not found",
              },
            },
            {
              task_id: ids.taskId,
              from_version: 1,
              current_version: 4,
              outcome: "rejected",
              attached: 0,
              error: {
                exit_code: 4,
                exit_meaning: "Conflict",
                code: "occ_conflict",
                message: "stale Version",
                details: { current_version: 4 },
              },
            },
          ],
          totals: { attached: 0, unchanged: 0, rejected: 2 },
        });
      },
    });

    // Body dry_run: true without --dry-run flag still forwards dry_run: true and omits operation_position.
    const dryRes = await runAttachmentCli(
      [
        "attach-many",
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
    expect(dryRes.exitCode).toBe(0);
    expect(dryRes.finals).toEqual([true]);
    expect(
      (mock.calls[0]?.input as { payload?: { dry_run: boolean } } | undefined)
        ?.payload?.dry_run,
    ).toBe(true);
    const dryParsed = JSON.parse(dryRes.text) as Record<string, unknown>;
    expect(dryParsed.dry_run).toBe(true);
    expect(dryParsed).not.toHaveProperty("operation_position");

    // Partial failure with only `not_found` row rewrites message/recovery and exits 2 (`4 > 2`).
    mode = "not-found";
    const nfRes = await runAttachmentCli(
      [
        "attach-many",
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
      () => stdinText,
    );
    expect(nfRes.exitCode).toBe(2);
    expect(nfRes.finals).toEqual([false]);
    const nfParsed = JSON.parse(nfRes.text) as {
      operation_position?: unknown;
      items: {
        error: {
          message: string;
          details: { current_version: number | null; recovery: string };
        };
      }[];
    };
    expect(nfParsed.operation_position).toEqual({
      generation: "gen-b",
      seq: 5,
    });
    expect(nfParsed.items[0]?.error.message).toContain(
      `Task not found in Profile Work (${ids.profile}).`,
    );
    expect(nfParsed.items[0]?.error.details.current_version).toBe(3);
    expect(nfParsed.items[0]?.error.details.recovery).toContain("todo lookup");

    // Mixed `occ_conflict` + `not_found` exits 4 with `final = false`.
    mode = "conflict";
    const occRes = await runAttachmentCli(
      [
        "attach-many",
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
      () => stdinText,
    );
    expect(occRes.exitCode).toBe(4);
    expect(occRes.finals).toEqual([false]);

    // Unreadable / excess property input fails with exit 2 and still signs out.
    const badRes = await runAttachmentCli(
      [
        "attach-many",
        join(root, "missing.json"),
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
    expect(badRes.exitCode).toBe(2);
    expect(JSON.parse(badRes.text).message).toContain(
      "Cannot read Attachment batch:",
    );
    expect(mock.signOuts).toBe(4);
  });
});

it("maps invalid URL, negative expected-version, 409 conflict, and 403 profile_scope refusals cleanly", async () => {
  await withSession(async (_root, database) => {
    const cleanMock = makeMock({});
    const badUrl = await runAttachmentCli(
      [
        "attach",
        ids.taskId,
        "http://",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      cleanMock,
      database,
    );
    expect(badUrl.exitCode).toBe(2);
    expect(JSON.parse(badUrl.text).code).toBe("invalid_args");

    const badVer = await runAttachmentCli(
      [
        "attach",
        ids.taskId,
        "notes.txt",
        "--expected-version",
        "-1",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      cleanMock,
      database,
    );
    expect(badVer.exitCode).toBe(2);
    expect(JSON.parse(badVer.text).code).toBe("invalid_args");

    const conflictMock = makeMock({
      attach: () =>
        Promise.reject(
          new HttpRefusal(409, {
            _tag: "Conflict",
            exit_code: 4,
            exit_meaning: "Conflict",
            latest: currentTask,
          }),
        ),
    });
    const occ = await runAttachmentCli(
      [
        "attach",
        ids.taskId,
        "notes.txt",
        "--expected-version",
        "1",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      conflictMock,
      database,
    );
    expect(occ.exitCode).toBe(4);
    expect(JSON.parse(occ.text)).toMatchObject({
      code: "occ_conflict",
      details: { current_version: 2 },
    });

    const scopeMock = makeMock({
      refuse: () =>
        new HttpRefusal(403, {
          _tag: "Forbidden",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
          code: "auth_required",
          message: "profile_scope",
        }),
    });
    const denied = await runAttachmentCli(
      [
        "attach",
        ids.taskId,
        "notes.txt",
        "--profile",
        "Work",
        "--credential-profile",
        "ops key",
        "--format",
        "json",
      ],
      scopeMock,
      database,
    );
    expect(denied.exitCode).toBe(3);
    expect(JSON.parse(denied.text).message).toBe(
      "Profile not found; run todo init --profile <name>",
    );
    expect(cleanMock.signOuts).toBe(2);
    expect(conflictMock.signOuts).toBe(1);
    expect(scopeMock.signOuts).toBe(1);
  });
});
