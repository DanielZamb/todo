import {
  BatchEditReport,
  BatchEditRequest,
  ImportReport,
  type ImportRequest,
} from "@todo/contract";
import { Schema } from "effect";
import { detailKeys } from "./error-shape.ts";
import {
  type BatchEditItemField,
  COMPACT_BATCH_EDIT_FIELDS,
  COMPACT_IMPORT_FIELDS,
  type FieldOutputOptions,
  type ImportItemField,
  printSelectedJson,
  renderProjectedListMarkdown,
  renderProjectedTable,
} from "./field-selection.ts";
import { freezeShape } from "./freeze-shape.ts";
import { type Format, printJson } from "./output.ts";
import { pickInOrder } from "./output-shapes.ts";

// Candidate 15's `batch-edit` and `import` response shapes, input parsers, formatters, and guides (`d9a9ef9a:
// packages/domain/src/batch-edit.ts`, `packages/domain/src/import.ts`, `apps/cli/src/import.ts`,
// `apps/cli/src/main.ts:1263-1275`, and `apps/cli/src/help.ts:150-161, 344-362`). Every report struct is frozen
// to candidate 15's key lists in its order so any server contract addition is stripped before printing.

/** Candidate 15's key lists for `BatchEditReport`, `ImportReport`, and nested row errors, in order. */
// biome-ignore format: one key list per line
export const bulkKeys: readonly (readonly string[])[] = [
  ["operation_position", "generated_at", "dry_run", "items", "totals"],
  ["updated", "rejected"],
  ["created", "updated", "unchanged", "rejected"],
  ["task_id", "from_version", "current_version", "outcome", "error"],
  ["task_id", "from_version", "current_version", "outcome"],
  ["exit_code", "exit_meaning", "generated_at", "code", "message", "details"],
  ["current_version", "profile", "task_id", "recovery"],
  ["external_id", "outcome", "task_id", "from_version", "changed_fields", "error"],
  ["external_id", "outcome", "task_id", "from_version", "changed_fields"],
  ["exit_code", "exit_meaning", "code", "message", "details"],
  ["current_version", "dependency_error", "profile", "task_id", "recovery"],
  ["generated_at", "message", "exit_code", "exit_meaning", "code", "details"],
  ...detailKeys,
];

export const batchEditReport15 = <S extends Schema.Constraint>(source: S): S =>
  freezeShape(source, bulkKeys);

export const importReport15 = <S extends Schema.Constraint>(source: S): S =>
  freezeShape(source, bulkKeys);

export const BatchEditReport15 = batchEditReport15(BatchEditReport);
export const ImportReport15 = importReport15(ImportReport);

const decodeBatchEdit = Schema.decodeUnknownSync(BatchEditRequest, {
  onExcessProperty: "error",
});
const decodeJsonArray = Schema.decodeUnknownSync(Schema.Array(Schema.Json));
const decodeJsonValue = Schema.decodeUnknownSync(Schema.Json);

export const parseBatchEditText = (text: string): BatchEditRequest =>
  decodeBatchEdit(JSON.parse(text));

export function parseImportText(text: string): ImportRequest["items"] {
  const trimmed = text.trim();
  if (!trimmed)
    throw new Error(
      "Import file is empty. Supply a JSON array or NDJSON Tasks.",
    );
  return trimmed.startsWith("[")
    ? decodeJsonArray(JSON.parse(trimmed))
    : trimmed
        .split(/\r?\n/u)
        .filter((line) => line.trim())
        .map((line) => decodeJsonValue(JSON.parse(line)));
}

const [batchAccepted, batchRejected] =
  BatchEditReport15.fields.items.value.members;
const batchEditItemFields = {
  task_id: batchRejected.fields.task_id,
  from_version: batchRejected.fields.from_version,
  current_version: batchRejected.fields.current_version,
  outcome: Schema.Union([
    batchAccepted.fields.outcome,
    batchRejected.fields.outcome,
  ]),
  error: Schema.optionalKey(batchRejected.fields.error),
};

const [importAccepted, importRejected] =
  ImportReport15.fields.items.value.members;
const importItemFields = {
  external_id: importRejected.fields.external_id,
  outcome: Schema.Union([
    importAccepted.fields.outcome,
    importRejected.fields.outcome,
  ]),
  task_id: importRejected.fields.task_id,
  from_version: importRejected.fields.from_version,
  changed_fields: importRejected.fields.changed_fields,
  error: Schema.optionalKey(importRejected.fields.error),
};

