import {
  BatchEdgeRequest,
  BatchEditRequest,
  CreateTask,
  DeleteTask,
  DependRequest,
  ImportItem,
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
  attachmentImageGuides,
  UploadAttachmentResponse15,
} from "./attachment-image-shape.ts";
import {
  AttachManyInputSchema,
  AttachManyReport15,
  AttachmentCommandResponse15,
  attachmentGuides,
} from "./attachment-shape.ts";
import { BatchEditReport15, bulkGuides, ImportReport15 } from "./bulk-shape.ts";
import { CatalogResponse15, catalogGuide } from "./catalog-shape.ts";
import { WriteMode } from "./config.ts";
import {
  BatchEdgeReport15,
  dependencyGuides,
  EdgeReport15,
  GraphReport15,
} from "./dependency-shape.ts";
import { CliErrorResponse } from "./error-shape.ts";
import { ObsidianResponse } from "./obsidian-note.ts";
import { generatedAt } from "./output.ts";
import { OperationPosition15, pickInOrder } from "./output-shapes.ts";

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
  ProfileDeletionReport15,
  ProfileListResponse15,
  profileGuides,
} from "./profile-shape.ts";
import { RemoveResponse } from "./remove-shape.ts";
import {
  SnapshotListResponse,
  SnapshotPruneResponse,
  SnapshotResponse,
  SnapshotRestoreResponse,
  snapshotGuides,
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
  tokenGuides,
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
  "--no-color (default false)",
  "--help-human-flag (default false)",
  "--direct | --require-server",
];
const exitCodes =
  "0 success\n1 runtime failure\n2 validation or usage\n3 not found or auth missing\n4 Conflict";
const initSynopsis =
  "todo init [--username <name>] [--password <passphrase> | --password-stdin]";

function reference(
  purpose: string,
  synopsis: string,
  flags: readonly string[] = [],
  output = "JSON returns generated_at and the command result.",
  examples: readonly string[] = [synopsis],
) {
  return { purpose, synopsis, flags, output, examples };
}

const versionFlag =
  "--expected-version <N> (positive integer from the current Task)";
const taskFlags = [
  "--desc <text>",
  "--external-id <value>",
  "--project <name>",
  "--priority P1|P2|P3|P4",
  "--scheduled <date or time>",
  "--due <date or time>",
  "--recurrence <JSON>",
  "--energy 1|2|3|4|5",
  "--estimate <minutes>",
  "--source manual|agent|import",
  "--tag <name> (repeatable)",
];
const changeOutput =
  "JSON returns generated_at, task and operation_position when the command commits History.";
