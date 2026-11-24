import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { AttachManyReport, TaskWrite } from "@todo/contract";
import { Schema } from "effect";
import { afterAll, expect, it, vi } from "vitest";
import { withScratch } from "../../../harness/src/scratch.ts";
import {
  AttachManyInputSchema,
  AttachManyReport15,
  AttachmentCommandResponse15,
  attachManyReport15,
  attachmentCommandResponse,
  attachmentLocation,
  attachmentStatus,
  parseAttachManyText,
  renderAttachMany,
} from "../src/attachment-shape.ts";
import { mapStructs } from "../src/freeze-shape.ts";
import { CliFailure } from "../src/output.ts";
import { schemaOutput } from "../src/reference.ts";
import { extra, objectCount, withExtras } from "./extras.ts";
import { attachments, ids, taskFields } from "./projection-fixtures.ts";

// P2 26b557b0: candidate 15 projection, schema freezing, input validation, and Ledger `version` parity
// for `attach`, `detach`, `label-attachment`, and `attach-many`.

vi.useFakeTimers();
vi.setSystemTime(new Date("2030-11-24T00:00:00.000Z"));
afterAll(() => vi.useRealTimers());

const added = "zz_added";
const grow = <S extends Schema.Constraint>(schema: S) =>
  mapStructs(schema, (fields) => ({
    ...fields,
    [added]: Schema.optionalKey(Schema.String),
  }));
const encoded = (schema: Schema.Constraint, value: unknown) =>
  JSON.stringify(Schema.encodeSync(schema as never)(value as never));

const decodeTaskWrite = Schema.decodeUnknownSync(TaskWrite);
const decodeAttachMany = Schema.decodeUnknownSync(AttachManyReport);

const sampleWrite = decodeTaskWrite({
  ...taskFields,
  attachments,
  operation_position: { generation: "gen-1", seq: 7 },
});

const sampleBatch = decodeAttachMany({
  operation_position: { generation: "gen-1", seq: 9 },
  generated_at: "2030-11-24T00:00:00.000Z",
  dry_run: false,
  items: [
    {
      task_id: ids.taskId,
      from_version: 1,
      current_version: 2,
      outcome: "attached",
      attached: 2,
    },
    {
      task_id: ids.blockerId,
      from_version: 1,
      current_version: 1,
      outcome: "unchanged",
      attached: 0,
    },
    {
      task_id: null,
      from_version: null,
      current_version: null,
      outcome: "rejected",
      attached: 0,
      error: {
        exit_code: 2,
        exit_meaning: "validation or usage",
        code: "invalid_args",
        message: "Invalid Attachment input.",
      },
    },
    {
      task_id: ids.dependentId,
      from_version: 1,
      current_version: null,
      outcome: "rejected",
      attached: 0,
      error: {
        exit_code: 3,
        exit_meaning: "not found or auth missing",
        code: "not_found",
        message: "Task not found in Profile Work (profile-1).",
        details: {
          current_version: null,
          profile: { id: ids.profile, name: "Work" },
          task_id: ids.dependentId,
          recovery: "Run todo list --profile profile-1",
        },
      },
    },
  ],
  totals: { attached: 1, unchanged: 1, rejected: 1 },
});

it("freezes AttachmentCommandResponse15 with Ledger version (no row_version) and dry-run operation_position rules", () => {
  const live = attachmentCommandResponse(sampleWrite, false);
  expect(Object.keys(live)).toEqual([
    "generated_at",
    "dry_run",
    "task",
    "operation_position",
  ]);
  expect(Object.keys(live.task)).toEqual(["id", "version", "attachments"]);
  expect(live.task.version).toBe(sampleWrite.version);
  expect(live.operation_position).toEqual({ generation: "gen-1", seq: 7 });

  const preview = attachmentCommandResponse(sampleWrite, true);
  expect(Object.keys(preview)).toEqual(["generated_at", "dry_run", "task"]);
  expect(preview.operation_position).toBeUndefined();

  const wire = encoded(AttachmentCommandResponse15, withExtras(live));
  expect(wire).not.toContain(extra);
  expect(JSON.parse(wire).task).not.toHaveProperty("row_version");
  expect(objectCount(sampleWrite)).toBeGreaterThan(3);
});

