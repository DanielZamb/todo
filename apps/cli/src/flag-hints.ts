type HintRule = {
  readonly commands?: readonly string[];
  readonly flag: string;
  readonly message: (matchedFlag: string, commandLabel: string) => string;
};

const rules: readonly HintRule[] = [
  {
    commands: ["list"],
    flag: "--all",
    message: (flag) =>
      `Unrecognized flag: ${flag} in command todo list. Bare todo list (or todo list --status all) already returns all statuses.`,
  },
  {
    commands: ["list"],
    flag: "--search",
    message: (flag) =>
      `Unrecognized flag: ${flag} in command todo list. Use --text <query> for full-text search or --filter <typed words> for structured filters (for example: todo list --text "round 3").`,
  },
  {
    commands: ["list"],
    flag: "--query",
    message: (flag) =>
      `Unrecognized flag: ${flag} in command todo list. Use --text <query> for full-text search or --filter <typed words> for structured filters.`,
  },
  {
    commands: ["add"],
    flag: "--title",
    message: (flag) =>
      `Unrecognized flag: ${flag} in command todo add. Pass the title as positional words instead (for example: todo add "Buy milk"), or use todo edit <task-id> --title ... to rename an existing Task.`,
  },
  {
    commands: ["add"],
    flag: "--description",
    message: (flag) =>
      `Unrecognized flag: ${flag} in command todo add. Use --desc <text> instead.`,
  },
  {
    commands: ["edit"],
    flag: "--description",
    message: (flag) =>
      `Unrecognized flag: ${flag} in command todo edit. Use --desc <text> to replace the description or --append-desc <text> to append to it.`,
  },
  {
    commands: ["show"],
    flag: "--prefix",
    message: (flag) =>
      `Unrecognized flag: ${flag} in command todo show. Pass the id or unique hex prefix positionally (todo show <hex-prefix>), or use todo list --prefix <hex-prefix> / todo lookup --prefix <hex-prefix>.`,
  },
  {
    flag: "--json",
    message: (flag, commandLabel) =>
      `Unrecognized flag: ${flag} in command ${commandLabel}. Use --format json instead.`,
  },
];

function matchedFlag(
  flags: ReadonlyMap<string, readonly string[]>,
  flag: string,
): string | undefined {
  if (flags.has(flag)) return flag;
  const negated = `--no-${flag.slice(2)}`;
  return flags.has(negated) ? negated : undefined;
}

/**
 * Returns an actionable exit-2 recovery message when a known wrong flag is passed to a CLI
 * command, or `undefined` so the normal CLI parser handles remaining flags.
 */
export function unrecognizedFlagHint(input: {
  readonly command: string | undefined;
  readonly flags: ReadonlyMap<string, readonly string[]>;
}): string | undefined {
  const { command, flags } = input;
  const commandLabel = command
    ? `todo ${command.replaceAll(".", " ")}`
    : "todo";
  for (const rule of rules) {
    if (
      rule.commands !== undefined &&
      (command === undefined || !rule.commands.includes(command))
    )
      continue;
    const matched = matchedFlag(flags, rule.flag);
    if (matched !== undefined) return rule.message(matched, commandLabel);
  }
  return undefined;
}
