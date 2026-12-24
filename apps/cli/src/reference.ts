import {
  BatchEdgeRequest,
  BatchEditRequest,
  CreateTask,
  DeleteTask,
  DependRequest,
  ImportItem,
  IncomingRecordingBatch,
  QuickAddDraft,
  QuickAddInput,
  SkipOccurrence,
  TaskFilters,
  TokenOptions,
  UploadAttachment,
} from "@todo/contract";
import { Schema } from "effect";
import { Command } from "effect/cli";
import {
  AttachmentImageResponse15,
  UploadAttachmentResponse15,
} from "./attachment-image-shape.ts";
import {
  AttachManyInputSchema,
  AttachManyReport15,
  AttachmentCommandResponse15,
} from "./attachment-shape.ts";
import { AuthRejectionsResponse } from "./auth-rejections-shape.ts";
import { BatchEditReport15, ImportReport15 } from "./bulk-shape.ts";
import { CatalogResponse15 } from "./catalog-shape.ts";
import { WriteMode } from "./config.ts";
import {
  BatchEdgeReport15,
  EdgeReport15,
  GraphReport15,
  ProfileGraphResponse,
} from "./dependency-shape.ts";
import { DiagnosticsResponse } from "./diagnostics-shape.ts";
import { CliErrorResponse } from "./error-shape.ts";
import { ObsidianResponse } from "./obsidian-note.ts";
import { generatedAt } from "./output.ts";
import { OperationPosition15, pickInOrder } from "./output-shapes.ts";
import {
  ProfilerCompareResponse,
  ProfilerExportResponse,
  ProfilerIngestResponse,
  ProfilerRunsResponse,
  ProfilerShowResponse,
} from "./profiler-shape.ts";
import { guides } from "./reference-guides.ts";

type Source<Fields extends Schema.Struct.Fields> = {
  readonly fields: Fields;
  readonly ast: { readonly annotations?: object | undefined };
};
type Has<Keys extends string> = Schema.Struct.Fields &
  Record<Keys, Schema.Struct.Fields[string]>;

/** Build the frozen `parse` response schema from a `QuickAddDraft`-shaped struct. */
export const parseResponse15 = <
  Draft extends Has<
    "title" | "due_at" | "scheduled_at" | "priority" | "tags" | "project"
  >,
>(
  draft: Source<Draft>,
) =>
  Schema.Struct({
    generated_at: Schema.String,
    ...pickInOrder(draft.fields, ["title"]),
    due_at: Schema.NullOr(Schema.String),
    scheduled_at: Schema.NullOr(Schema.String),
    ...pickInOrder(draft.fields, ["priority", "tags", "project"]),
  });

/** Frozen JSON response schema for `todo parse`. */
export const ParseResponse15 = Schema.Struct({
  generated_at: Schema.String,
  ...pickInOrder(QuickAddDraft.fields, ["title"]),
  due_at: Schema.NullOr(Schema.String),
  scheduled_at: Schema.NullOr(Schema.String),
  ...pickInOrder(QuickAddDraft.fields, ["priority", "tags", "project"]),
});

import { ExportResponse, ReviewResponse } from "./planning-output.ts";
import {
  LookupResponse15,
  ProfileCreateResponse,
  ProfileDeletionReport15,
  ProfileListResponse15,
  ProfileUseResponse,
} from "./profile-shape.ts";
import {
  RemoteListResponse,
  RemoteRemoveResponse,
  RemoteResponse,
  RemoteStatusResponse,
  RemoteUseResponse,
} from "./remote-shape.ts";
import { RemoveResponse } from "./remove-shape.ts";
import { ServerResponse } from "./server-output.ts";
import {
  SnapshotListResponse,
  SnapshotPruneResponse,
  SnapshotResponse,
  SnapshotRestoreResponse,
} from "./snapshot-shape.ts";
import {
  HistoryResponse,
  ListResponse,
  TaskCommandResponse,
  TaskResponse,
} from "./task-output.ts";
import {
  TokenIssueResponse15,
  TokenListResponse15,
  TokenRevokeResponse15,
} from "./token-shape.ts";
import { TransferResponse } from "./transfer-schema.ts";

