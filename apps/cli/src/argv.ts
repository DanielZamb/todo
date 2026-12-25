import { Flag } from "effect/cli";
import { unrecognizedFlagHint } from "./flag-hints.ts";
import { type Format, invalidArgs } from "./output.ts";
import { isReadOnlyInvocation } from "./read-only-argv.ts";

export const booleanFlag = (name: string) =>
  Flag.Boolean(name).pipe(Flag.withDefault(false));

export const sharedFlags = {
  db: Flag.String("db").pipe(Flag.optional),
  format: Flag.Literals("format", ["md", "json", "table"]).pipe(
    Flag.withDefault("md"),
  ),
  profile: Flag.String("profile").pipe(Flag.withDefault("default")),
  credentialProfile: Flag.String("credential-profile").pipe(Flag.optional),
  remote: Flag.String("remote").pipe(Flag.optional),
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
  "--remote",
  "--position",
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
  "--server",
  "--run",
  "--cursor",
  "--before",
  "--after",
  // The parser's own, which every command takes.
  "--log-level",
  "--completions",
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
  "remote",
]);
const remoteAliases = new Map([
  ["link", "add"],
  ["unlink", "remove"],
]);

/**
 * The flags that decide which command the trace names (`rm --force` is `purge`, `diagnostics --follow` is `diagnostics.follow`), and those
 * that may stand before the command (`--no-color true add`), are read the way the program's own parse reads a Boolean flag, so the traced name is the command that runs. Effect's parser (`cli/internal/
 * parser.ts`, `Primitive.Boolean`): a bare flag is true; `--flag=<word>` or `--flag <word>` (the next argument, when it is one of the
 * words, is consumed as the value) is the word's value; `--no-flag` is false; any other word, a repeated flag or `--no-flag=<word>` is a
 * refusal before anything runs. The words are `Schema.TrueLiterals` and `Schema.FalseLiterals`.
 */
const trueWords = new Set(["true", "yes", "on", "1", "y"]);
const falseWords = new Set(["false", "no", "off", "0", "n"]);
/** With each Boolean flag that may stand before the command, whose word would else be taken for the command. */
const booleanValueFlags = new Set([
  "--force",
  "--follow",
  "--wizard",
  "--no-color",
  "--help-human-flag",
  "--direct",
  "--require-server",
]);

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
    if (booleanValueFlags.has(name)) {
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
      booleanValueFlags.has(`--${name.slice(5)}`)
    ) {
      key = `--${name.slice(5)}`;
      value = equals < 0 ? "false" : "invalid";
    }
    if (booleanValueFlags.has(key))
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

  // `remote route add` is the one group inside a group, and `remote link` is another word for `remote add`.
  if (command === "remote" && subcommand !== undefined)
    subcommand =
      subcommand === "route" && positional[2] !== undefined
        ? `route.${positional[2]}`
        : (remoteAliases.get(subcommand) ?? subcommand);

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
    help,
    hasExplicitProfile: flags.has("--profile"),
    /** The command names its server itself, so the default remote host does not apply. */
    namesServer: ["--remote", "--db", "--server"].some((name) =>
      flags.has(name),
    ),
    graphMermaid,
    humanHelp,
    readOnly: isReadOnlyInvocation({
      args,
      flags,
      help,
      humanHelp: humanHelp === true,
      positional,
    }),
    wizard: enabled("--wizard") ?? false,
    noColor: enabled("--no-color") ?? false,
    direct: enabled("--direct") ?? false,
    requireServer: enabled("--require-server") ?? false,
    validate() {
      for (const selector of ["--profile", "--credential-profile"]) {
        if (flags.get(selector)?.includes(""))
          throw invalidArgs(`${selector} must name a Profile`);
      }
      if (flags.get("--db")?.includes(""))
        throw invalidArgs("--db must name a database file");
      const remotes = flags.get("--remote") ?? [];
      if (remotes.includes(""))
        throw invalidArgs("--remote must name a remote host");
      if (
        command === "server" &&
        remotes.some((name) => name.toLowerCase() !== "local")
      )
        throw invalidArgs(
          "todo server manages the server on this computer; it cannot be combined with --remote.",
        );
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
      if (!help && !humanHelp && format === "json" && enabled("--wizard")) {
        throw invalidArgs(
          "--wizard is interactive; omit it with --format json",
        );
      }
      if (!help && !humanHelp) {
        const hint = unrecognizedFlagHint({ command: traced, flags });
        if (hint !== undefined) throw invalidArgs(hint);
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
