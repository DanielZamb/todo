import { OperationPosition } from "@todo/contract";
import { Schema } from "effect";
import { Command } from "effect/cli";
import { WriteMode } from "./config.ts";
import { ErrorResponse, generatedAt } from "./output.ts";

export const StatusResponse = Schema.Struct({
  dry_run: Schema.optionalKey(Schema.Boolean),
  generated_at: Schema.String,
  status: Schema.String,
});

export const InitResponse = Schema.Struct({
  ...StatusResponse.fields,
  operation_position: Schema.optionalKey(OperationPosition),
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

const agentContract =
  'With --format json, each command writes one JSON object to stdout with generated_at. Diagnostics go to stderr. Errors use {"generated_at","code","message","exit_code","exit_meaning","details"?} on stdout. The --format flag can be supplied only once. Run todo schema --list to discover command names, todo schema <command> for its JSON Schema, or todo schema error for errors.';
const credentialSelection =
  "An explicitly empty --profile or --credential-profile is a usage error before prompts, authentication or Profile creation.";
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
};

const schemas = new Map<string, Schema.Constraint>([
  ["config", TextResponse],
  ["config get", ConfigResponse],
  ["config set", StatusResponse],
  ["config show", ConfigResponse],
  ["error", ErrorResponse],
  ["help", TextResponse],
  ["init", InitResponse],
  ["man", TextResponse],
  ["schema", Schema.Union([SchemaResponse, SchemaListResponse])],
]);

export function schemaOutput(name: string, list: boolean) {
  if (list)
    return {
      generated_at: generatedAt(),
      commands: [...schemas.keys()].sort(),
      inputs: [],
    };
  const schema = schemas.get(name);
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
  return `# todo man ${name}\n\n## Synopsis\n\n${guide.synopsis}\n\n## Detailed behavior\n\n${guide.purpose}\n\n## Flags\n\n${[...globals, ...guide.flags].map((flag) => `- ${flag}`).join("\n")}\n\n## Output contracts\n\n${guide.output}\n\n## Agent contract\n\n${agentContract}\n\n## Concurrency\n\n${name === "init" ? "Initialization does not mutate Task Versions." : "No Task Versions change."}\n\n## Auth\n\nNo Session required.${name === "init" ? " The owner can be configured only once." : ""}\n\n## Practical examples\n\n${guide.examples.map((example) => `- ${example}`).join("\n")}\n\n## Exit codes\n\n${exitCodes}\n`;
}
