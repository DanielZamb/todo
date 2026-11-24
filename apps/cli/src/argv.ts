import { Flag } from "effect/cli";
import { type Format, invalidArgs } from "./output.ts";

export const booleanFlag = (name: string) =>
  Flag.Boolean(name).pipe(Flag.withDefault(false));

export const sharedFlags = {
  db: Flag.String("db").pipe(Flag.optional),
  format: Flag.Literals("format", ["md", "json", "table"]).pipe(
    Flag.withDefault("md"),
  ),
  profile: Flag.String("profile").pipe(Flag.withDefault("default")),
  credentialProfile: Flag.String("credential-profile").pipe(Flag.optional),
  noColor: booleanFlag("no-color"),
  helpHuman: booleanFlag("help-human-flag"),
  direct: booleanFlag("direct"),
  requireServer: booleanFlag("require-server"),
};

const valueFlags = new Set([
  "--db",
  "--format",
  "--profile",
  "--credential-profile",
  "--username",
  "--password",
  "--title",
  "--desc",
  "--append-desc",
  "--external-id",
  "--project",
  "--priority",
  "--scheduled",
  "--due",
  "--recurrence",
  "--energy",
  "--estimate",
  "--source",
  "--tag",
  "--depends-on",
  "--attach",
  "--link",
  "--label",
  "--parse",
  "--expected-version",
  "--dependency-fingerprint",
  "--order",
  "--status",
  "--attachment",
  "--text",
  "--filter",
  "--prefix",
  "--fields",
  "--scope",
  "--template",
  "--output",
  "--vault",
  "--file",
  "--mime",
  "--name",
  "--to",
  "--port",
  "--on",
  "--from",
  "--reason",
  "--view",
  "--tasks",
  "--project-id",
  "--tag-id",
  "--now",
  "--time-zone",
  "--known-generation",
  "--known-seq",
  "--known-day",
  "--known-stamp",
  "--target-profile",
  "--expires-at",
  "--interval",
  "--cursor",
  "--before",
  "--after",
]);

/**
 * The commands whose second word names the command the trace and the Diagnostics know: `review daily` is `review.daily`, `config show`
 * is `config.show`, and the vocabulary's `profile.*`, `snapshot.*` and `diagnostics.follow` are named the same way.
 */
const commandGroups = new Set([
  "review",
  "sync",
  "config",
  "profile",
  "snapshot",
  "diagnostics",
  "token",
  "server",
  "profiler",
]);

/**
 * The flags that decide which command the trace names (`rm --force` is `purge`, `diagnostics --follow` is `diagnostics.follow`) are read
 * the way the program's own parse reads a Boolean flag, so the traced name is the command that runs. Effect's parser (`cli/internal/
 * parser.ts`, `Primitive.Boolean`): a bare flag is true; `--flag=<word>` or `--flag <word>` (the next argument, when it is one of the
 * words, is consumed as the value) is the word's value; `--no-flag` is false; any other word, a repeated flag or `--no-flag=<word>` is a
 * refusal before anything runs. The words are `Schema.TrueLiterals` and `Schema.FalseLiterals`.
 */
const trueWords = new Set(["true", "yes", "on", "1", "y"]);
const falseWords = new Set(["false", "no", "off", "0", "n"]);
const tracedFlags = new Set(["--force", "--follow"]);

/**
 * Whether an invocation only prints text or reads local metadata without writing under the Todo home,
 * the first-run marker included (L3, decisions.md 2026-11-22 04:06; P1 f9e70b82). The set: `--help`
 * or `-h` ahead of a `--`, a bare `todo`, a lone `--version` or `-v`, `--help-human-flag`, `schema`, `man`,
 * `completion`, `server status`, `whoami`, `diagnostics`, `top`, `profiler runs|show|export|compare`, and `config show` or
 * `config get`. Anything else, `config set` and `profiler ingest` included, is not read-only, and so is any argv this cannot place.
 */
function readOnlyInvocation(facts: {
  readonly args: readonly string[];
  readonly help: boolean;
  readonly humanHelp: boolean;
  readonly positional: readonly string[];
}) {
  const { args, help, humanHelp, positional } = facts;
  if (args.length === 0 || help || humanHelp) return true;
  if (args.length === 1 && (args[0] === "--version" || args[0] === "-v"))
    return true;
  const [command, subcommand] = positional;
  if (
    command === "schema" ||
    command === "man" ||
    command === "completion" ||
    command === "whoami" ||
    command === "diagnostics" ||
    command === "top"
  )
    return true;
  if (
    command === "profiler" &&
    (subcommand === "runs" ||
      subcommand === "show" ||
      subcommand === "export" ||
      subcommand === "compare")
  )
    return true;
  if (command === "server" && subcommand === "status") return true;
  return (
    command === "config" && (subcommand === "show" || subcommand === "get")
  );
}

