import type { ProfileSnapshot } from "@todo/client-core";
import {
  closesWhenMissing,
  type ImportCancellation,
  type ImportCloseScope,
  type ImportReport,
  type ImportRequest,
  type ImportRow,
} from "@todo/contract";
import { isValidCalendarDate } from "./batch-edit-state.ts";
import type { Task } from "./commands.ts";

export const IMPORT_PREVIEW_LIMIT = 20;
const MAX_IMPORT_ITEMS = 1_000;
const MAX_CLOSE_CANDIDATES = 10_000;
const MAX_FILE_NAME = 480;

const KNOWN_IMPORT_KEYS = new Set([
  "external_id",
  "task_id",
  "from_version",
  "title",
  "description",
  "project_id",
  "project_name",
  "priority",
  "scheduled_at",
  "due_at",
  "energy",
  "estimate_min",
  "source",
  "tags",
  "tag_names",
  "status",
  "depends_on",
  "attachments",
]);

const VALID_PRIORITIES = new Set(["P1", "P2", "P3", "P4"]);
const VALID_STATUSES = new Set(["open", "done", "cancelled"]);
const VALID_SOURCES = new Set(["manual", "agent", "import"]);

export type ImportDrawnState = {
  readonly through: ProfileSnapshot["through"];
  readonly byId: ReadonlyMap<Task["id"], Task>;
  readonly byExternalId: ReadonlyMap<string, Task>;
  readonly openWithExternalId: readonly Task[];
};

export type ParsedImportRow = {
  readonly index: number;
  readonly externalId: string;
  readonly title: string;
  readonly status: string;
  readonly unknownFields: readonly string[];
  readonly matchedTask?: Task;
  readonly effectiveVersion?: Task["version"] | null;
  readonly errors: readonly string[];
  readonly raw: Record<string, unknown>;
};