it("freezes AttachManyReport15 and drops unexpected contract/wire fields", () => {
  const grown = attachManyReport15(grow(AttachManyReport));
  const json = encoded(grown, withExtras(sampleBatch));
  expect(json).not.toContain(extra);
  expect(json).not.toContain(added);
  const parsed = JSON.parse(json) as Record<string, unknown>;
  expect(Object.keys(parsed)).toEqual([
    "operation_position",
    "generated_at",
    "dry_run",
    "items",
    "totals",
  ]);

  const inputDoc = schemaOutput("attach-many-input", false) as Record<
    string,
    unknown
  >;
  const { generated_at: _stamp, ...rest } = inputDoc;
  expect(createHash("sha256").update(JSON.stringify(rest)).digest("hex")).toBe(
    "618cb7ae96b94d2e561725e74e5f5b636230ccad9a4e8a9e3a194f4aa6156abc",
  );
  expect(Schema.is(AttachManyInputSchema)).toBeTypeOf("function");
});

it("checks real file existence and keeps link exists null", async () => {
  await withScratch("p2-att-status", async (root) => {
    const present = join(root, "doc.md");
    writeFileSync(present, "# hi\n");
    const list = Schema.decodeUnknownSync(TaskWrite)({
      ...taskFields,
      attachments: [
        {
          id: "att-present",
          name: "doc.md",
          added_at: "2030-11-24T00:00:00.000Z",
          kind: "file",
          path: present,
        },
        {
          id: "att-missing",
          added_at: "2030-11-24T00:00:00.000Z",
          kind: "image",
          path: join(root, "gone.png"),
          byte_size: 128,
        },
        {
          id: "att-link",
          added_at: "2030-11-24T00:00:00.000Z",
          kind: "link",
          url: "https://example.test/item",
        },
      ],
    });
    expect(
      attachmentStatus(list.attachments ?? []).map((item) => ({
        id: item.id,
        exists: item.exists,
      })),
    ).toEqual([
      { id: "att-present", exists: true },
      { id: "att-missing", exists: false },
      { id: "att-link", exists: null },
    ]);
  });
});

it("classifies file vs image paths and enforces URI host and control checks", () => {
  expect(attachmentLocation("notes/draft.md")).toEqual({
    kind: "file",
    path: resolve("notes/draft.md"),
  });
  for (const ext of [".png", ".JPG", ".jpeg", ".gif", ".webp"]) {
    expect(attachmentLocation(`shots/shot${ext}`)).toEqual({
      kind: "image",
      path: resolve(`shots/shot${ext}`),
    });
  }
  expect(attachmentLocation("https://example.test/spec?a=1")).toEqual({
    kind: "link",
    url: "https://example.test/spec?a=1",
  });
  expect(attachmentLocation("obsidian://open?vault=work")).toEqual({
    kind: "link",
    url: "obsidian://open?vault=work",
  });
  for (const bad of [
    "http://",
    "http://:80/a",
    "https://",
    "https://example.test/\nbad",
    "https://example.test/has space",
  ]) {
    let caught: unknown;
    try {
      attachmentLocation(bad);
    } catch (error) {
      caught = error;
    }
    expect(caught, bad).toBeInstanceOf(CliFailure);
    expect((caught as CliFailure).exitCode, bad).toBe(2);
    expect((caught as CliFailure).code, bad).toBe("invalid_args");
  }
});

it("enforces onExcessProperty error for attach-many input and omits operation_position on dry_run", () => {
  const valid = parseAttachManyText(
    JSON.stringify({
      items: [
        {
          task_id: ids.taskId,
          from_version: 1,
          attachments: [{ kind: "link", url: "https://example.test/1" }],
        },
      ],
      dry_run: true,
    }),
  );
  expect(valid.dry_run).toBe(true);

  for (const bad of ["{not json", JSON.stringify({ items: [], extra: 1 })]) {
    let caught: unknown;
    try {
      parseAttachManyText(bad);
    } catch (error) {
      caught = error;
    }
    expect(caught, bad).toBeInstanceOf(CliFailure);
    expect((caught as CliFailure).exitCode, bad).toBe(2);
  }

  const liveJson = JSON.parse(renderAttachMany(sampleBatch, "json"));
  expect(liveJson.operation_position).toEqual({ generation: "gen-1", seq: 9 });

  const dryJson = JSON.parse(
    renderAttachMany({ ...sampleBatch, dry_run: true }, "json"),
  );
  expect(dryJson.dry_run).toBe(true);
  expect(dryJson).not.toHaveProperty("operation_position");

  const dryText = renderAttachMany({ ...sampleBatch, dry_run: true }, "md");
  expect(dryText).toBe(
    `${[
      "Dry run",
      `${ids.taskId}\tattached\t2`,
      `${ids.blockerId}\tunchanged\t0`,
      "?\trejected\tInvalid Attachment input.\nerror 2 - validation or usage",
      `${ids.dependentId}\trejected\tTask not found in Profile Work (profile-1).\nerror 3 - not found or auth missing`,
    ].join("\n")}\n`,
  );
  expect(encoded(AttachManyReport15, sampleBatch)).not.toContain("zz_");
});
