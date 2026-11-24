/**
 * The commands the program registers, by the name the trace and the Diagnostics use for them (`prepareArgv(...).command`): a
 * subcommand is dotted (`config.show`), and `purge` is `rm --force`. Only these start an Interaction; an unknown word is a refusal,
 * not an observation of a command the vocabulary names but the program does not have yet. A test walks the registered commands and
 * fails when this list and the program differ, so a new command cannot go unobserved or be named by guess.
 */
export const commandNames: readonly string[] = [
  "init",
  "login",
  "logout",
  "add",
  "edit",
  "done",
  "cancel",
  "reopen",
  "rm",
  "purge",
  "move",
  "copy",
  "revert",
  "list",
  "show",
  "history",
  "review.daily",
  "review.weekly",
  "export",
  "sync.obsidian",
  "snapshot.create",
  "snapshot.list",
  "snapshot.show",
  "snapshot.restore",
  "snapshot.prune",
  "config.show",
  "config.get",
  "config.set",
  "man",
  "schema",
];