export type ParsedImportDocument =
  | {
      readonly ok: true;
      readonly rows: readonly ParsedImportRow[];
      readonly rawItems: readonly Record<string, unknown>[];
      readonly unknownFields: readonly string[];
      readonly invalidCount: number;
      readonly closeCandidates: readonly ImportCancellation[];
      readonly fileName?: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

export function captureImportDrawn(
  snapshot: ProfileSnapshot,
): ImportDrawnState {
  const byId = new Map(snapshot.tasks);
  const byExternalId = new Map<string, Task>();
  const openWithExternalId: Task[] = [];
  for (const task of snapshot.tasks.values()) {
    if (task.external_id) {
      byExternalId.set(task.external_id, task);
      if (task.status === "open" || task.status === "snoozed")
        openWithExternalId.push(task);
    }
  }
  return {
    through: snapshot.through,
    byId,
    byExternalId,
    openWithExternalId,
  };
}

export function hasImportSnapshotDrifted(
  drawn: ImportDrawnState,
  live: ProfileSnapshot,
  appliedThrough?: ProfileSnapshot["through"],
): boolean {
  if (appliedThrough) {
    return (
      appliedThrough.generation !== live.through.generation ||
      live.through.seq > appliedThrough.seq
    );
  }
  return (
    drawn.through.generation !== live.through.generation ||
    drawn.through.seq !== live.through.seq
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateTaskTimeField(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) return `${field} must be an object or null.`;
  if (value.kind === "date") {
    if (typeof value.date !== "string" || !isValidCalendarDate(value.date))
      return `${field}.date must be YYYY-MM-DD.`;
    return null;
  }
  if (value.kind === "instant") {
    if (typeof value.utc !== "string" || typeof value.time_zone !== "string")
      return `${field} instant requires utc and time_zone strings.`;
    return null;
  }
  return `${field}.kind must be "date" or "instant".`;
}

function validateImportRecord(
  record: Record<string, unknown>,
  duplicateExternalIds: ReadonlySet<string>,
): {
  readonly externalId: string;
  readonly title: string;
  readonly status: string;
  readonly unknownFields: readonly string[];
  readonly errors: readonly string[];
} {
  const errors: string[] = [];
  const unknownFields = Object.keys(record).filter(
    (key) => !KNOWN_IMPORT_KEYS.has(key),
  );
  if (unknownFields.length > 0)
    errors.push(`Unknown fields: ${unknownFields.join(", ")}.`);

  const rawExt = record.external_id;
  const externalId = typeof rawExt === "string" ? rawExt : "";
  if (typeof rawExt !== "string" || !/\S/u.test(rawExt))
    errors.push("external_id must be a non-empty string.");
  else if (rawExt.length > 1_000)
    errors.push("external_id exceeds 1000 characters.");
  else if (duplicateExternalIds.has(rawExt))
    errors.push(`Duplicate external_id "${rawExt}".`);

  if (record.title !== undefined) {
    if (typeof record.title !== "string" || !/\S/u.test(record.title))
      errors.push("title must be a non-empty string.");
    else if (record.title.length > 1_000)
      errors.push("title exceeds 1000 characters.");
  }

  if (
    record.description !== undefined &&
    record.description !== null &&
    (typeof record.description !== "string" ||
      record.description.length > 100_000)
  )
    errors.push("description must be a string (<= 100000 chars) or null.");

  if (
    record.priority !== undefined &&
    (typeof record.priority !== "string" ||
      !VALID_PRIORITIES.has(record.priority))
  )
    errors.push("priority must be P1, P2, P3, or P4.");

  if (
    record.status !== undefined &&
    (typeof record.status !== "string" || !VALID_STATUSES.has(record.status))
  )
    errors.push("status must be open, done, or cancelled.");

  if (
    record.source !== undefined &&
    (typeof record.source !== "string" || !VALID_SOURCES.has(record.source))
  )
    errors.push("source must be manual, agent, or import.");

  if (
    record.energy !== undefined &&
    record.energy !== null &&
    (typeof record.energy !== "number" ||
      !Number.isInteger(record.energy) ||
      record.energy < 1 ||
      record.energy > 5)
  )
    errors.push("energy must be an integer 1..5 or null.");

  if (
    record.estimate_min !== undefined &&
    record.estimate_min !== null &&
    (typeof record.estimate_min !== "number" ||
      !Number.isInteger(record.estimate_min) ||
      record.estimate_min <= 0)
  )
    errors.push("estimate_min must be a positive integer or null.");

  if (
    record.from_version !== undefined &&
    record.from_version !== null &&
    (typeof record.from_version !== "number" ||
      !Number.isInteger(record.from_version) ||
      record.from_version < 0)
  )
    errors.push("from_version must be a non-negative integer or null.");

  if (
    record.project_name !== undefined &&
    record.project_name !== null &&
    (typeof record.project_name !== "string" ||
      record.project_name.length > 200)
  )
    errors.push("project_name must be a string (<= 200 chars) or null.");

  if (
    record.task_id !== undefined &&
    record.task_id !== null &&
    (typeof record.task_id !== "string" ||
      !/\S/u.test(record.task_id) ||
      record.task_id.length > 200)
  )
    errors.push("task_id must be a non-empty string (<= 200 chars) or null.");

  if (
    record.tags !== undefined &&
    record.tags !== null &&
    (!Array.isArray(record.tags) ||
      record.tags.length > 100 ||
      record.tags.some((item) => typeof item !== "string"))
  )
    errors.push("tags must be an array of at most 100 strings or null.");

  if (
    record.tag_names !== undefined &&
    record.tag_names !== null &&
    (!Array.isArray(record.tag_names) ||
      record.tag_names.length > 100 ||
      record.tag_names.some((item) => typeof item !== "string"))
  )
    errors.push("tag_names must be an array of at most 100 strings or null.");

  if (record.depends_on !== undefined) {
    if (
      !Array.isArray(record.depends_on) ||
      record.depends_on.length > 13 ||
      record.depends_on.some(
        (id) => typeof id !== "string" || !/\S/u.test(id) || id.length > 1_000,
      )
    )
      errors.push("depends_on must be an array of up to 13 non-empty strings.");
    else if (new Set(record.depends_on).size !== record.depends_on.length)
      errors.push("depends_on external_ids must be unique.");
  }

  const dueErr = validateTaskTimeField(record.due_at, "due_at");
  if (dueErr) errors.push(dueErr);
  const schedErr = validateTaskTimeField(record.scheduled_at, "scheduled_at");
  if (schedErr) errors.push(schedErr);

  return {
    externalId: externalId || `(row)`,
    title: typeof record.title === "string" ? record.title : "",
    status: typeof record.status === "string" ? record.status : "open",
    unknownFields,
    errors,
  };
}

export function parseImportDocument(
  sourceText: string,
  drawn: ImportDrawnState,
  fileName?: string,
  closeScope?: ImportCloseScope,
): ParsedImportDocument {
  const trimmed = sourceText.trim();
  if (!trimmed)
    return {
      ok: false,
      error: "Choose a JSON file or paste Import items JSON.",
    };

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? `Invalid JSON: ${error.message}`
          : "Invalid JSON.",
    };
  }

  let itemsInput: unknown[];
  let detectedFileName = fileName;
  if (Array.isArray(parsed)) {
    itemsInput = parsed;
  } else if (isRecord(parsed) && Array.isArray(parsed.items)) {
    itemsInput = parsed.items;
    if (!detectedFileName && typeof parsed.file_name === "string")
      detectedFileName = parsed.file_name;
  } else {
    return {
      ok: false,
      error:
        'Expected a JSON array of items or an object with an "items" array.',
    };
  }

  if (itemsInput.length > MAX_IMPORT_ITEMS) {
    return {
      ok: false,
      error: `Import supports at most ${MAX_IMPORT_ITEMS} items (found ${itemsInput.length}).`,
    };
  }

  const seenExternalIds = new Set<string>();
  const duplicateExternalIds = new Set<string>();
  for (const item of itemsInput) {
    if (!isRecord(item) || typeof item.external_id !== "string") continue;
    if (seenExternalIds.has(item.external_id))
      duplicateExternalIds.add(item.external_id);
    seenExternalIds.add(item.external_id);
  }

  const unknownSet = new Set<string>();
  const rows: ParsedImportRow[] = [];
  const rawItems: Record<string, unknown>[] = [];
  let invalidCount = 0;

  for (let index = 0; index < itemsInput.length; index++) {
    const entry = itemsInput[index];
    if (!isRecord(entry)) {
      invalidCount++;
      rows.push({
        index,
        externalId: `#${index + 1}`,
        title: "",
        status: "",
        unknownFields: [],
        errors: ["Item must be a JSON object."],
        raw: {},
      });
      continue;
    }

    const validated = validateImportRecord(entry, duplicateExternalIds);
    for (const key of validated.unknownFields) unknownSet.add(key);

    const requestedTaskId =
      typeof entry.task_id === "string"
        ? (entry.task_id as Task["id"])
        : undefined;
    const matchedTask =
      (requestedTaskId ? drawn.byId.get(requestedTaskId) : undefined) ??
      (typeof entry.external_id === "string"
        ? drawn.byExternalId.get(entry.external_id)
        : undefined);
    const hasExplicitVersion = "from_version" in entry;
    const effectiveVersion = hasExplicitVersion
      ? (entry.from_version as Task["version"] | null | undefined)
      : matchedTask?.version;

    // Server resolves creates vs updates when from_version is omitted; stamp drawn Version only when matching an existing drawn Task.
    const stampedRaw =
      !hasExplicitVersion && matchedTask
        ? { ...entry, from_version: matchedTask.version }
        : { ...entry };
    rawItems.push(stampedRaw);

    if (validated.errors.length > 0) invalidCount++;
    rows.push({
      index,
      externalId:
        typeof entry.external_id === "string" && /\S/u.test(entry.external_id)
          ? entry.external_id
          : `#${index + 1}`,
      title: validated.title || matchedTask?.title || "(no title change)",
      status: validated.status,
      unknownFields: validated.unknownFields,
      ...(matchedTask ? { matchedTask } : {}),
      ...(effectiveVersion !== undefined ? { effectiveVersion } : {}),
      errors: validated.errors,
      raw: { ...entry },
    });
  }

  const closeCandidates: ImportCancellation[] = [];
  for (const task of drawn.openWithExternalId) {
    if (closeCandidates.length >= MAX_CLOSE_CANDIDATES) break;
    if (!closesWhenMissing(task, closeScope)) continue;
    closeCandidates.push({
      external_id: task.external_id,
      task_id: task.id,
      from_version: task.version,
    });
  }

  return {
    ok: true,
    rows,
    rawItems,
    unknownFields: [...unknownSet].sort(),
    invalidCount,
    closeCandidates,
    ...(detectedFileName && detectedFileName.trim().length > 0
      ? { fileName: detectedFileName.trim().slice(0, MAX_FILE_NAME) }
      : {}),
  };
}