const guides = {
  todo: reference("Manage Tasks in a Profile.", "todo <command>"),
  init: reference(
    "Initialize the database and selected Profile. Optionally configure the single owner's passphrase.",
    initSynopsis,
    [
      "--username <name> (default unset, compatibility flag)",
      "--password <passphrase> (default unset, bootstrap owner; visible in shell history and process lists, prefer --password-stdin)",
      "--password-stdin (default false, reads the first line of stdin)",
    ],
    "md and table print initialized. json returns generated_at and status, with operation_position when Owner setup commits History.",
    [
      "printf '%s\\n' \"$TODO_PASSPHRASE\" | todo init --password-stdin",
      "todo init --profile personal",
    ],
  ),
  login: reference(
    "Authenticate the Owner and save a private Session for the credential Profile.",
    "todo login [--username <name>] [--password-stdin]",
    [
      "--username <name> (compatibility flag)",
      "--password-stdin (read the first line on stdin instead of the masked prompt)",
    ],
    "JSON returns generated_at, owner, profile and expires_at. Markdown and table report the Session expiration.",
    [
      "todo login --profile work",
      "todo login --password-stdin --profile work --credential-profile personal",
    ],
  ),
  logout: reference(
    "Revoke the selected Session and remove its local file after successful sign-out.",
    "todo logout",
    [],
    "JSON returns generated_at and status logged_out. Markdown and table print logged out.",
  ),
  "reset-passphrase": reference(
    "Verify the macOS account login password, replace the Owner passphrase, end any sign-in lock, and revoke every Session.",
    "todo reset-passphrase [--password-stdin]",
    [
      "--password-stdin (read the macOS account password on the first line and the new owner passphrase on the second)",
    ],
    "JSON returns generated_at, status passphrase_reset and sessions_revoked. Markdown and table report how many Sessions were revoked.",
    [
      "todo reset-passphrase",
      'printf \'%s\\n%s\\n\' "$MAC_PASSWORD" "$NEW_PASSPHRASE" | todo reset-passphrase --password-stdin --format json',
    ],
  ),
  ...tokenGuides,
  add: reference(
    "Create a Task in the selected Profile. Literal words form the title.",
    "todo add <title...> [flags] | todo add --parse <text...> [flags]",
    [
      "--parse <text> (opt in to Quick add)",
      ...taskFlags,
      "--depends-on <id> (repeatable)",
      "--attach <path> (repeatable)",
      "--link <URI> (repeatable)",
      "--label <text> (label for the supplied Attachments)",
    ],
    changeOutput,
    [
      "todo add Pay rent --priority P1 --due 2030-01-01",
      "todo add 'Ship CLI' --project work --tag cli --format json",
    ],
  ),
  list: reference(
    "List visible Tasks in the selected Profile. Filters combine.",
    "todo list [filters]",
    [
      "--status open|closed|done|cancelled|snoozed",
      "--project <name>",
      "--tag <name> (repeatable, matches every supplied Tag)",
      "--priority P1|P2|P3|P4",
      "--today | --overdue | --inbox",
      "--due YYYY-MM-DD|none",
      "--scheduled YYYY-MM-DD|none",
      "--attachment <text>",
      "--text <query>",
      "--filter <typed words>",
      "--prefix <hex>",
      "--energy 1|2|3|4|5|none",
      "--estimate <minutes>|none",
      "--ready",
      "--blocked",
      "--order topo|lightest",
    ],
    "JSON always returns tasks and includes supplied filters. Markdown and table show the Task id and Version in every row.",
    [
      "todo list --status open --format json",
      "todo list --inbox --project Work",
      "todo list --filter 'p1 #ops' --text 'renewal' --format json",
    ],
  ),
  show: reference(
    "Show one visible Task.",
    "todo show <task-id>",
    [],
    "JSON returns generated_at and task.",
    ["todo show TASK --format json"],
  ),
  edit: reference(
    "Edit the supplied Task fields. Other fields keep their values.",
    "todo edit <task-id> --expected-version <N> [flags]",
    [versionFlag, "--title <title>", ...taskFlags],
    changeOutput,
    ["todo edit TASK --title Updated --expected-version 1"],
  ),
  done: reference(
    "Complete a Task.",
    "todo done <task-id> --expected-version <N>",
    [versionFlag],
    changeOutput,
    ["todo done TASK --expected-version 2"],
  ),
  cancel: reference(
    "Cancel a Task.",
    "todo cancel <task-id> --expected-version <N>",
    [versionFlag],
    changeOutput,
    ["todo cancel TASK --expected-version 2"],
  ),
  reopen: reference(
    "Reopen a completed or cancelled Task.",
    "todo reopen <task-id> --expected-version <N>",
    [versionFlag],
    changeOutput,
    ["todo reopen TASK --expected-version 3"],
  ),
  skip: reference(
    "Skip an open or snoozed Occurrence of a recurring Series, cancelling it and materializing its next Occurrence when one exists.",
    "todo skip <task-id> --expected-version <N>",
    [versionFlag],
    changeOutput,
    ["todo skip TASK --expected-version 3 --format json"],
  ),
  rm: reference(
    "Delete a Task recoverably. The --force form is reserved for Purge of an already deleted Task.",
    "todo rm <task-id> --expected-version <N> [--with-dependencies] [--dry-run] [--force]",
    [
      versionFlag,
      "--dry-run (preview without writing)",
      "--with-dependencies (confirm removing incident Dependencies)",
      "--dependency-fingerprint <sha256> (fingerprint from preview)",
      "--force (Purge an already deleted Task)",
    ],
    "JSON returns the Task and the Delete report. Confirm a preview with confirm_from_version and dependency_fingerprint. Interactive Markdown can prompt before it removes Dependencies.",
    [
      "todo rm TASK --expected-version 3 --dry-run",
      "todo rm TASK --expected-version 3 --with-dependencies --dependency-fingerprint SHA256",
    ],
  ),
  move: reference(
    "Move Tasks to another Profile. Move keeps the external id and rejects an id already present in the destination. Project and Tags resolve by name. Occurrences become plain Tasks.",
    "todo move <id>... --to <profile> [--dry-run]",
    [
      "--to <profile> (required)",
      "--project <name>",
      "--tag <name>",
      "--status open|done|cancelled|snoozed",
      "--priority P1|P2|P3|P4",
      "--today",
      "--overdue",
      "--inbox",
      "--dry-run",
      "--expected-version <N> (optional, otherwise uses selected Versions)",
    ],
    "One JSON object contains generated_at, dry_run and per-Task results with source_id, target_id and outcome. A moved Occurrence is reported explicitly. Markdown is the default. Each Task is atomic: a Conflict reports current_version and exits 4, and other Tasks in the batch may succeed. Dry-run checks the same rules without changing Tasks or History.",
    [
      "todo move --project Launch --to work --dry-run --format json",
      "todo move task-id --to work --format json",
    ],
  ),
  copy: reference(
    "Copy Tasks to another Profile. Copy clears the external id and records source provenance; the destination must be a different Profile. Project and Tags resolve by name. Occurrences become plain Tasks.",
    "todo copy <id>... --to <profile> [--dry-run]",
    [
      "--to <profile> (required)",
      "--project <name>",
      "--tag <name>",
      "--status open|done|cancelled|snoozed",
      "--priority P1|P2|P3|P4",
      "--today",
      "--overdue",
      "--inbox",
      "--dry-run",
      "--expected-version <N> (optional, otherwise uses selected Versions)",
    ],
    "One JSON object contains generated_at, dry_run and per-Task results with source_id, target_id and outcome. A copied Occurrence is reported explicitly. Markdown is the default. Each Task is atomic: a Conflict reports current_version and exits 4, and other Tasks in the batch may succeed. Dry-run checks the same rules without changing Tasks or History.",
    [
      "todo copy --project Launch --to work --dry-run --format json",
      "todo copy task-id --to work --format json",
    ],
  ),
  revert: reference(
    "Revert an accepted operation against the current Task Version. The operation identifies the Task, or the dependent for DependencyAdded and DependencyRemoved. Purged content cannot be recovered.",
    "todo revert <seq> --expected-version N",
    [versionFlag],
    "JSON returns the Task as todo show does, after the inverse commits.",
    ["todo revert 42 --expected-version 3 --format json"],
  ),
  ...dependencyGuides,
  ...bulkGuides,
  ...attachmentGuides,
  ...attachmentImageGuides,
  history: reference(
    "Read accepted and rejected Task History.",
    "todo history <task-id>",
    [],
    "JSON returns generated_at and entries with raw event snapshots. Markdown and table show sequence, operation, outcome, Versions, time and reason.",
    ["todo history TASK --format json"],
  ),
  catalog: catalogGuide,
  review: reference(
    "Review Tasks for daily or weekly planning.",
    "todo review daily|weekly",
    [],
    "Markdown groups open Tasks. Table and JSON show all visible Tasks in planning order.",
    ["todo review daily", "todo review weekly --format json"],
  ),
  "review daily": reference(
    "Review open Tasks for the current Planning day.",
    "todo review daily",
    [],
    "Markdown groups Overdue, Scheduled, and Inbox. Table and JSON show all visible Tasks in planning order. JSON includes filters.review.",
  ),
  "review weekly": reference(
    "Review open Tasks for the next seven days, stale Inbox Tasks, and missing metadata.",
    "todo review weekly",
    [],
    "Markdown groups Overdue, Scheduled through six days after today, Inbox Tasks older than seven days, and Missing Metadata. Table and JSON show all visible Tasks in planning order. JSON includes filters.review.",
  ),
  export: reference(
    "Export selected Tasks to stdout or a file.",
    "todo export [--scope <scope>] [--template <template>] [--output <file>]",
    [
      "--scope today|weekly|project:<name>|id:<task-id>|all (default all)",
      "--template default|jira-context (default default)",
      "--output <file> (default stdout)",
    ],
    "Markdown and table render the selected template. JSON includes generated_at, filters, and Tasks with depends_on when nonempty. With --output, Markdown and table print the path, while JSON prints the same content it writes to the file.",
    [
      "todo export --scope project:Launch --template jira-context",
      "todo export --scope id:TASK --output task.md",
      "todo export --format json",
    ],
  ),
  sync: reference(
    "Write a one-way Task projection to an Obsidian vault.",
    "todo sync obsidian --vault <path> [--file <relative-path>]",
    [
      "--vault <path> (required)",
      "--file <relative-path> (default Todo/CLI Tasks.md)",
    ],
    "Replaces the managed Markdown block and preserves surrounding text.",
  ),
  "sync obsidian": reference(
    "Write the selected Profile's Tasks to an Obsidian note inside the canonical vault.",
    "todo sync obsidian --vault <path> [--file <relative-path>]",
    [
      "--vault <path> (required and nonempty)",
      "--file <relative-path> (default Todo/CLI Tasks.md)",
    ],
    "Dependencies add full Task id blocks, same-note links and a Mermaid graph. JSON returns generated_at and path, plus outside_projection ids when needed. Markdown and table print the path. Absolute or out-of-vault file paths exit 2.",
    [
      "todo sync obsidian --vault ./vault",
      "todo sync obsidian --vault ./vault --file Tasks.md",
    ],
  ),
  ...snapshotGuides,
  ...profileGuides,
  parse: reference(
    "Parse quick-add Task text through the server without creating a Task.",
    "todo parse <text...>",
    [],
    "JSON returns generated_at, title, due_at, scheduled_at, priority, tags, and project. Markdown and table print the parsed fields.",
    [
      "todo parse Buy milk tomorrow p1 #home",
      "todo parse 'Review PR @work due:2030-11-25' --format json",
    ],
  ),
  config: reference(
    "Read or write CLI settings.",
    "todo config show | get | set",
  ),
  "config show": reference("Show CLI settings.", "todo config show"),
  "config get": reference("Read a CLI setting.", "todo config get <key>"),
  "config set": reference(
    "Set a CLI setting.",
    "todo config set <key> <value>",
    [],
    "Set db.path or write-mode. write-mode accepts automatic, direct or server.",
  ),
  man: reference(
    "Show the manual index or a command's detailed reference.",
    "todo man [command]",
  ),
  schema: reference(
    "Publish the JSON Schema for a command's JSON success response or the shared error response.",
    "todo schema <command> | todo schema --list",
    ["--list (list command and input schema names)"],
    "Always prints one JSON object.",
  ),
  completion: reference(
    "Print a shell completion script for bash, zsh, or fish.",
    "todo completion <bash|zsh|fish>",
    [],
    "Markdown and table print the raw shell completion script. JSON returns generated_at and text.",
    [
      "todo completion bash",
      "todo completion zsh",
      "todo completion fish",
      "todo completion zsh --format json",
    ],
  ),
};

