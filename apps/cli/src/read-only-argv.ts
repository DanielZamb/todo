const subcommandRequiredGroups = new Set([
  "config",
  "profile",
  "server",
  "snapshot",
  "profiler",
  "token",
  "review",
  "sync",
  "remote",
]);

const nonReadOnlyFlags = new Set([
  "--wizard",
  "--db",
  "--direct",
  "--require-server",
  "--password",
  "--password-stdin",
  "--force",
  "--expected-version",
  "--title",
  "--desc",
  "--append-desc",
  "--external-id",
  "--due",
  "--scheduled",
  "--recurrence",
  "--energy",
  "--estimate",
  "--source",
  "--depends-on",
  "--attach",
  "--link",
  "--label",
  "--parse",
  "--with-dependencies",
  "--with-tasks",
  "--dependency-fingerprint",
  "--dry-run",
  "--reason",
  "--to",
  "--vault",
  "--file",
  "--mime",
  "--name",
  "--on",
  "--from",
  "--output",
  "--scope",
  "--target-profile",
  "--expires-at",
  "--clear",
]);

/** Returns true when a flag (or its `--no-` negation) carries write, routing, or interactive intent. */
export function isNonReadOnlyFlag(flag: string): boolean {
  if (nonReadOnlyFlags.has(flag)) return true;
  if (flag.startsWith("--no-") && nonReadOnlyFlags.has(`--${flag.slice(5)}`)) {
    return true;
  }
  return false;
}

/** Returns true if parsed flags include any write, routing, or interactive option. */
export function hasNonReadOnlyFlag(
  flags: ReadonlyMap<string, readonly string[]>,
): boolean {
  for (const name of flags.keys()) {
    if (isNonReadOnlyFlag(name)) return true;
  }
  return false;
}

/**
 * Classifies CLI invocations that only print text, read local metadata, or fail without a runnable
 * command/subcommand (P1 f9e70b82 + P3 2c48a8d1) so they never create `<HOME>/.todo` or emit
 * first-run notices.
 */
export function isReadOnlyInvocation(facts: {
  readonly args: readonly string[];
  readonly flags: ReadonlyMap<string, readonly string[]>;
  readonly help: boolean;
  readonly humanHelp: boolean;
  readonly positional: readonly string[];
}): boolean {
  const { args, flags, help, humanHelp, positional } = facts;
  if (args.length === 0 || help || humanHelp) return true;
  if (args.length === 1 && (args[0] === "--version" || args[0] === "-v")) {
    return true;
  }
  const [command, subcommand] = positional;
  if (
    command === "schema" ||
    command === "man" ||
    command === "completion" ||
    command === "whoami" ||
    command === "top"
  ) {
    return true;
  }
  if (
    command === "diagnostics" &&
    (subcommand === undefined ||
      subcommand === "rejections" ||
      subcommand === "runs" ||
      subcommand === "show" ||
      subcommand === "export" ||
      subcommand === "compare")
  ) {
    return true;
  }
  if (
    command === "profiler" &&
    (subcommand === "runs" ||
      subcommand === "show" ||
      subcommand === "export" ||
      subcommand === "compare")
  ) {
    return true;
  }
  if (command === "server" && subcommand === "status") return true;
  if (
    command === "remote" &&
    (subcommand === "list" ||
      subcommand === "status" ||
      (subcommand === "route" && positional.length === 2))
  ) {
    return true;
  }
  if (command === "config" && (subcommand === "show" || subcommand === "get")) {
    return true;
  }

  const dashDash = args.indexOf("--");
  const hasAfterDashDash = dashDash >= 0 && dashDash < args.length - 1;
  if (hasAfterDashDash || hasNonReadOnlyFlag(flags)) return false;
  if (command === undefined) return true;
  return subcommand === undefined && subcommandRequiredGroups.has(command);
}
