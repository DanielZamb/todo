import { invalidArgs } from "./output.ts";

/** Supported shell targets for `todo completion <shell>`. */
export const completionShells = ["bash", "zsh", "fish"] as const;
export type CompletionShell = (typeof completionShells)[number];

/** Top-level CLI commands exposed for shell completion. */
export const completionCommands = [
  {
    name: "init",
    summary: "Initialize the local database and Owner credentials",
  },
  { name: "login", summary: "Sign in and store a credential" },
  { name: "logout", summary: "Revoke the stored session" },
  {
    name: "whoami",
    summary: "Show the authenticated owner, Profile, and expiry",
  },
  { name: "reset-passphrase", summary: "Reset the Owner passphrase" },
  { name: "token", summary: "Manage Profile access tokens" },
  { name: "add", summary: "Create a Task or recurring Series" },
  { name: "parse", summary: "Parse quick-add Task text without saving" },
  { name: "edit", summary: "Edit a Task" },
  { name: "done", summary: "Mark a Task done" },
  { name: "cancel", summary: "Cancel a Task" },
  { name: "reopen", summary: "Reopen a completed or cancelled Task" },
  { name: "skip", summary: "Skip an Occurrence of a recurring Series" },
  { name: "rm", summary: "Delete or purge a Task" },
  { name: "move", summary: "Move Tasks to another Profile" },
  { name: "copy", summary: "Copy Tasks to another Profile" },
  { name: "revert", summary: "Revert an accepted operation" },
  { name: "depend", summary: "Make a Task depend on a blocker" },
  { name: "undepend", summary: "Remove a Task dependency" },
  { name: "batch-depend", summary: "Apply batch dependency updates" },
  { name: "graph", summary: "Inspect Task dependencies and blockers" },
  { name: "batch-edit", summary: "Apply batch field edits across Tasks" },
  { name: "import", summary: "Import Tasks from a JSON document" },
  { name: "attach", summary: "Add a file or URI Attachment to a Task" },
  { name: "detach", summary: "Remove an Attachment from a Task" },
  { name: "label-attachment", summary: "Rename an Attachment label" },
  { name: "attach-many", summary: "Attach items across Tasks in batch" },
  { name: "upload-attachment", summary: "Upload a managed image Attachment" },
  { name: "attachment-image", summary: "Download a managed image Attachment" },
  { name: "list", summary: "List visible Tasks" },
  { name: "show", summary: "Show one Task" },
  { name: "history", summary: "Read Task History" },
  { name: "catalog", summary: "Read incremental Profile Catalog state" },
  { name: "review", summary: "Run daily or weekly review" },
  { name: "export", summary: "Export Profile data" },
  { name: "sync", summary: "Sync notes with external vaults" },
  { name: "snapshot", summary: "Manage recovery Snapshots" },
  { name: "profile", summary: "List, create or delete Profiles" },
  { name: "lookup", summary: "Locate a Task across Profiles" },
  { name: "diagnostics", summary: "Inspect live server Diagnostics" },
  { name: "top", summary: "Watch live server Diagnostics summary" },
  { name: "profiler", summary: "Ingest and inspect profiler recordings" },
  { name: "remote", summary: "Use a Todo server on another computer" },
  { name: "config", summary: "Read or write CLI settings" },
  { name: "man", summary: "Show the CLI manual" },
  { name: "schema", summary: "Publish JSON Schemas" },
  { name: "completion", summary: "Print a shell completion script" },
] as const;