const schemas = new Map<string, Schema.Constraint>([
  ["config", TextResponse],
  ["config get", ConfigResponse],
  ["config set", StatusResponse],
  ["config show", ConfigResponse],
  ["error", CliErrorResponse],
  ["login", LoginResponse],
  ["logout", InitResponse],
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
  ["graph", GraphReport15],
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
  ["profile delete", ProfileDeletionReport15],
  ["parse", ParseResponse15],
  ["help", TextResponse],
  ["init", InitResponse],
  ["man", TextResponse],
  ["schema", SchemaDocument],
  ["completion", TextResponse],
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
    return command.pipe(
      Command.withDescription(
        `Purpose:\n${guide.purpose}\n\nDefaults and flags:\n${[...globals, ...guide.flags].join("\n")}\n\nExit codes:\n${exitCodes}\n\nExamples:\n${guide.examples.join("\n")}`,
      ),
      Command.withShortDescription(guide.purpose),
    );
  };

export function manualPage(name: string) {
  const pages = Object.entries(guides);
  if (name === "index")
    return `# Todo CLI Manual\n\nAvailable manual pages:\n${pages
      .filter(([name]) => name !== "todo")
      .map(([name]) => `- todo man ${name.includes(" ") ? `'${name}'` : name}`)
      .join(
        "\n",
      )}\n\nUse: todo man <command>\n\n## Agent contract\n\n${agentContract}\n\n## Exit codes\n\n${exitCodes}\n`;
  const guide = pages.find(([page]) => page === name)?.[1];
  if (!guide) return undefined;
  const needsCredential = [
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
    "profile delete",
    "lookup",
    "parse",
  ].includes(name);
  return `# todo man ${name}\n\n## Synopsis\n\n${guide.synopsis}\n\n## Detailed behavior\n\n${guide.purpose}\n\n## Flags\n\n${[...globals, ...guide.flags].map((flag) => `- ${flag}`).join("\n")}\n\n## Output contracts\n\n${guide.output}\n\n## Agent contract\n\n${agentContract}\n\n## Concurrency\n\n${name === "profile delete" ? "Takes a recovery Snapshot, then rechecks emptiness and the last Profile rule in the deletion transaction. Task History stays. The Profile cannot be restored in place; restore the Snapshot from Settings > Snapshots to recover it. Its name can be reused with a new ID." : name === "batch-edit" ? "Input contains items with task_id and from_version, plus changes with exactly one field. Preview writes nothing. Apply reports each success and Conflict. Reload stale Tasks before applying again." : name === "import" ? "Preview captures from_version. Apply rejects stale Versions per Task. JSON exits 4 for any Conflict, 2 for other rejected Tasks and 0 when all Tasks are accepted. Apply creates an owner Snapshot first." : name === "attach-many" ? "Each Task needs its own from_version. A stale Version rejects that Task with current_version. Attachments for one Task commit together." : ["attach", "detach", "label-attachment"].includes(name) ? "Reads the current Version before writing when --expected-version is omitted, or checks the supplied Version. A Conflict returns the latest Task and the Version to retry with." : ["edit", "done", "cancel", "reopen", "skip", "rm", "move", "copy", "revert", "depend", "undepend", "batch-depend", "upload-attachment"].includes(name) ? "Pass the Task's current Version. A Conflict returns the latest Task and the Version to retry with." : name === "add" ? "A new Task starts at Version 1." : "No Task Versions change."}\n\n## Auth\n\n${needsCredential ? `A stored credential is required. ${credentialSelection}` : name === "login" ? `Use the Owner passphrase to sign in. ${credentialSelection}` : name === "logout" ? credentialSelection : name === "reset-passphrase" ? "No Session required. Requires the macOS login password for this account." : name === "init" ? "No Session required. The Owner can be configured only once." : "No Session required."}\n\n## Practical examples\n\n${guide.examples.map((example) => `- ${example}`).join("\n")}\n\n## Exit codes\n\n${exitCodes}\n`;
}
