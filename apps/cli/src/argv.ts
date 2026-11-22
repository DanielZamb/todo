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
  "--scope",
  "--template",
  "--output",
  "--vault",
  "--file",
  "--to",
]);

/**
 * Whether an invocation only prints text or reads local metadata. Such an invocation writes nothing under the
 * Todo home, the first-run marker included (L3, decisions.md 2026-11-22 04:06; P1 f9e70b82). The set: `--help`
 * or `-h` ahead of a `--`, a bare `todo`, a lone `--version` or `-v`, `--help-human-flag`, `schema`, `man`,
 * and `config show` or `config get`. Anything else, `config set` included, is not read-only, and so is any
 * argv this cannot place.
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
  if (command === "schema" || command === "man") return true;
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
        else if (command === "review" || command === "sync") subcommand ??= arg;
      }
      continue;
    }
    const equals = arg.indexOf("=");
    const name = equals < 0 ? arg : arg.slice(0, equals);
    let value = equals < 0 ? "true" : arg.slice(equals + 1);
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
    const values = flags.get(name);
    if (values) values.push(value);
    else flags.set(name, [value]);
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

  return {
    args,
    command: subcommand === undefined ? command : `${command}.${subcommand}`,
    format,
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
      if (invalidBoolean)
        throw invalidArgs(
          `${invalidBoolean} accepts true only. Use --blocked or --status for another set of Tasks.`,
        );
      if (format === "json" && unknownShort)
        throw invalidArgs(`unknown flag ${unknownShort}; run todo --help`);
    },
  };
}