/** Nested subcommands for grouped CLI commands and `completion`. */
export const completionSubcommands = {
  token: [
    { name: "issue", summary: "Issue a Profile access token" },
    { name: "list", summary: "List Profile access tokens" },
    { name: "revoke", summary: "Revoke a Profile access token" },
  ],
  snapshot: [
    { name: "create", summary: "Create a manual recovery Snapshot" },
    { name: "list", summary: "List recovery Snapshots" },
    { name: "show", summary: "Show one Snapshot" },
    { name: "restore", summary: "Restore a recovery Snapshot" },
    { name: "prune", summary: "Prune expired Snapshots" },
  ],
  profile: [
    { name: "list", summary: "List Profiles" },
    { name: "create", summary: "Create another Profile" },
    { name: "use", summary: "Set or clear the default CLI Profile" },
    { name: "delete", summary: "Delete an empty Profile" },
  ],
  diagnostics: [
    { name: "rejections", summary: "List refused access attempts" },
    { name: "import", summary: "Import or dry-run validate a recording batch" },
    { name: "runs", summary: "List visible recorded profiler runs" },
    { name: "show", summary: "Summarize one recorded profiler run" },
    { name: "export", summary: "Export recorded batch pages for a run" },
    { name: "compare", summary: "Compare two comparable recorded runs" },
  ],
  profiler: [
    { name: "ingest", summary: "Ingest or dry-run validate a recording batch" },
    { name: "runs", summary: "List visible recorded profiler runs" },
    { name: "show", summary: "Summarize one recorded profiler run" },
    { name: "export", summary: "Export one recorded batch page for a run" },
    { name: "compare", summary: "Compare two comparable recorded runs" },
  ],
  review: [
    { name: "daily", summary: "Daily review" },
    { name: "weekly", summary: "Weekly review" },
  ],
  sync: [{ name: "obsidian", summary: "Sync Obsidian markdown notes" }],
  remote: [
    { name: "add", summary: "Store a remote host and its routes" },
    { name: "list", summary: "List remote hosts" },
    { name: "status", summary: "Check the routes of a remote host" },
    { name: "use", summary: "Choose the default remote host" },
    { name: "token", summary: "Store an Access Token for a remote host" },
    { name: "remove", summary: "Forget a remote host and its credentials" },
    { name: "route", summary: "Add, remove or reorder routes" },
  ],
  config: [
    { name: "show", summary: "Show CLI settings" },
    { name: "get", summary: "Read a CLI setting" },
    { name: "set", summary: "Set a CLI setting" },
  ],
  completion: [
    { name: "bash", summary: "Bash completion script" },
    { name: "zsh", summary: "Zsh completion script" },
    { name: "fish", summary: "Fish completion script" },
  ],
} as const;

/** Shared/global flags supported across `todo` commands. */
export const completionGlobalFlags = [
  "--format",
  "--profile",
  "--credential-profile",
  "--remote",
  "--db",
  "--no-color",
  "--help-human-flag",
  "--direct",
  "--require-server",
  "--help",
  "-h",
  "--version",
  "-v",
] as const;

/** Validate a shell target for `todo completion`, refusing missing or unsupported values with exit 2. */
export function parseCompletionShell(
  value: string | undefined,
): CompletionShell {
  if (
    value !== undefined &&
    (completionShells as readonly string[]).includes(value)
  ) {
    return value as CompletionShell;
  }
  throw invalidArgs("Unsupported shell; use bash, zsh, or fish.");
}

function bashScript() {
  const commandWords = completionCommands.map(({ name }) => name).join(" ");
  const flagWords = completionGlobalFlags.join(" ");
  const subcommandCases = Object.entries(completionSubcommands)
    .map(([group, items]) => {
      const words = items.map(({ name }) => name).join(" ");
      return `        ${group})\n          COMPREPLY=( $(compgen -W "${words}" -- "\${cur}") )\n          return 0\n          ;;`;
    })
    .join("\n");

  return `# bash completion for todo
_todo_completions() {
  local cur prev
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev=""
  if [ "\${COMP_CWORD}" -gt 0 ]; then
    prev="\${COMP_WORDS[COMP_CWORD-1]}"
  fi

  if [ "\${prev}" = "--format" ]; then
    COMPREPLY=( $(compgen -W "md json table" -- "\${cur}") )
    return 0
  fi

  local cmd=""
  local i=1
  while [ "\${i}" -lt "\${COMP_CWORD}" ]; do
    case "\${COMP_WORDS[\${i}]}" in
      --db|--format|--profile|--credential-profile|--remote)
        i=$((i + 2))
        continue
        ;;
      -*)
        i=$((i + 1))
        continue
        ;;
      *)
        cmd="\${COMP_WORDS[\${i}]}"
        break
        ;;
    esac
  done

  if [ -n "\${cmd}" ]; then
    case "\${cmd}" in
${subcommandCases}
    esac
  fi

  if [[ "\${cur}" == -* ]]; then
    COMPREPLY=( $(compgen -W "${flagWords}" -- "\${cur}") )
    return 0
  fi

  COMPREPLY=( $(compgen -W "${commandWords}" -- "\${cur}") )
  return 0
}

complete -F _todo_completions todo
`;
}

