import { Option, type Schema } from "effect";
import {
  invalidArgs,
  printCompact,
  printJson,
  terminalSafe,
} from "./output.ts";

export const TASK_FIELDS = [
  "id",
  "external_id",
  "user_id",
  "version",
  "title",
  "description",
  "status",
  "project",
  "priority",
  "scheduled_at",
  "due_at",
  "energy",
  "estimate_min",
  "source",
  "created_at",
  "updated_at",
  "completed_at",
  "tags",
  "attachments",
  "depends_on",
  "blocks",
  "ready",
  "blocked",
  "remaining_energy",
  "search_matches",
  "recurrence",
  "series_id",
  "occurrence",
] as const;

export type TaskField = (typeof TASK_FIELDS)[number];

export const COMPACT_LIST_FIELDS: readonly TaskField[] = [
  "id",
  "external_id",
  "version",
  "status",
  "priority",
  "title",
];

export const COMPACT_SHOW_FIELDS: readonly TaskField[] = [
  "id",
  "external_id",
  "version",
  "status",
  "priority",
  "title",
  "project",
  "due_at",
];

export const IMPORT_ITEM_FIELDS = [
  "external_id",
  "outcome",
  "task_id",
  "from_version",
  "changed_fields",
  "error",
] as const;

export type ImportItemField = (typeof IMPORT_ITEM_FIELDS)[number];

export const COMPACT_IMPORT_FIELDS: readonly ImportItemField[] = [
  "external_id",
  "outcome",
  "task_id",
];

export const BATCH_EDIT_ITEM_FIELDS = [
  "task_id",
  "from_version",
  "current_version",
  "outcome",
  "error",
] as const;

export type BatchEditItemField = (typeof BATCH_EDIT_ITEM_FIELDS)[number];

export const COMPACT_BATCH_EDIT_FIELDS: readonly BatchEditItemField[] = [
  "task_id",
  "outcome",
  "current_version",
];

export type FieldOutputOptions<Field extends string = string> = {
  readonly fields?: readonly Field[] | undefined;
  readonly compact: boolean;
};

/**
 * Parse and validate a comma-separated `--fields` allowlist selection while preserving the caller's exact order.
 */
export function parseFieldSelection<const Field extends string>(
  raw: string,
  allowed: readonly Field[],
): readonly Field[] {
  if (raw.trim().length === 0) {
    throw invalidArgs(
      `--fields must list at least one field. Allowed fields: ${allowed.join(", ")}.`,
    );
  }
  const segments = raw.split(",").map((segment) => segment.trim());
  if (segments.some((segment) => segment.length === 0)) {
    throw invalidArgs(
      "--fields contains an empty field name (check for leading, trailing, or repeated commas).",
    );
  }
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const name of segments) {
    if (seen.has(name)) {
      if (!duplicates.includes(name)) duplicates.push(name);
    } else {
      seen.add(name);
    }
  }
  if (duplicates.length > 0) {
    throw invalidArgs(
      `Duplicate --fields ${duplicates.length === 1 ? "entry" : "entries"}: ${duplicates.map((n) => `"${n}"`).join(", ")}. Each field may be listed only once.`,
    );
  }
  const unknown: string[] = [];
  const selected: Field[] = [];
  for (const name of segments) {
    const match = allowed.find((candidate) => candidate === name);
    if (match === undefined) unknown.push(name);
    else selected.push(match);
  }
  if (unknown.length > 0) {
    throw invalidArgs(
      `Unknown --fields ${unknown.length === 1 ? "entry" : "entries"}: ${unknown.map((n) => `"${n}"`).join(", ")}. Allowed fields: ${allowed.join(", ")}.`,
    );
  }
  return selected;
}

/**
 * Resolve optional `--fields` and `--compact` flags into validated output options, returning `undefined` on default output.
 */
export function resolveFieldOptions<const Field extends string>(
  raw: Option.Option<string>,
  compact: boolean,
  allowed: readonly Field[],
): FieldOutputOptions<Field> | undefined {
  if (Option.isNone(raw) && !compact) return undefined;
  if (Option.isSome(raw)) {
    return { fields: parseFieldSelection(raw.value, allowed), compact };
  }
  return { compact: true };
}

/** Sanitize a cell/scalar string so TSV rows remain single-line and free of terminal escapes. */
export const tsvSafe = (value: string) =>
  terminalSafe(value).replace(/[\t\r\n]+/gu, " ");

/** Format one projected value cleanly onto a single line for table or Markdown output. */
export function formatFieldValue(value: unknown, emptyLabel: string): string {
  if (value === undefined || value === null) return emptyLabel;
  if (typeof value === "string") return tsvSafe(value);
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return emptyLabel;
    if (
      value.every(
        (item) =>
          typeof item === "string" ||
          typeof item === "number" ||
          typeof item === "boolean",
      )
    ) {
      return tsvSafe(value.map(String).join(","));
    }
    return tsvSafe(JSON.stringify(value));
  }
  if (typeof value === "object") {
    const candidate = value as {
      readonly code?: unknown;
      readonly message?: unknown;
    };
    if (
      typeof candidate.code === "string" &&
      typeof candidate.message === "string"
    ) {
      return tsvSafe(`${candidate.code}: ${candidate.message}`);
    }
    return tsvSafe(JSON.stringify(value));
  }
  return tsvSafe(String(value));
}

/** Encode a frozen projected JSON response with either indented or compact single-line framing. */
export function printSelectedJson<S extends Schema.ConstraintEncoder<unknown>>(
  schema: S,
  value: S["Type"],
  compact: boolean,
): string {
  return compact ? printCompact(schema, value) : printJson(schema, value);
}

/** Render projected rows as TSV with an uppercase header row, or headerless when `compact` is true. */
export function renderProjectedTable<Field extends string>(
  rows: readonly Record<string, unknown>[],
  fields: readonly Field[],
  compact: boolean,
): string {
  const body = rows.map((row) =>
    fields.map((field) => formatFieldValue(row[field], "")).join("\t"),
  );
  if (compact) return body.length > 0 ? `${body.join("\n")}\n` : "";
  const header = fields.map((field) => field.toUpperCase()).join("\t");
  return body.length > 0 ? `${header}\n${body.join("\n")}\n` : `${header}\n`;
}

/** Render projected list items as Markdown bullets, omitting the heading when `compact` is true. */
export function renderProjectedListMarkdown<Field extends string>(
  heading: string,
  rows: readonly Record<string, unknown>[],
  fields: readonly Field[],
  compact: boolean,
  emptyText: string,
): string {
  const lines = rows.map(
    (row) =>
      `- ${fields.map((field) => `${field}=${formatFieldValue(row[field], "(none)")}`).join(" | ")}`,
  );
  if (compact) {
    return lines.length > 0 ? `${lines.join("\n")}\n` : `${emptyText}\n`;
  }
  return `# ${heading}\n\n${lines.length > 0 ? lines.join("\n") : emptyText}\n`;
}

/** Render one projected record as Markdown key-value bullets, omitting the heading when `compact` is true. */
export function renderProjectedRecordMarkdown<Field extends string>(
  heading: string,
  row: Record<string, unknown>,
  fields: readonly Field[],
  compact: boolean,
): string {
  const lines = fields.map(
    (field) => `- ${field}: ${formatFieldValue(row[field], "(none)")}`,
  );
  return compact
    ? `${lines.join("\n")}\n`
    : `# ${heading}\n\n${lines.join("\n")}\n`;
}
