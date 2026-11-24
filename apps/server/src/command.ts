export type LifecycleVerb = "install" | "uninstall" | "status";

export type Command =
  | { readonly kind: "serve" }
  | { readonly kind: "version" }
  | { readonly kind: "lifecycle"; readonly verb: LifecycleVerb }
  | { readonly kind: "migrate"; readonly args: readonly string[] }
  | { readonly kind: "refused"; readonly message: string };

const verbs: readonly string[] = ["install", "uninstall", "status"];
const isVerb = (word: string): word is LifecycleVerb => verbs.includes(word);

/**
 * What `todo-server` was asked to do, from its argv (the program and its
 * script first, then the operands), decided before any configuration, service
 * or database is touched. As candidate 15 decided it: `--version` alone prints
 * the identity; `migrate` routes to the one-way M7-4 migrator; any other first
 * word that is not a verb is a usage error; a verb with anything after it is
 * an error; no operand serves.
 */
export function parseCommand(argv: readonly string[]): Command {
  const word = argv[2];
  if (word === "--version" && argv.length === 3) return { kind: "version" };
  if (word === undefined) return { kind: "serve" };
  if (word === "migrate") return { kind: "migrate", args: argv.slice(3) };
  if (!isVerb(word))
    return {
      kind: "refused",
      message: "Usage: todo-server [install|uninstall|status]",
    };
  if (argv.length > 3)
    return { kind: "refused", message: "Unexpected arguments" };
  return { kind: "lifecycle", verb: word };
}