export function prepareArgv(input: readonly string[]) {
  const args = input[0] === "help" ? [...input.slice(1), "--help"] : [...input];
  const flags = new Map<string, string[]>();
  let ambiguous: string | undefined;
  let command: string | undefined;
  let subcommand: string | undefined;
  let help = false;
  const positional: string[] = [];
  let invalidBoolean: string | undefined;
  let unknownShort: string | undefined;
  let mermaidReplace: { index: number; equals: boolean } | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === undefined || arg === "--") break;
    if (arg === "--help" || arg === "-h") help = true;
    if (!arg.startsWith("--")) {
      if (
        /^-[^-]/u.test(arg) &&
        !/^-\d+(?:\.\d+)?$/u.test(arg) &&
        arg !== "-h" &&
        arg !== "-v"
      )
        unknownShort ??= arg;
      if (!arg.startsWith("-")) {
        positional.push(arg);
        if (command === undefined) command = arg;
        else if (commandGroups.has(command)) subcommand ??= arg;
      }
      continue;
    }
    const equals = arg.indexOf("=");
    const name = equals < 0 ? arg : arg.slice(0, equals);
    let value = equals < 0 ? "true" : arg.slice(equals + 1);
    if (name === "--format" && mermaidReplace === undefined) {
      if (equals >= 0 && value === "mermaid")
        mermaidReplace = { index, equals: true };
      else if (equals < 0 && args[index + 1] === "mermaid")
        mermaidReplace = { index: index + 1, equals: false };
    }
    if (name === "--parse" && command === "add") {
      let end = equals < 0 ? index + 1 : index;
      const first = equals < 0 ? args[end] : value;
      if (first !== undefined && (equals >= 0 || !first.startsWith("--"))) {
        const words = [first];
        while (args[end + 1] !== undefined && !args[end + 1]?.startsWith("-")) {
          words.push(args[++end] ?? "");
        }
        value = words.join(" ");
        args.splice(index, end - index + 1, `--parse=${value}`);
      }
    }
    if (
      ["--ready", "--blocked"].includes(name) &&
      (value === "false" || (equals < 0 && args[index + 1] === "false"))
    )
      invalidBoolean ??= name;
    if (
      equals < 0 &&
      valueFlags.has(name) &&
      !args[index]?.startsWith("--parse=")
    ) {
      const next = args[index + 1];
      if (next?.startsWith("--")) ambiguous ??= name;
      value = next ?? "true";
      if (next !== undefined && next !== "--" && !next.startsWith("--")) {
        if (next.startsWith("-")) args.splice(index, 2, `${name}=${next}`);
        else index++;
      }
    }
    let key = name;
    if (tracedFlags.has(name)) {
      const next = args[index + 1];
      if (
        equals < 0 &&
        next !== undefined &&
        (trueWords.has(next) || falseWords.has(next))
      ) {
        value = next;
        index++;
      }
    } else if (
      name.startsWith("--no-") &&
      tracedFlags.has(`--${name.slice(5)}`)
    ) {
      key = `--${name.slice(5)}`;
      value = equals < 0 ? "false" : "invalid";
    }
    if (tracedFlags.has(key))
      value = trueWords.has(value)
        ? "true"
        : falseWords.has(value)
          ? "false"
          : value;
    const values = flags.get(key);
    if (values) values.push(value);
    else flags.set(key, [value]);
  }

  const formats = flags.get("--format") ?? [];
  const first = formats[0];
  const format: Format =
    first === "json" || (formats.length > 1 && formats.includes("json"))
      ? "json"
      : first === "table"
        ? "table"
        : "md";
  const enabled = (name: string) => flags.get(name)?.includes("true");
  const humanHelp = enabled("--help-human-flag");
  // A traced flag counts only when the parse would run the command with it: once, and true.
  const once = (name: string) => {
    const values = flags.get(name);
    return values?.length === 1 && values[0] === "true";
  };

  // `rm --force` is the permanent delete, and `diagnostics --follow` is the stream of the same command: each is a command of its own
  // in the Diagnostics' vocabulary (`purge`, `diagnostics.follow`).
  const traced =
    subcommand === undefined ? command : `${command}.${subcommand}`;
  const named =
    traced === "rm" && once("--force")
      ? "purge"
      : traced === "diagnostics" && once("--follow")
        ? "diagnostics.follow"
        : traced;
  const graphMermaid =
    named === "graph" && formats.length === 1 && first === "mermaid";
  if (graphMermaid && mermaidReplace) {
    args[mermaidReplace.index] = mermaidReplace.equals ? "--format=md" : "md";
  }

  return {
    args,
    command: named,
    format,
    graphMermaid,
    humanHelp,
    readOnly: readOnlyInvocation({
      args,
      help,
      humanHelp: humanHelp === true,
      positional,
    }),
    direct: enabled("--direct") ?? false,
    requireServer: enabled("--require-server") ?? false,
    validate() {
      for (const selector of ["--profile", "--credential-profile"]) {
        if (flags.get(selector)?.includes(""))
          throw invalidArgs(`${selector} must name a Profile`);
      }
      if (formats.length > 1)
        throw invalidArgs("--format can be supplied only once");
      if (enabled("--direct") && enabled("--require-server"))
        throw invalidArgs(
          "--direct and --require-server are mutually exclusive",
        );
      if (ambiguous)
        throw invalidArgs(
          `${ambiguous} requires a value; use ${ambiguous}=<value> for a value starting with --`,
        );
      if (
        named === "list" &&
        !help &&
        !humanHelp &&
        (flags.has("--all") || flags.has("--no-all"))
      ) {
        const flag = flags.has("--all") ? "--all" : "--no-all";
        throw invalidArgs(
          `Unrecognized flag: ${flag} in command todo list. Bare todo list (or todo list --status all) already returns all statuses.`,
        );
      }
      if (invalidBoolean)
        throw invalidArgs(
          `${invalidBoolean} accepts true only. Use --blocked or --status for another set of Tasks.`,
        );
      if (format === "json" && unknownShort)
        throw invalidArgs(`unknown flag ${unknownShort}; run todo --help`);
    },
  };
}