export function buildImportRequest(
  doc: Extract<ParsedImportDocument, { ok: true }>,
  options: {
    readonly dryRun: boolean;
    readonly closeMissing: boolean;
    readonly closeScope?: ImportCloseScope | undefined;
    readonly addDependencies?: boolean;
  },
):
  | { readonly ok: true; readonly request: ImportRequest }
  | { readonly ok: false; readonly error: string } {
  if (doc.invalidCount > 0) {
    return {
      ok: false,
      error: `Fix ${doc.invalidCount} invalid ${doc.invalidCount === 1 ? "item" : "items"} before ${options.dryRun ? "previewing" : "importing"}.`,
    };
  }
  const hasWork =
    doc.rawItems.length > 0 ||
    (options.closeMissing && doc.closeCandidates.length > 0);
  if (!hasWork) {
    return {
      ok: false,
      error:
        "Add at least one item or enable Close missing with existing tracked Tasks.",
    };
  }
  return {
    ok: true,
    request: {
      ...(doc.fileName ? { file_name: doc.fileName } : {}),
      items: doc.rawItems as ImportRequest["items"],
      dry_run: options.dryRun,
      ...(options.closeMissing
        ? {
            close_missing: true,
            close_missing_candidates: doc.closeCandidates,
            ...(options.closeScope && {
              close_missing_scope: options.closeScope,
            }),
          }
        : { close_missing: false }),
      ...(options.addDependencies && { depends_on_mode: "add" as const }),
    },
  };
}

export function importReportSummary(report: ImportReport): string {
  const { created, updated, unchanged, rejected } = report.totals;
  const parts = [
    `${created} created`,
    `${updated} updated`,
    `${unchanged} unchanged`,
    `${rejected} rejected`,
  ];
  return report.dry_run
    ? `Preview: ${parts.join(", ")}.`
    : `${parts.join(", ")}.`;
}

export function importRowsByExternalId(
  report: ImportReport | undefined,
): ReadonlyMap<string, ImportRow> {
  if (!report) return new Map();
  return new Map(report.items.map((row) => [row.external_id, row]));
}
