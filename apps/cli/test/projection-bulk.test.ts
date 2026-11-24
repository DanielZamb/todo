import { createHash } from "node:crypto";
import { BatchEditReport, ImportReport } from "@todo/contract";
import { Schema } from "effect";
import { expect, it } from "vitest";
import {
  BatchEditReport15,
  batchEditReport15,
  ImportReport15,
  importReport15,
  parseBatchEditText,
  parseImportText,
  renderBatchEdit,
  renderImport,
} from "../src/bulk-shape.ts";
import { mapStructs } from "../src/freeze-shape.ts";
import { schemaOutput } from "../src/reference.ts";
import { extra, objectCount, withExtras } from "./extras.ts";
import { attachments, ids, taskFields } from "./projection-fixtures.ts";

// P2 6f5e8cc3: candidate 15 projection, schema freezing, input parsing, and rendering parity for `batch-edit` and
// `import` (`d9a9ef9a:packages/domain/src/batch-edit.ts`, `packages/domain/src/import.ts`, `apps/cli/src/import.ts`).

const added = "zz_added";
const grow = <S extends Schema.Constraint>(schema: S) =>
  mapStructs(schema, (fields) => ({
    ...fields,
    [added]: Schema.optionalKey(Schema.String),
  }));
const encoded = (schema: Schema.Constraint, value: unknown) =>
  JSON.stringify(Schema.encodeSync(schema as never)(value as never));

const decodeBatch = Schema.decodeUnknownSync(BatchEditReport);
const decodeImport = Schema.decodeUnknownSync(ImportReport);

