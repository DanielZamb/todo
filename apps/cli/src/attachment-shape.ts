import { existsSync } from "node:fs";
import { extname } from "node:path";
import {
  AttachManyItem,
  AttachManyReport,
  AttachManyRequest,
  AttachTask,
  type TaskRead,
  type TaskWrite,
} from "@todo/contract";
import { Schema } from "effect";
import { attachedPath, isDrivePath } from "./attachment-path.ts";
import { detailKeys } from "./error-shape.ts";
import { freezeShape } from "./freeze-shape.ts";
import { type Format, generatedAt, invalidArgs, printJson } from "./output.ts";
import { AttachmentView15, OperationPosition15 } from "./output-shapes.ts";

// Candidate 15's attachment command response shapes, batch input validation,
// location classification, and reference guides (`d9a9ef9a:apps/cli/src/attachments.ts`,
// `attachments.schema.ts`, `main.ts:1281-1455`, and `help.ts:118-175`), updated for the
// Ledger-approved single `version` field (`harness/ledger/data/task-version-partial.tsv:2-4`).

export const AttachmentCommandResponse15 = Schema.Struct({
  generated_at: Schema.String,
  dry_run: Schema.Boolean,
  task: Schema.Struct({
    id: Schema.String,
    version: Schema.Number,
    attachments: Schema.Array(
      AttachmentView15({ exists: Schema.NullOr(Schema.Boolean) }),
    ),
  }),
  operation_position: Schema.optionalKey(OperationPosition15),
});

/** Candidate 15's key lists for `AttachManyReport` and its nested error details, in order. */
// biome-ignore format: one key list per line
export const attachManyKeys: readonly (readonly string[])[] = [
  ["operation_position", "generated_at", "dry_run", "items", "totals"],
  ["generation", "seq"],
  ["attached", "unchanged", "rejected"],
  ["task_id", "from_version", "current_version", "outcome", "attached", "error"],
  ["exit_code", "exit_meaning", "code", "message", "details"],
  ["current_version", "profile", "task_id", "recovery"],
  ...detailKeys,
];

export const attachManyReport15 = <S extends Schema.Constraint>(source: S): S =>
  freezeShape(source, attachManyKeys);

export const AttachManyReport15 = attachManyReport15(AttachManyReport);

export const AttachManyInputSchema = Schema.Struct({
  items: Schema.Array(AttachManyItem),
  dry_run: Schema.optionalKey(Schema.Boolean),
});

const decodeAttachMany = Schema.decodeUnknownSync(AttachManyRequest, {
  onExcessProperty: "error",
});
const decodeLocation = Schema.decodeUnknownSync(AttachTask.fields.location);
const imageExtensions = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);

/** `remote` is the host that the files belong to. Whether they exist cannot be seen from this computer. */
export function attachmentStatus(
  items: NonNullable<TaskRead["attachments"]>,
  remote?: string,
): (typeof AttachmentCommandResponse15.Type)["task"]["attachments"] {
  return items.map((value) => ({
    ...value,
    exists:
      value.kind === "link" || remote !== undefined
        ? null
        : existsSync(value.path),
  }));
}

export function attachmentCommandResponse(
  task: TaskRead & {
    readonly operation_position?: TaskWrite["operation_position"];
  },
  dryRun: boolean,
  remote?: string,
): typeof AttachmentCommandResponse15.Type {
  return {
    generated_at: generatedAt(),
    dry_run: dryRun,
    task: {
      id: task.id,
      version: task.version,
      attachments: attachmentStatus(task.attachments ?? [], remote),
    },
    ...(!dryRun &&
      task.operation_position && {
        operation_position: task.operation_position,
      }),
  };
}

export function attachmentLocation(value: string, remote?: string) {
  let location: (typeof AttachTask.fields.location)["Type"];
  if (!isDrivePath(value) && /^[a-z][a-z\d+.-]*:/iu.test(value)) {
    const hasControl = Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code <= 32 || code === 127;
    });
    let uri: URL | undefined;
    try {
      uri = new URL(value);
    } catch {
      uri = undefined;
    }
    if (
      hasControl ||
      !uri ||
      ((uri.protocol === "http:" || uri.protocol === "https:") &&
        uri.hostname === "")
    )
      throw invalidArgs("Use an absolute URI; HTTP(S) links need a host.");
    location = { kind: "link", url: value };
  } else {
    location = {
      kind: imageExtensions.has(extname(value).toLowerCase())
        ? "image"
        : "file",
      path: attachedPath(value, remote),
    };
  }
  try {
    return decodeLocation(location);
  } catch (error) {
    throw invalidArgs(String(error));
  }
}

export function parseAttachManyText(
  raw: string,
): typeof AttachManyRequest.Type {
  try {
    return decodeAttachMany(JSON.parse(raw));
  } catch (error) {
    throw invalidArgs(`Cannot read Attachment batch: ${String(error)}`);
  }
}

export function renderAttachMany(
  report: typeof AttachManyReport15.Type,
  format: Format,
) {
  if (format === "json")
    return printJson(AttachManyReport15, {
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
        `${row.task_id ?? "?"}\t${row.outcome}\t${
          row.error
            ? `${row.error.message}\nerror ${row.error.exit_code} - ${row.error.exit_meaning}`
            : row.attached
        }`,
    )
    .join("\n")}\n`;
}

export const attachmentGuides = {
  attach: {
    purpose: "Attach a local file path or HTTP/HTTPS link to a Task.",
    synopsis: "todo attach <task-id> <path|url> [--label jira]",
    flags: ["--label <text>", "--expected-version <N> (optional)"],
    output: "JSON returns generated_at, dry_run and task.",
    examples: ["todo attach TASK /tmp/jira-draft.md --label jira"],
  },
  "label-attachment": {
    purpose:
      "Set or clear an Attachment label without replacing its reference.",
    synopsis: "todo label-attachment <task-id> <attachment-id> [--label jira]",
    flags: [
      "--label <text> (omit to clear)",
      "--expected-version <N> (optional)",
    ],
    output: "JSON returns generated_at, dry_run and task.",
    examples: [
      "todo label-attachment TASK ATTACHMENT --label jira",
      "todo label-attachment TASK ATTACHMENT",
    ],
  },
  detach: {
    purpose:
      "Detach an Attachment. Copied images remain available for Revert until Purge.",
    synopsis: "todo detach <task-id> <attachment-id> [--dry-run]",
    flags: ["--dry-run", "--expected-version <N> (optional)"],
    output: "JSON returns generated_at, dry_run and task.",
    examples: ["todo detach TASK ATTACHMENT --dry-run --format json"],
  },
  "attach-many": {
    purpose:
      "Attach files and URI links to many Tasks, with a result for each Task.",
    synopsis: "todo attach-many <file|-> [--dry-run]",
    flags: ["--dry-run (preview without writes)"],
    output:
      "Each items entry supplies task_id, from_version, and attachments. Results are attached, unchanged, or rejected. Duplicate references with the same kind, location, label and name are unchanged.",
    examples: [
      "todo schema attach-many-input",
      "todo attach-many attachments.json --dry-run --format json",
    ],
  },
} as const;
