// Candidate 15 selects its top-level command from the first operand before "--".
const optionsWithValues = new Set([
  "--profile",
  "--credential-profile",
  "--format",
  "--completions",
  "--log-level",
]);
const booleanValue = /^(true|false|yes|no|y|n|on|off|1|0)$/;

export function validateCliArgs(args: readonly string[]) {
  const delimiter = args.indexOf("--");
  const flags = delimiter < 0 ? args : args.slice(0, delimiter);
  if (flags.some((arg) => /^(--db|--server)(=|$)/.test(arg)))
    throw new Error("Candidate 15 CLI uses the session database and server");
  const command = flags.find((arg, index) => {
    if (arg.startsWith("-")) return false;
    const previous = flags[index - 1] ?? "";
    if (optionsWithValues.has(previous)) return false;
    return !(previous.startsWith("-") && booleanValue.test(arg));
  });
  if (command === "reset-passphrase")
    throw new Error(
      "Candidate 15 reset-passphrase requires macOS account authentication",
    );
}