export function renderBatchEdit(
  report: typeof BatchEditReport15.Type,
  format: Format,
  selection?: FieldOutputOptions<BatchEditItemField>,
) {
  if (selection && (selection.fields !== undefined || selection.compact)) {
    const activeFields = selection.fields ?? COMPACT_BATCH_EDIT_FIELDS;
    if (format === "json") {
      const ProjectedBatchEdit = Schema.Struct({
        ...BatchEditReport15.fields,
        items: Schema.Array(
          Schema.Struct(pickInOrder(batchEditItemFields, [...activeFields])),
        ),
      });
      return printSelectedJson(
        ProjectedBatchEdit,
        {
          ...(!report.dry_run && report.operation_position
            ? { operation_position: report.operation_position }
            : {}),
          generated_at: report.generated_at,
          dry_run: report.dry_run,
          items: report.items,
          totals: report.totals,
        } as never,
        selection.compact,
      );
    }
    if (format === "table") {
      return renderProjectedTable(
        report.items,
        activeFields,
        selection.compact,
      );
    }
    const itemsText =
      report.items.length > 0
        ? renderProjectedListMarkdown(
            "Batch edit",
            report.items,
            activeFields,
            true,
            "_No items._",
          )
        : selection.compact
          ? ""
          : "_No items._\n";
    return selection.compact
      ? `${report.dry_run ? "dry_run=true " : ""}updated=${report.totals.updated} rejected=${report.totals.rejected}\n${itemsText}`
      : `# Batch edit${report.dry_run ? " preview" : ""}\n\nUpdated ${report.totals.updated}, rejected ${report.totals.rejected}\n\n${itemsText}`;
  }
  if (format === "json")
    return printJson(BatchEditReport15, {
      ...(!report.dry_run && report.operation_position
        ? { operation_position: report.operation_position }
        : {}),
      generated_at: report.generated_at,
      dry_run: report.dry_run,
      items: report.items,
      totals: report.totals,
    });
  return `${report.dry_run ? "Dry run\n" : ""}${report.items
    .map(
      (row) =>
        `${row.task_id}\t${row.outcome}\t${
          row.outcome === "rejected"
            ? `${row.error.message}\nerror ${row.error.exit_code} - ${row.error.exit_meaning}`
            : `Version ${row.current_version}`
        }`,
    )
    .join("\n")}\n`;
}

export function renderImport(
  report: typeof ImportReport15.Type,
  format: Format,
  selection?: FieldOutputOptions<ImportItemField>,
) {
  if (selection && (selection.fields !== undefined || selection.compact)) {
    const activeFields = selection.fields ?? COMPACT_IMPORT_FIELDS;
    if (format === "json") {
      const ProjectedImport = Schema.Struct({
        ...ImportReport15.fields,
        items: Schema.Array(
          Schema.Struct(pickInOrder(importItemFields, [...activeFields])),
        ),
      });
      return printSelectedJson(
        ProjectedImport,
        {
          ...(!report.dry_run && report.operation_position
            ? { operation_position: report.operation_position }
            : {}),
          generated_at: report.generated_at,
          dry_run: report.dry_run,
          items: report.items,
          totals: report.totals,
        } as never,
        selection.compact,
      );
    }
    if (format === "table") {
      return renderProjectedTable(
        report.items,
        activeFields,
        selection.compact,
      );
    }
    const itemsText =
      report.items.length > 0
        ? renderProjectedListMarkdown(
            "Import",
            report.items,
            activeFields,
            true,
            "_No items._",
          )
        : selection.compact
          ? ""
          : "_No items._\n";
    return selection.compact
      ? `${report.dry_run ? "dry_run=true " : ""}created=${report.totals.created} updated=${report.totals.updated} unchanged=${report.totals.unchanged} rejected=${report.totals.rejected}\n${itemsText}`
      : `# Import${report.dry_run ? " preview" : ""}\n\nCreated ${report.totals.created}, updated ${report.totals.updated}, unchanged ${report.totals.unchanged}, rejected ${report.totals.rejected}\n\n${itemsText}`;
  }
  if (format === "json")
    return printJson(ImportReport15, {
      ...(!report.dry_run && report.operation_position
        ? { operation_position: report.operation_position }
        : {}),
      generated_at: report.generated_at,
      dry_run: report.dry_run,
      items: report.items,
      totals: report.totals,
    });
  const rows = report.items
    .map(
      (row) =>
        `${row.external_id}\t${row.outcome}\t${row.changed_fields.join(", ")}${
          row.outcome === "rejected"
            ? `\t${row.error.message}\nerror ${row.error.exit_code} - ${row.error.exit_meaning}`
            : ""
        }`,
    )
    .join("\n");
  return `${format === "md" ? `# Import${report.dry_run ? " preview" : ""}\n\n` : ""}Created ${report.totals.created}, updated ${report.totals.updated}, unchanged ${report.totals.unchanged}, rejected ${report.totals.rejected}\n\nEXTERNAL ID\tOUTCOME\tCHANGED FIELDS\n${rows}\n`;
}

function guide(
  purpose: string,
  synopsis: string,
  flags: readonly string[],
  output: string,
  examples: readonly string[],
) {
  return { purpose, synopsis, flags, output, examples };
}

export const bulkGuides = {
  "batch-edit": guide(
    "Update one shared field with each Task's expected Version.",
    "todo batch-edit <file|-> [--dry-run]",
    ["--dry-run", "--fields <a,b,...>", "--compact"],
    "JSON returns generated_at, dry_run, items, totals, and operation_position when apply commits History. Markdown and table report each Task outcome and Version or error.",
    [
      "todo schema batch-edit-input",
      "todo batch-edit changes.json --dry-run --format json",
      "todo batch-edit changes.json --fields task_id,outcome,current_version --compact --format table",
    ],
  ),
  import: guide(
    "Import Tasks by stable external id from a JSON array or NDJSON file.",
    "todo import <file|-> [--dry-run] [--close-missing] [--format json]",
    [
      "--dry-run (preview without writing)",
      "--close-missing (cancel absent open Tasks with external ids)",
      "--fields <a,b,...>",
      "--compact",
    ],
    "One import report with generated_at, dry_run, items and totals. Outcomes are created, updated, unchanged or rejected, in file order. Fields omitted by an item stay untouched. Explicit null clears nullable fields. depends_on contains external ids in this Profile, including later file rows; an empty array removes Dependencies. Each Task applies atomically. Dependency refusals retain details.current_version and the full details.dependency_error.",
    [
      "todo schema import-item",
      "todo import tasks.json --dry-run --format json",
      "todo import tasks.json --fields external_id,outcome,task_id --compact --format table",
    ],
  ),
} as const;
