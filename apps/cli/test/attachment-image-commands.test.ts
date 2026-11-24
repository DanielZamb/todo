import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import { exitStatus, InvalidTask, NotFound, TaskWrite } from "@todo/contract";
import { Effect, Schema } from "effect";
import { Command } from "effect/cli";
import { withScratch } from "../../../harness/src/scratch.ts";
import {
  type AttachmentImageIo,
  attachmentImageCommands,
} from "../src/attachment-image-commands.ts";
import { ATTACHMENT_IMAGE_LIMIT } from "../src/attachment-image-shape.ts";
import { type CommandHost, cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure } from "../src/output.ts";
import { sessionFile } from "../src/session-files.ts";
import { cliTrace } from "../src/trace.ts";
import { attachments, taskFields, write } from "./projection-fixtures.ts";

const PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const PNG_BASE64 = Buffer.from(PNG_BYTES).toString("base64");

type RouteCall = {
  readonly route: string;
  readonly profile: string | null;
  readonly arg: unknown;
};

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
  readonly uploadAttachment?: (arg: unknown) => Promise<unknown>;
  readonly attachmentImage?: (arg: unknown) => Promise<unknown>;
}) {
  const calls: RouteCall[] = [];
  const api = {
    reads: {
      profiles: async (arg: unknown) => {
        calls.push({ route: "reads.profiles", profile: null, arg });
        return [{ id: "profile-1", name: "work" }];
      },
    },
    tasks: {
      show: async (arg: { params: { profile: string } }) => {
        calls.push({ route: "tasks.show", profile: arg.params.profile, arg });
        if (handlers.show) return handlers.show(arg);
        return write;
      },
      uploadAttachment: async (arg: { params: { profile: string } }) => {
        calls.push({
          route: "tasks.uploadAttachment",
          profile: arg.params.profile,
          arg,
        });
        if (handlers.uploadAttachment) return handlers.uploadAttachment(arg);
        return uploadedWrite;
      },
      attachmentImage: async (arg: { params: { profile: string } }) => {
        calls.push({
          route: "tasks.attachmentImage",
          profile: arg.params.profile,
          arg,
        });
        if (handlers.attachmentImage) return handlers.attachmentImage(arg);
        return { mime_type: "image/png", data: PNG_BASE64 };
      },
    },
  };
  const client = {
    setScope: ({ profile }: { profile: string | null }) => ({
      profile,
      request: async (
        fn: (api: unknown, profile: string | null) => Promise<unknown>,
      ) => fn(api, profile),
      patches: () => ({
        next: async () => ({
          done: false,
          value: {
            kind: "bootstrap",
            profile_id: "profile-1",
            snapshot: {
              profile_id: "profile-1",
              catalog: { projects: [], tags: [] },
              series: [],
            },
          },
        }),
        return: async () => ({ done: true, value: undefined }),
      }),
    }),
    signOut: () => {},
  };
  return { calls, client };
}

const uploadedWrite = Schema.decodeUnknownSync(TaskWrite)({
  ...taskFields,
  version: 4,
  attachments: [
    ...attachments,
    {
      id: "attachment-uploaded",
      name: "shot.png",
      label: "repro",
      added_at: "2030-11-24T12:00:00.000Z",
      kind: "image",
      path: "/tmp/managed-shot.png",
      byte_size: PNG_BYTES.length,
    },
  ],
  operation_position: { generation: "g-1", seq: 99 },
});

