import { attachmentImageGuides } from "./attachment-image-shape.ts";
import { attachmentGuides } from "./attachment-shape.ts";
import { bulkGuides } from "./bulk-shape.ts";
import { catalogGuide } from "./catalog-shape.ts";
import { dependencyGuides } from "./dependency-shape.ts";
import { diagnosticsGuides } from "./diagnostics-shape.ts";
import { profileGuides } from "./profile-shape.ts";
import { profilerGuides } from "./profiler-shape.ts";
import { remoteGuides } from "./remote-shape.ts";
import { snapshotGuides } from "./snapshot-shape.ts";
import { tokenGuides } from "./token-shape.ts";

export const initSynopsis =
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

/** Command manual entries paired with CLI command names (order sets `todo man index`). */
export const guides = {
  todo: reference("Manage Tasks in a Profile.", "todo <command>"),
  init: reference(
    "Initialize the database and selected Profile. Optionally configure the single owner's passphrase. A passphrase is accepted once: when the database already has an Owner, use todo login to sign in and todo profile create to add another Profile.",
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
    "Authenticate the Owner of a database that todo init has set up, and save a private Session for the credential Profile. The selected Profile is created if it is missing, except on a remote host.",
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
  whoami: reference(
    "Show the authenticated owner, selected Profile, and Session expiry.",
    "todo whoami",
    [],
    "json returns generated_at, owner, profile, and expires_at. md and table print owner, Profile ID, expiry, remaining lifetime, and a renewal todo login command within 24 hours of expiry. Invalid or missing Sessions return auth_required with the todo login recovery command and exit 3.",
    ["todo whoami", "todo --profile personal whoami"],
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
      "--status all|open|closed|done|cancelled|snoozed (default all)",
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
      "--fields <a,b,...>",
      "--compact",
    ],
    "JSON always returns tasks and includes supplied filters. Markdown and table show the Task id and Version in every row.",
    [
      "todo list --status open --format json",
      "todo list --inbox --project Work",
      "todo list --filter 'p1 #ops' --text 'renewal' --format json",
      "todo list --fields external_id,id,version,status --format table",
    ],
  ),
  show: reference(
    "Show one visible Task. Accepts a full Task id or a unique hex id prefix within the selected Profile.",
    "todo show <task-id>",
    ["--fields <a,b,...>", "--compact"],
    "JSON returns generated_at and task with the full Task id.",
    [
      "todo show TASK --format json",
      "todo show 461b5b5b --format json",
      "todo show 461b5b5b --fields id,version,title --format json",
    ],
  ),
  edit: reference(
    "Edit the supplied Task fields. Other fields keep their values.",
    "todo edit <task-id> --expected-version <N> [flags]",
    [
      versionFlag,
      "--title <title>",
      ...taskFlags,
      "--append-desc <text> (append to description; mutually exclusive with --desc)",
    ],
    changeOutput,
    [
      "todo edit TASK --title Updated --expected-version 1",
      "todo edit TASK --append-desc 'Follow-up note' --expected-version 1",
    ],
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
  ...diagnosticsGuides,
  ...profilerGuides,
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
  server: reference(
    "Inspect and manage the local LaunchAgent server.",
    "todo server status | install | update | repair | restart | uninstall",
  ),
  "server status": reference(
    "Read the managed LaunchAgent server status without modifying files or starting a server.",
    "todo server status [--label <label>]",
    ["--label <label> (default com.todo.server)"],
  ),
  "server install": reference(
    "Install or replace the managed LaunchAgent server.",
    "todo server install [--port <port>] [--label <label>]",
    [
      "--port <port> (0 to 65535, excluding 4310 and 14310; default 4311)",
      "--label <label> (default com.todo.server)",
    ],
  ),
  "server update": reference(
    "Update the installed managed server to the bundled binary using its saved configuration.",
    "todo server update [--label <label>]",
    ["--label <label> (default com.todo.server)"],
  ),
  "server repair": reference(
    "Repair the managed LaunchAgent server using its saved configuration and restart it.",
    "todo server repair [--label <label>]",
    ["--label <label> (default com.todo.server)"],
  ),
  "server restart": reference(
    "Restart the installed managed LaunchAgent server using its saved configuration.",
    "todo server restart [--label <label>]",
    ["--label <label> (default com.todo.server)"],
  ),
  "server uninstall": reference(
    "Stop and uninstall the managed LaunchAgent server while preserving its database and logs.",
    "todo server uninstall [--label <label>]",
    ["--label <label> (default com.todo.server)"],
  ),
  ...remoteGuides,
};