export const StatusResponse = Schema.Struct({
  dry_run: Schema.optionalKey(Schema.Boolean),
  generated_at: Schema.String,
  status: Schema.String,
});

export const InitResponse = Schema.Struct({
  ...StatusResponse.fields,
  operation_position: Schema.optionalKey(OperationPosition15),
});

export const LoginResponse = Schema.Struct({
  generated_at: Schema.String,
  owner: Schema.Literal("owner"),
  profile: Schema.String,
  expires_at: Schema.String,
});

/** Frozen JSON response schema for `todo whoami` (`c15@d9a9ef9a:apps/cli/src/schema.ts:51-57`). */
export const WhoamiResponse = Schema.Struct({
  generated_at: Schema.String,
  owner: Schema.Literal("owner"),
  profile: Schema.String,
  expires_at: Schema.String,
});

export const ResetPassphraseResponse = Schema.Struct({
  generated_at: Schema.String,
  status: Schema.Literal("passphrase_reset"),
  sessions_revoked: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

export const TextResponse = Schema.Struct({
  generated_at: Schema.String,
  text: Schema.String,
});

export const ConfigResponse = Schema.Struct({
  generated_at: Schema.String,
  config: Schema.Struct({
    db_path: Schema.NullOr(Schema.String),
    write_mode: Schema.optionalKey(WriteMode),
  }),
});

export const SchemaListResponse = Schema.Struct({
  generated_at: Schema.String,
  commands: Schema.Array(Schema.String),
  inputs: Schema.Array(Schema.String),
});

export const SchemaResponse = Schema.StructWithRest(
  Schema.Struct({ generated_at: Schema.String, $schema: Schema.String }),
  [Schema.Record(Schema.String, Schema.Json)],
);

/** What `todo schema` prints: the document of a command, or the list of commands and inputs. */
export const SchemaDocument = Schema.Union([
  SchemaResponse,
  SchemaListResponse,
]);

const agentContract =
  'With --format json, each command writes one JSON object to stdout with generated_at. Diagnostics go to stderr. Errors use {"generated_at","code","message","exit_code","exit_meaning","details"?} on stdout. The --format flag can be supplied only once. Run todo schema --list to discover command names, todo schema <command> for its JSON Schema, or todo schema error for errors.';
const credentialSelection =
  "Global --credential-profile <name> selects the saved credential and overrides --profile for credential selection. The target Profile remains --profile. No other credential file is tried. An explicitly empty selector is a usage error before prompts, authentication or Profile creation.";
const routing =
  "Global --direct and --require-server are mutually exclusive. Either emits a notice. All routing uses the Todo server through client-core. Config write-mode is stored for compatibility.";
const globals = [
  "--format md|json|table (default md)",
  "--db <path> (default TODO_DB, config db.path, then ~/.todo/todo.db)",
  "--profile <name> (default default)",
  "--credential-profile <name>",
  "--remote <name> (default todo remote use, then this computer; --remote local always means this computer)",
  "--no-color (default false)",
  "--help-human-flag (default false)",
  "--direct | --require-server",
];
const exitCodes =
  "0 success\n1 runtime failure\n2 validation or usage\n3 not found or auth missing\n4 Conflict";
const compactExitCodes =
  "0 success, 1 runtime failure, 2 validation or usage, 3 not found or auth missing, 4 Conflict";
const globalFlagsReference =
  "Global flags: --format, --profile, --credential-profile, --db, --remote, --no-color, --help-human-flag (see todo --help or todo man index).";
const rootDiscovery = [
  "Task filters (todo list): --ready | --blocked | --status all|open|closed|done|cancelled|snoozed | --text <query> | --filter <typed words> | --prefix <hex> | --fields <a,b,...> | --compact",
  "Task lookup & Profiles: todo show <task-id|unique-prefix> | todo lookup --prefix <hex> | todo profile list [--projects]",
  "Full reference: todo man index | todo man <command> | todo schema --list",
].join("\n");
const indexQuickFilters = [
  "- Task filters (`todo list`): `--ready`, `--blocked`, `--status all|open|closed|done|cancelled|snoozed` (bare `todo list` includes all statuses), `--text <query>`, `--filter <typed words>`, `--prefix <hex>`, `--fields <a,b,...>`, `--compact`.",
  "- Task lookup: `todo show <task-id|unique-prefix>` (accepts unique hex prefix in `--profile`), `todo lookup --prefix <hex>` (across Profiles).",
  "- Profile counts (`todo profile list --format json`): each Profile includes `open_task_count`, `inbox_task_count`, and `visible_task_count`.",
].join("\n");

const schemas = new Map<string, Schema.Constraint>([
  ["config", TextResponse],
  ["config get", ConfigResponse],
  ["config set", StatusResponse],
  ["config show", ConfigResponse],
  ["error", CliErrorResponse],
  ["login", LoginResponse],
  ["logout", InitResponse],
  ["whoami", WhoamiResponse],
  ["reset-passphrase", ResetPassphraseResponse],
  ["token", TextResponse],
  ["token issue", TokenIssueResponse15],
  ["token list", TokenListResponse15],
  ["token revoke", TokenRevokeResponse15],
  ["add", TaskCommandResponse],
  ["list", ListResponse],
  ["show", TaskResponse],
  ["edit", TaskCommandResponse],
  ["done", TaskCommandResponse],
  ["cancel", TaskCommandResponse],
  ["reopen", TaskCommandResponse],
  ["skip", TaskCommandResponse],
  ["rm", RemoveResponse],
  ["move", TransferResponse],
  ["copy", TransferResponse],
  ["revert", TaskCommandResponse],
  ["depend", EdgeReport15],
  ["undepend", EdgeReport15],
  ["graph", Schema.Union([GraphReport15, ProfileGraphResponse])],
  ["batch-depend", BatchEdgeReport15],
  ["batch-edit", BatchEditReport15],
  ["import", ImportReport15],
  ["attach", AttachmentCommandResponse15],
  ["detach", AttachmentCommandResponse15],
  ["label-attachment", AttachmentCommandResponse15],
  ["attach-many", AttachManyReport15],
  ["upload-attachment", UploadAttachmentResponse15],
  ["attachment-image", AttachmentImageResponse15],
  ["history", HistoryResponse],
  ["catalog", CatalogResponse15],
  ["review", TextResponse],
  ["review daily", ReviewResponse],
  ["review weekly", ReviewResponse],
  ["export", ExportResponse],
  ["sync", TextResponse],
  ["sync obsidian", ObsidianResponse],
  ["snapshot", TextResponse],
  ["snapshot create", SnapshotResponse],
  ["snapshot list", SnapshotListResponse],
  ["snapshot show", SnapshotResponse],
  ["snapshot restore", SnapshotRestoreResponse],
  ["snapshot prune", SnapshotPruneResponse],
  ["lookup", LookupResponse15],
  ["profile", TextResponse],
  ["profile list", ProfileListResponse15],
  ["profile create", ProfileCreateResponse],
  ["profile use", ProfileUseResponse],
  ["profile delete", ProfileDeletionReport15],
  ["parse", ParseResponse15],
  ["diagnostics", DiagnosticsResponse],
  ["diagnostics rejections", AuthRejectionsResponse],
  ["diagnostics import", ProfilerIngestResponse],
  ["diagnostics runs", ProfilerRunsResponse],
  ["diagnostics show", ProfilerShowResponse],
  ["diagnostics export", ProfilerExportResponse],
  ["diagnostics compare", ProfilerCompareResponse],
  ["top", DiagnosticsResponse],
  ["profiler", TextResponse],
  ["profiler ingest", ProfilerIngestResponse],
  ["profiler runs", ProfilerRunsResponse],
  ["profiler show", ProfilerShowResponse],
  ["profiler export", ProfilerExportResponse],
  ["profiler compare", ProfilerCompareResponse],
  ["help", TextResponse],
  ["init", InitResponse],
  ["man", TextResponse],
  ["schema", SchemaDocument],
  ["completion", TextResponse],
  ["server", TextResponse],
  ["server status", ServerResponse],
  ["server install", ServerResponse],
  ["server update", ServerResponse],
  ["server repair", ServerResponse],
  ["server restart", ServerResponse],
  ["server uninstall", ServerResponse],
  ["remote", TextResponse],
  ["remote add", RemoteResponse],
  ["remote list", RemoteListResponse],
  ["remote status", RemoteStatusResponse],
  ["remote use", RemoteUseResponse],
  ["remote token", RemoteResponse],
  ["remote remove", RemoteRemoveResponse],
  ["remote route", TextResponse],
  ["remote route add", RemoteResponse],
  ["remote route remove", RemoteResponse],
  ["remote route reorder", RemoteResponse],
]);

const inputSchemas = new Map<string, Schema.Constraint>([
  ["add-input", CreateTask],
  ["batch-edit-input", BatchEditRequest],
  ["import-item", ImportItem],
  ["attach-many-input", AttachManyInputSchema],
  ["list-input", TaskFilters],
  ["rm-input", DeleteTask],
  ["depend-input", DependRequest],
  ["undepend-input", DependRequest],
  ["batch-depend-input", BatchEdgeRequest],
  ["token-issue-input", TokenOptions],
  ["upload-attachment-input", UploadAttachment],
  ["skip-input", SkipOccurrence],
  ["parse-input", QuickAddInput],
  ["profiler-ingest-input", IncomingRecordingBatch],
]);

export function schemaOutput(name: string, list: boolean) {
  if (list)
    return {
      generated_at: generatedAt(),
      commands: [...schemas.keys()].sort(),
      inputs: [...inputSchemas.keys()].sort(),
    };
  const schema = schemas.get(name) ?? inputSchemas.get(name);
  if (schema === undefined) return undefined;
  const { schema: root, definitions } = Schema.toJsonSchemaDocument(schema);
  return {
    generated_at: generatedAt(),
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $comment: `${credentialSelection} ${routing}`,
    ...root,
    ...(Object.keys(definitions).length ? { $defs: definitions } : {}),
  };
}

export const withGuide =
  (name: keyof typeof guides) =>
  <Name extends string, Input, ContextInput, E, R>(
    command: Command.Command<Name, Input, ContextInput, E, R>,
  ) => {
    const guide = guides[name];
    const description =
      name === "todo"
        ? `Purpose:\n${guide.purpose}\n\nDefaults and flags:\n${globals.join("\n")}\n\nCommon filters & discovery:\n${rootDiscovery}\n\nExit codes:\n${exitCodes}\n\nExamples:\n${guide.examples.join("\n")}`
        : `Purpose:\n${guide.purpose}\n\nDefaults and flags:\n${guide.flags.length ? guide.flags.join("\n") : "(none — command-specific)"}\n\nExamples:\n${guide.examples.join("\n")}\n\n${globalFlagsReference}\n\nExit codes: ${compactExitCodes}`;
    return command.pipe(
      Command.withDescription(description),
      Command.withShortDescription(guide.purpose),
    );
  };

export function manualPage(name: string) {
  const pages = Object.entries(guides);
  if (name === "index")
    return `# Todo CLI Manual\n\nAvailable manual pages:\n${pages
      .filter(([page]) => page !== "todo")
      .map(([page]) => `- todo man ${page.includes(" ") ? `'${page}'` : page}`)
      .join(
        "\n",
      )}\n\nUse: todo man <command>\n\n## Global flags\n\n${globals.map((flag) => `- ${flag}`).join("\n")}\n\n${credentialSelection}\n\n${routing}\n\n## Agent contract\n\n### Quick filters & discovery\n\n${indexQuickFilters}\n\n${agentContract}\n\n## Exit codes\n\n${exitCodes}\n`;
  const guide = pages.find(([page]) => page === name)?.[1];
  if (!guide) return undefined;
  const needsCredential = [
    "whoami",
    "token",
    "token issue",
    "token list",
    "token revoke",
    "add",
    "list",
    "show",
    "edit",
    "done",
    "cancel",
    "reopen",
    "skip",
    "rm",
    "depend",
    "undepend",
    "graph",
    "batch-depend",
    "batch-edit",
    "import",
    "attach",
    "detach",
    "label-attachment",
    "attach-many",
    "upload-attachment",
    "attachment-image",
    "history",
    "catalog",
    "review",
    "review daily",
    "review weekly",
    "export",
    "sync",
    "sync obsidian",
    "snapshot",
    "snapshot create",
    "snapshot list",
    "snapshot show",
    "snapshot restore",
    "snapshot prune",
    "profile list",
    "profile create",
    "profile delete",
    "lookup",
    "parse",
    "diagnostics",
    "diagnostics rejections",
    "diagnostics import",
    "diagnostics runs",
    "diagnostics show",
    "diagnostics export",
    "diagnostics compare",
    "top",
    "profiler",
    "profiler ingest",
    "profiler runs",
    "profiler show",
    "profiler export",
    "profiler compare",
  ].includes(name);
  const flagLines = guide.flags.length
    ? guide.flags.map((flag) => `- ${flag}`)
    : ["- None (command-specific)"];
  const auth = needsCredential
    ? "A stored credential is required. Credential selection: see todo man index (--credential-profile / --profile)."
    : name === "login"
      ? "Use the Owner passphrase to sign in. Credential selection: see todo man index (--credential-profile / --profile)."
      : name === "logout"
        ? "Credential selection: see todo man index (--credential-profile / --profile)."
        : name === "reset-passphrase"
          ? "No Session required. Requires the macOS login password for this account."
          : name === "init"
            ? "No Session required. The Owner can be configured only once."
            : "No Session required.";
  return `# todo man ${name}\n\n## Synopsis\n\n${guide.synopsis}\n\n## Detailed behavior\n\n${guide.purpose}\n\n## Flags\n\n${[...flagLines, `- ${globalFlagsReference}`].join("\n")}\n\n## Practical examples\n\n${guide.examples.map((example) => `- ${example}`).join("\n")}\n\n## Output contracts\n\n${guide.output}\n\n## Agent contract\n\nWith --format json, writes one JSON object with generated_at (schema: todo schema ${name}). Full contract: todo man index.\n\n## Concurrency\n\n${name === "profile delete" ? "Takes a recovery Snapshot, then rechecks emptiness and the last Profile rule in the deletion transaction. Task History stays. The Profile cannot be restored in place; restore the Snapshot from Settings > Snapshots to recover it. Its name can be reused with a new ID." : name === "batch-edit" ? "Input contains items with task_id and from_version, plus changes with exactly one field. Preview writes nothing. Apply reports each success and Conflict. Reload stale Tasks before applying again." : name === "import" ? "Preview captures from_version. Apply rejects stale Versions per Task. JSON exits 4 for any Conflict, 2 for other rejected Tasks and 0 when all Tasks are accepted. Apply creates an owner Snapshot first." : name === "attach-many" ? "Each Task needs its own from_version. A stale Version rejects that Task with current_version. Attachments for one Task commit together." : ["attach", "detach", "label-attachment"].includes(name) ? "Reads the current Version before writing when --expected-version is omitted, or checks the supplied Version. A Conflict returns the latest Task and the Version to retry with." : ["edit", "done", "cancel", "reopen", "skip", "rm", "move", "copy", "revert", "depend", "undepend", "batch-depend", "upload-attachment"].includes(name) ? "Pass the Task's current Version. A Conflict returns the latest Task and the Version to retry with." : name === "add" ? "A new Task starts at Version 1." : "No Task Versions change."}\n\n## Auth\n\n${auth}\n\n## Exit codes\n\n${compactExitCodes}\n`;
}