const sampleBatch = decodeBatch({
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

const sampleImport = decodeImport({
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
      task_id: ids.blockerId,
      from_version: 2,
      changed_fields: [],
      error: {
        exit_code: 2,
        exit_meaning: "validation or usage",
        code: "blocked",
        message: "A Task that is blocked cannot be started.",
        details: {
          current_version: 2,
          dependency_error: {
            generated_at: "2030-01-01T00:00:00.000Z",
            code: "blocked",
            message: "A Task that is blocked cannot be started.",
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

it("pins candidate 15 field order and drops extra keys at every depth of grown BatchEditReport and ImportReport", () => {
  expect(objectCount(sampleBatch)).toBe(8);
  expect(objectCount(sampleImport)).toBe(18);

  const grownBatch = grow(BatchEditReport);
  expect(encoded(grownBatch, withExtras(sampleBatch, added))).toContain(added);
  expect(
    encoded(batchEditReport15(grownBatch), withExtras(sampleBatch, added)),
  ).toBe(encoded(BatchEditReport15, sampleBatch));
  expect(renderBatchEdit(withExtras(sampleBatch), "json")).toBe(
    renderBatchEdit(sampleBatch, "json"),
  );
  expect(renderBatchEdit(withExtras(sampleBatch), "json")).not.toContain(extra);

  const grownImport = grow(ImportReport);
  expect(encoded(grownImport, withExtras(sampleImport, added))).toContain(
    added,
  );
  expect(
    encoded(importReport15(grownImport), withExtras(sampleImport, added)),
  ).toBe(encoded(ImportReport15, sampleImport));
  expect(renderImport(withExtras(sampleImport), "json")).toBe(
    renderImport(sampleImport, "json"),
  );
  expect(renderImport(withExtras(sampleImport), "json")).not.toContain(extra);

  const batchJson = JSON.parse(renderBatchEdit(sampleBatch, "json"));
  expect(Object.keys(batchJson)).toEqual([
    "operation_position",
    "generated_at",
    "dry_run",
    "items",
    "totals",
  ]);
  expect(Object.keys(batchJson.items[1].error)).toEqual([
    "exit_code",
    "exit_meaning",
    "generated_at",
    "code",
    "message",
    "details",
  ]);
  expect(Object.keys(batchJson.items[1].error.details)).toEqual([
    "current_version",
    "profile",
    "task_id",
    "recovery",
  ]);

  const importJson = JSON.parse(renderImport(sampleImport, "json"));
  expect(Object.keys(importJson)).toEqual([
    "operation_position",
    "generated_at",
    "dry_run",
    "items",
    "totals",
  ]);
  expect(Object.keys(importJson.items[1])).toEqual([
    "external_id",
    "outcome",
    "task_id",
    "from_version",
    "changed_fields",
    "error",
  ]);
  expect(Object.keys(importJson.items[1].error.details)).toEqual([
    "current_version",
    "dependency_error",
    "profile",
    "task_id",
    "recovery",
  ]);
});

it("omits operation_position on dry-run JSON and matches candidate 15 text outputs", () => {
  const dryBatch = decodeBatch({ ...sampleBatch, dry_run: true });
  const dryBatchJson = JSON.parse(renderBatchEdit(dryBatch, "json"));
  expect(dryBatchJson.operation_position).toBeUndefined();
  expect(renderBatchEdit(dryBatch, "md")).toBe(
    `Dry run\n${ids.taskId}\tupdated\tVersion 2\n${ids.blockerId}\trejected\tTask not found in Profile Work (profile-1).\nerror 3 - not found or auth missing\n`,
  );
  expect(renderBatchEdit(sampleBatch, "table")).toBe(
    `${ids.taskId}\tupdated\tVersion 2\n${ids.blockerId}\trejected\tTask not found in Profile Work (profile-1).\nerror 3 - not found or auth missing\n`,
  );

  const dryImport = decodeImport({ ...sampleImport, dry_run: true });
  const dryImportJson = JSON.parse(renderImport(dryImport, "json"));
  expect(dryImportJson.operation_position).toBeUndefined();
  expect(renderImport(dryImport, "md")).toBe(
    "# Import preview\n\nCreated 1, updated 0, unchanged 0, rejected 1\n\nEXTERNAL ID\tOUTCOME\tCHANGED FIELDS\next-1\tcreated\ttitle, priority\next-2\trejected\t\tA Task that is blocked cannot be started.\nerror 2 - validation or usage\n",
  );
  expect(renderImport(sampleImport, "table")).toBe(
    "Created 1, updated 0, unchanged 0, rejected 1\n\nEXTERNAL ID\tOUTCOME\tCHANGED FIELDS\next-1\tcreated\ttitle, priority\next-2\trejected\t\tA Task that is blocked cannot be started.\nerror 2 - validation or usage\n",
  );
});

it("parses batch-edit strictly and parses both JSON arrays and NDJSON imports", () => {
  expect(
    parseBatchEditText(
      JSON.stringify({
        items: [{ task_id: ids.taskId, from_version: 1 }],
        changes: { priority: "P1" },
      }),
    ),
  ).toEqual({
    items: [{ task_id: ids.taskId, from_version: 1 }],
    changes: { priority: "P1" },
  });

  for (const bad of [
    {
      items: [{ task_id: ids.taskId, from_version: 1 }],
      changes: {},
    },
    {
      items: [{ task_id: ids.taskId, from_version: 1 }],
      changes: { priority: "P1", title: "Two fields" },
    },
    {
      items: [{ task_id: ids.taskId, from_version: 1 }],
      changes: { priority: "P1" },
      extra: true,
    },
    {
      items: [
        { task_id: ids.taskId, from_version: 1 },
        { task_id: ids.taskId, from_version: 1 },
      ],
      changes: { priority: "P1" },
    },
    { items: [], changes: { priority: "P1" } },
  ])
    expect(() => parseBatchEditText(JSON.stringify(bad))).toThrow();

  expect(parseImportText('[{"external_id":"a","title":"One"}]')).toEqual([
    { external_id: "a", title: "One" },
  ]);
  expect(
    parseImportText(
      '{"external_id":"a","title":"One"}\r\n\r\n{"external_id":"b","title":"Two"}\r\n',
    ),
  ).toEqual([
    { external_id: "a", title: "One" },
    { external_id: "b", title: "Two" },
  ]);
  expect(() => parseImportText("   \n  ")).toThrow(
    "Import file is empty. Supply a JSON array or NDJSON Tasks.",
  );
});

it("pins candidate 15 input schema digests and batch-edit-input minProperties", () => {
  const hash = (name: string) => {
    const doc = schemaOutput(name, false) as Record<string, unknown>;
    const { generated_at: _stamp, ...rest } = doc;
    return createHash("sha256").update(JSON.stringify(rest)).digest("hex");
  };
  expect(hash("batch-edit-input")).toBe(
    "649fdc341761865f6d8259816f7c7a89822bb3ea215330cd50fe3aed86ac3225",
  );
  expect(hash("import-item")).toBe(
    "570f745a48e37ea4f529fb011be9bc8c175024b5054f51a2ff13e9de36b5a08c",
  );
  const batchInput = schemaOutput("batch-edit-input", false) as unknown as {
    readonly properties: {
      readonly changes: { readonly minProperties: number };
    };
  };
  expect(batchInput.properties.changes.minProperties).toBe(1);
});