function zshScript() {
  const commandEntries = completionCommands
    .map(({ name, summary }) => `    '${name}:${summary}'`)
    .join("\n");
  const subcommandCases = Object.entries(completionSubcommands)
    .map(([group, items]) => {
      const entries = items
        .map(({ name, summary }) => `'${name}:${summary}'`)
        .join(" ");
      return `        ${group})\n          local -a subcmds\n          subcmds=(${entries})\n          _describe 'subcommand' subcmds\n          ;;`;
    })
    .join("\n");

  return `#compdef todo

_todo() {
  local -a commands global_flags
  commands=(
${commandEntries}
  )
  global_flags=(
    '--format[Output format]:format:(md json table)'
    '--profile[Target profile name]:profile:'
    '--credential-profile[Saved credential profile]:profile:'
    '--remote[Remote host, or local for this computer]:remote:'
    '--db[Database path]:path:_files'
    '--no-color[Disable color output]'
    '--help-human-flag[Print human onboarding text]'
    '--direct[Compatibility routing flag]'
    '--require-server[Require running Todo server]'
    '--help[Show help information]'
    '-h[Show help information]'
    '--version[Show version information]'
    '-v[Show version information]'
  )

  local state
  local -a line
  _arguments -C \\
    $global_flags \\
    '1:command:->cmd' \\
    '*::arg:->args'

  case "$state" in
    cmd)
      _describe 'command' commands
      ;;
    args)
      case "$line[1]" in
${subcommandCases}
      esac
      ;;
  esac
}

if [ "$funcstack[1]" = "_todo" ]; then
  _todo "$@"
else
  compdef _todo todo
fi
`;
}

function fishScript() {
  const commandLines = completionCommands
    .map(
      ({ name, summary }) =>
        `complete -c todo -f -n '__fish_use_subcommand' -a '${name}' -d '${summary}'`,
    )
    .join("\n");
  const subcommandLines = Object.entries(completionSubcommands)
    .flatMap(([group, items]) =>
      items.map(
        ({ name, summary }) =>
          `complete -c todo -f -n '__fish_seen_subcommand_from ${group}' -a '${name}' -d '${summary}'`,
      ),
    )
    .join("\n");
  const flagLines = [
    "complete -c todo -f -l format -x -a 'md json table' -d 'Output format'",
    "complete -c todo -f -l profile -r -d 'Target profile name'",
    "complete -c todo -f -l credential-profile -r -d 'Saved credential profile'",
    "complete -c todo -f -l remote -r -d 'Remote host, or local for this computer'",
    "complete -c todo -l db -r -d 'Database path'",
    "complete -c todo -l no-color -d 'Disable color output'",
    "complete -c todo -l help-human-flag -d 'Print human onboarding text'",
    "complete -c todo -l direct -d 'Compatibility routing flag'",
    "complete -c todo -l require-server -d 'Require running Todo server'",
    "complete -c todo -s h -l help -d 'Show help information'",
    "complete -c todo -s v -l version -d 'Show version information'",
  ].join("\n");

  return `# fish completion for todo
complete -c todo -e

${flagLines}

${commandLines}

${subcommandLines}
`;
}

/** Generate a deterministic shell completion script for bash, zsh, or fish. */
export function completionScript(shell: CompletionShell): string {
  switch (shell) {
    case "bash":
      return bashScript();
    case "zsh":
      return zshScript();
    case "fish":
      return fishScript();
  }
}