async function runCmd(
  argv: readonly string[],
  server: ReturnType<typeof makeServer>,
  io: AttachmentImageIo,
) {
  return withScratch("cli-att-img", async (root) => {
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
      Command.withSubcommands(attachmentImageCommands(host, io) as never),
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

it("uploads images inferring MIME, resolving Version automatically, and printing single-version JSON/md/table", async () => {
  const server = makeServer({});
  const io: AttachmentImageIo = {
    readBytes: () => PNG_BYTES,
    writeBytes: () => {},
  };
  const res = await runCmd(
    [
      "upload-attachment",
      taskFields.id,
      "./shot.png",
      "--name",
      "shot.png",
      "--label",
      "repro",
      "--format",
      "json",
    ],
    server,
    io,
  );
  expect(res.exitCode).toBe(0);
  const parsed = JSON.parse(res.text) as Record<string, unknown>;
  expect(Object.keys(parsed)).toEqual([
    "generated_at",
    "task",
    "operation_position",
  ]);
  const taskObj = parsed.task as Record<string, unknown>;
  expect(taskObj.version).toBe(4);
  expect(taskObj).not.toHaveProperty("row_version");
  expect(taskObj).not.toHaveProperty("entity_version");
  expect(server.calls.map((c) => c.route)).toEqual([
    "reads.profiles",
    "tasks.show",
    "tasks.uploadAttachment",
  ]);
  expect(server.calls[2]?.arg).toEqual({
    params: { profile: "profile-1", task: taskFields.id },
    payload: {
      from_version: 3,
      mime_type: "image/png",
      data: PNG_BASE64,
      name: "shot.png",
      label: "repro",
    },
  });

  const explicitRes = await runCmd(
    [
      "upload-attachment",
      taskFields.id,
      "./blob.dat",
      "--mime",
      "image/webp",
      "--expected-version",
      "3",
      "--format",
      "md",
    ],
    makeServer({}),
    io,
  );
  expect(explicitRes.exitCode).toBe(0);
  expect(explicitRes.text).toContain("# Task");
  expect(explicitRes.text).toContain("## Attachments");

  const tableRes = await runCmd(
    [
      "upload-attachment",
      taskFields.id,
      "./photo.jpeg",
      "--expected-version",
      "3",
      "--format",
      "table",
    ],
    makeServer({}),
    io,
  );
  expect(tableRes.exitCode).toBe(0);
  expect(tableRes.text).toContain("Prepare launch notes");
});

it("refuses invalid upload-attachment inputs locally before touching the server", async () => {
  const server = makeServer({});
  const cases: readonly {
    readonly argv: readonly string[];
    readonly io: AttachmentImageIo;
    readonly match: string;
  }[] = [
    {
      argv: [
        "upload-attachment",
        taskFields.id,
        "./missing.png",
        "--format",
        "json",
      ],
      io: {
        readBytes: () => {
          throw new Error("ENOENT");
        },
        writeBytes: () => {},
      },
      match: "Cannot read image file",
    },
    {
      argv: [
        "upload-attachment",
        taskFields.id,
        "./notes.txt",
        "--format",
        "json",
      ],
      io: { readBytes: () => PNG_BYTES, writeBytes: () => {} },
      match: "Cannot infer image MIME type",
    },
    {
      argv: [
        "upload-attachment",
        taskFields.id,
        "./shot.svg",
        "--mime",
        "image/svg+xml",
        "--format",
        "json",
      ],
      io: { readBytes: () => PNG_BYTES, writeBytes: () => {} },
      match: "Unsupported image MIME type",
    },
    {
      argv: [
        "upload-attachment",
        taskFields.id,
        "./empty.png",
        "--format",
        "json",
      ],
      io: { readBytes: () => new Uint8Array(0), writeBytes: () => {} },
      match: "Image file must not be empty",
    },
    {
      argv: [
        "upload-attachment",
        taskFields.id,
        "./huge.png",
        "--format",
        "json",
      ],
      io: {
        readBytes: () => new Uint8Array(ATTACHMENT_IMAGE_LIMIT + 1),
        writeBytes: () => {},
      },
      match: "20 MiB upload limit",
    },
    {
      argv: [
        "upload-attachment",
        taskFields.id,
        "./shot.png",
        "--name",
        "",
        "--format",
        "json",
      ],
      io: { readBytes: () => PNG_BYTES, writeBytes: () => {} },
      match: "--name must be 1 to 200 characters",
    },
    {
      argv: [
        "upload-attachment",
        taskFields.id,
        "./shot.png",
        "--label",
        "",
        "--format",
        "json",
      ],
      io: { readBytes: () => PNG_BYTES, writeBytes: () => {} },
      match: "--label must be 1 to 200 characters",
    },
    {
      argv: [
        "upload-attachment",
        taskFields.id,
        "./shot.png",
        "--expected-version",
        "-1",
        "--format",
        "json",
      ],
      io: { readBytes: () => PNG_BYTES, writeBytes: () => {} },
      match: "--expected-version must be a positive integer",
    },
    {
      argv: [
        "upload-attachment",
        taskFields.id,
        "./shot.png",
        "--expected-version",
        "0",
        "--format",
        "json",
      ],
      io: { readBytes: () => PNG_BYTES, writeBytes: () => {} },
      match: "--expected-version must be a positive integer",
    },
  ];
  for (const entry of cases) {
    const res = await runCmd(entry.argv, server, entry.io);
    expect(res.exitCode, entry.match).toBe(2);
    expect(res.text).toContain(entry.match);
    expect(server.calls).toEqual([]);
  }
});

it("maps upload-attachment server refusals (409 conflict, 422 validation/input, 404 task vs profile, 403 scope)", async () => {
  const io: AttachmentImageIo = {
    readBytes: () => PNG_BYTES,
    writeBytes: () => {},
  };

  const conflictServer = makeServer({
    uploadAttachment: async () => {
      throw new HttpRefusal(409, {
        _tag: "Conflict",
        ...exitStatus(4),
        latest: write,
      });
    },
  });
  const conflict = await runCmd(
    [
      "upload-attachment",
      taskFields.id,
      "./shot.png",
      "--expected-version",
      "1",
      "--format",
      "json",
    ],
    conflictServer,
    io,
  );
  expect(conflict.exitCode).toBe(4);
  expect(JSON.parse(conflict.text)).toMatchObject({
    code: "occ_conflict",
    details: { current_version: 3 },
  });

  const rejectedImageServer = makeServer({
    uploadAttachment: async () => {
      throw new HttpRefusal(422, new InvalidTask({ message: "validation" }));
    },
  });
  const rejected = await runCmd(
    [
      "upload-attachment",
      taskFields.id,
      "./shot.png",
      "--expected-version",
      "3",
      "--format",
      "json",
    ],
    rejectedImageServer,
    io,
  );
  expect(rejected.exitCode).toBe(2);
  expect(rejected.text).toContain("matches its MIME type");

  const badInputServer = makeServer({
    uploadAttachment: async () => {
      throw new HttpRefusal(422, {
        _tag: "InvalidTask",
        message: "label too long",
        ...exitStatus(2),
      });
    },
  });
  const badInput = await runCmd(
    [
      "upload-attachment",
      taskFields.id,
      "./shot.png",
      "--expected-version",
      "3",
      "--format",
      "json",
    ],
    badInputServer,
    io,
  );
  expect(badInput.exitCode).toBe(2);
  expect(badInput.text).toContain("label too long");

  const missingTaskServer = makeServer({
    uploadAttachment: async () => {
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
  const missingTask = await runCmd(
    [
      "upload-attachment",
      taskFields.id,
      "./shot.png",
      "--expected-version",
      "3",
      "--format",
      "json",
    ],
    missingTaskServer,
    io,
  );
  expect(missingTask.exitCode).toBe(3);
  expect(missingTask.text).toContain("Task not found in Profile work");

  const absentProfileServer = makeServer({
    uploadAttachment: async () => {
      throw new HttpRefusal(
        404,
        new NotFound({ message: "Task not found", ...exitStatus(3) }),
      );
    },
  });
  const absentProfile = await runCmd(
    [
      "upload-attachment",
      taskFields.id,
      "./shot.png",
      "--expected-version",
      "3",
      "--format",
      "json",
    ],
    absentProfileServer,
    io,
  );
  expect(absentProfile.exitCode).toBe(3);
  expect(absentProfile.text).toContain("Profile not found");

  const scopeServer = makeServer({
    uploadAttachment: async () => {
      throw profileScopeForbidden();
    },
  });
  const scoped = await runCmd(
    [
      "upload-attachment",
      taskFields.id,
      "./shot.png",
      "--expected-version",
      "3",
      "--format",
      "json",
    ],
    scopeServer,
    io,
  );
  expect(scoped.exitCode).toBe(3);
  expect(scoped.text).toContain("Profile not found");
});

it("downloads attachment-image to stdout or --output, and handles invalid encodings and 404 disambiguation", async () => {
  const written: { path: string; bytes: Uint8Array }[] = [];
  const io: AttachmentImageIo = {
    readBytes: () => PNG_BYTES,
    writeBytes: (path, bytes) => {
      written.push({ path, bytes });
    },
  };

  const jsonStdout = await runCmd(
    ["attachment-image", taskFields.id, "att-img-1", "--format", "json"],
    makeServer({}),
    io,
  );
  expect(jsonStdout.exitCode).toBe(0);
  expect(JSON.parse(jsonStdout.text)).toMatchObject({
    mime_type: "image/png",
    data: PNG_BASE64,
  });
  expect(written).toEqual([]);

  const saved = await runCmd(
    [
      "attachment-image",
      taskFields.id,
      "att-img-1",
      "--output",
      "./out.png",
      "--format",
      "json",
    ],
    makeServer({}),
    io,
  );
  expect(saved.exitCode).toBe(0);
  expect(JSON.parse(saved.text)).toMatchObject({
    mime_type: "image/png",
    path: "./out.png",
    byte_size: PNG_BYTES.length,
  });
  expect(written).toEqual([
    { path: "./out.png", bytes: Buffer.from(PNG_BYTES) },
  ]);

  const mdSaved = await runCmd(
    [
      "attachment-image",
      taskFields.id,
      "att-img-1",
      "--output",
      "./out.png",
      "--format",
      "md",
    ],
    makeServer({}),
    io,
  );
  expect(mdSaved.exitCode).toBe(0);
  expect(mdSaved.text).toContain("# Attachment Image");
  expect(mdSaved.text).toContain("./out.png");

  const emptyOutputServer = makeServer({});
  const emptyOut = await runCmd(
    [
      "attachment-image",
      taskFields.id,
      "att-img-1",
      "--output",
      "",
      "--format",
      "json",
    ],
    emptyOutputServer,
    io,
  );
  expect(emptyOut.exitCode).toBe(2);
  expect(emptyOut.text).toContain("--output must not be empty");
  expect(emptyOutputServer.calls).toEqual([]);

  written.length = 0;
  const badBase64Server = makeServer({
    attachmentImage: async () => ({
      mime_type: "image/png",
      data: "not!base64",
    }),
  });
  const badBase64 = await runCmd(
    [
      "attachment-image",
      taskFields.id,
      "att-img-1",
      "--output",
      "./should-not-exist.png",
      "--format",
      "json",
    ],
    badBase64Server,
    io,
  );
  expect(badBase64.exitCode).toBe(1);
  expect(badBase64.text).toContain("invalid_response");
  expect(written).toEqual([]);

  const missingManagedServer = makeServer({
    attachmentImage: async () => {
      throw new HttpRefusal(
        404,
        new NotFound({ message: "Managed image not found", ...exitStatus(3) }),
      );
    },
  });
  const missingManaged = await runCmd(
    ["attachment-image", taskFields.id, "att-img-1", "--format", "json"],
    missingManagedServer,
    io,
  );
  expect(missingManaged.exitCode).toBe(3);
  expect(missingManaged.text).toContain("Managed image not found");
  expect(missingManaged.text).not.toContain("Profile not found");

  const writeErrorIo: AttachmentImageIo = {
    readBytes: () => PNG_BYTES,
    writeBytes: () => {
      throw new Error("EACCES");
    },
  };
  const writeFailed = await runCmd(
    [
      "attachment-image",
      taskFields.id,
      "att-img-1",
      "--output",
      "/readonly/out.png",
      "--format",
      "json",
    ],
    makeServer({}),
    writeErrorIo,
  );
  expect(writeFailed.exitCode).toBe(2);
  expect(writeFailed.text).toContain("Cannot write image file");

  const tableStdout = await runCmd(
    ["attachment-image", taskFields.id, "att-img-1", "--format", "table"],
    makeServer({}),
    io,
  );
  expect(tableStdout.exitCode).toBe(0);
  expect(tableStdout.text).toBe(
    `MIME_TYPE\tBYTE_SIZE\tDATA\nimage/png\t${PNG_BYTES.length}\t${PNG_BASE64}\n`,
  );

  const tableSaved = await runCmd(
    [
      "attachment-image",
      taskFields.id,
      "att-img-1",
      "--output",
      "./out.png",
      "--format",
      "table",
    ],
    makeServer({}),
    io,
  );
  expect(tableSaved.exitCode).toBe(0);
  expect(tableSaved.text).toBe(
    `MIME_TYPE\tBYTE_SIZE\tPATH\nimage/png\t${PNG_BYTES.length}\t./out.png\n`,
  );

  const emptyPayload = await runCmd(
    ["attachment-image", taskFields.id, "att-img-1", "--format", "json"],
    makeServer({
      attachmentImage: async () => ({ mime_type: "image/png", data: "" }),
    }),
    io,
  );
  expect(emptyPayload.exitCode).toBe(1);
  expect(emptyPayload.text).toContain("invalid_response");

  const missingAtt = await runCmd(
    ["attachment-image", taskFields.id, "att-img-1", "--format", "json"],
    makeServer({
      attachmentImage: async () => {
        throw new HttpRefusal(
          404,
          new NotFound({
            message: "Attachment not found; read the Task",
            ...exitStatus(3),
          }),
        );
      },
    }),
    io,
  );
  expect(missingAtt.exitCode).toBe(3);
  expect(missingAtt.text).toContain("Attachment not found");

  const missingTaskImg = await runCmd(
    ["attachment-image", taskFields.id, "att-img-1", "--format", "json"],
    makeServer({
      attachmentImage: async () => {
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
    }),
    io,
  );
  expect(missingTaskImg.exitCode).toBe(3);
  expect(missingTaskImg.text).toContain("Task not found in Profile work");

  const absentProfileImg = await runCmd(
    ["attachment-image", taskFields.id, "att-img-1", "--format", "json"],
    makeServer({
      attachmentImage: async () => {
        throw new HttpRefusal(
          404,
          new NotFound({ message: "Task not found", ...exitStatus(3) }),
        );
      },
    }),
    io,
  );
  expect(absentProfileImg.exitCode).toBe(3);
  expect(absentProfileImg.text).toContain("Profile not found");

  const scopeImg = await runCmd(
    ["attachment-image", taskFields.id, "att-img-1", "--format", "json"],
    makeServer({
      attachmentImage: async () => {
        throw profileScopeForbidden();
      },
    }),
    io,
  );
  expect(scopeImg.exitCode).toBe(3);
  expect(scopeImg.text).toContain("Profile not found");
});
