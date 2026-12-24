import { channel } from "node:diagnostics_channel";
import { expect, it } from "@effect/vitest";
import { interactionCategories } from "@todo/profiler";
import { Effect, Option } from "effect";
import { Command } from "effect/cli";
import { prepareArgv } from "../src/argv.ts";
import { cliRoot, commandHost } from "../src/command-context.ts";
import { commandNames } from "../src/command-names.ts";
import { extraCommandNames } from "../src/extra-command-names.ts";
import { cliCommandTree } from "../src/program.ts";
import { cliCategory, cliTrace } from "../src/trace.ts";

// M6-8 part 2. Every command the program registers belongs to a client category of the Diagnostics (C01 to C08), by the name the trace
// uses for it, and every subtype of those categories is either such a command or listed below with the reason it has no producer.
// This file never calls `runCli` and never touches `homedir()`.

const root = cliCommandTree(
  commandHost(
    "/nonexistent-todo-home",
    cliTrace(undefined, "dev"),
    () => Effect.void,
  ),
  "/nonexistent-todo-home",
);
type Node = {
  readonly name: string;
  readonly subcommands: ReadonlyArray<{ readonly commands: readonly Node[] }>;
};
const leaves = (node: Node, path: readonly string[] = []): string[][] => {
  const children = node.subcommands.flatMap(({ commands }) => commands);
  return children.length === 0
    ? [[...path]]
    : children.flatMap((child) => leaves(child, [...path, child.name]));
};
const registered = leaves(root as unknown as Node);

// The category each registered command belongs to, written out so a command cannot move category by accident.
const expected: Record<string, string> = {
  init: "C01",
  login: "C01",
  logout: "C01",
  whoami: "C01",
  "reset-passphrase": "C01",
  add: "C03",
  edit: "C03",
  done: "C03",
  cancel: "C03",
  reopen: "C03",
  rm: "C03",
  purge: "C03",
  move: "C03",
  copy: "C03",
  revert: "C03",
  depend: "C04",
  undepend: "C04",
  "batch-depend": "C04",
  "batch-edit": "C04",
  import: "C04",
  attach: "C04",
  detach: "C04",
  "label-attachment": "C04",
  "attach-many": "C04",
  list: "C02",
  show: "C02",
  history: "C02",
  "review.daily": "C02",
  "review.weekly": "C02",
  graph: "C02",
  export: "C07",
  "sync.obsidian": "C07",
  "snapshot.create": "C06",
  "snapshot.list": "C06",
  "snapshot.show": "C06",
  "snapshot.restore": "C06",
  "snapshot.prune": "C06",
  "profile.list": "C05",
  "profile.delete": "C05",
  lookup: "C05",
  parse: "C07",
  "config.show": "C07",
  "config.get": "C07",
  "config.set": "C07",
  man: "C07",
  schema: "C07",
  completion: "C07",
  diagnostics: "C08",
  "diagnostics.follow": "C08",
  top: "C08",
};
// Subtypes of the vocabulary whose command the program does not have yet. The unit that adds the command adds its name to
// `commandNames`, and this list loses the subtype in the same change: the test fails while a listed subtype is registered.
const notBuilt: string[] = [];
// Subtypes the vocabulary names that the CLI does not start an Interaction for, and why.
const withoutInteraction: Record<string, string> = {
  help: "`--help` and `todo help` print text and start nothing: a `--help` under the real HOME once created ~/.todo (04:03 incident), and an Interaction may write a journal",
  version:
    "`--version` prints text and starts nothing, for the same reason as `--help`",
};
// Registered subcommands outside `@todo/profiler`'s current vocabulary (`packages/profiler` and `command-names.ts` stay
// untouched under strict ownership so `census.tsv` remains 1:1 with `commandNames`).
const outsideVocabulary: Record<string, string> = {
  catalog:
    "`catalog` has no C02 vocabulary subtype yet; registered in `taskCommands` without modifying `@todo/profiler` or `command-names.ts`",
  "profile.create":
    "0dd227a3 adds the CLI side of the Electron Create Profile dialog; its profiler vocabulary has no C05 row for it",
  "profile.use":
    "UX #6 local CLI default Profile state command; registered in `profileCommands` without modifying `@todo/profiler` or `command-names.ts`",
  "token.issue":
    "`token` subcommands live on `matrix.tsv` and have no C01 vocabulary rows yet",
  "token.list":
    "`token` subcommands live on `matrix.tsv` and have no C01 vocabulary rows yet",
  "token.revoke":
    "`token` subcommands live on `matrix.tsv` and have no C01 vocabulary rows yet",
  "upload-attachment":
    "P2 1ba7ce3b covers tasks.uploadAttachment without modifying packages/profiler or command-names.ts",
  "attachment-image":
    "P2 1ba7ce3b covers tasks.attachmentImage without modifying packages/profiler or command-names.ts",
  skip: "P2 f9b2d0e4 covers HTTP tasks.skipOccurrence (I17 Electron only in profiler vocabulary) without changing packages/profiler or command-names.ts",
  "server.status":
    "P2 36eba94c manages local LaunchAgent server without C01-C08 vocabulary rows",
  "server.install":
    "P2 36eba94c manages local LaunchAgent server without C01-C08 vocabulary rows",
  "server.update":
    "P2 36eba94c manages local LaunchAgent server without C01-C08 vocabulary rows",
  "server.repair":
    "P2 36eba94c manages local LaunchAgent server without C01-C08 vocabulary rows",
  "server.restart":
    "P2 36eba94c manages local LaunchAgent server without C01-C08 vocabulary rows",
  "server.uninstall":
    "P2 36eba94c manages local LaunchAgent server without C01-C08 vocabulary rows",
  "diagnostics.rejections":
    "M9 c0fb11a1 reads the Owner's refused access attempts without a C01-C08 vocabulary row",
  "diagnostics.import":
    "Wave 6 exposes recording import under diagnostics subcommands without modifying packages/profiler or command-names.ts",
  "diagnostics.runs":
    "Wave 6 exposes recording runs under diagnostics subcommands without modifying packages/profiler or command-names.ts",
  "diagnostics.show":
    "Wave 6 exposes recording show under diagnostics subcommands without modifying packages/profiler or command-names.ts",
  "diagnostics.export":
    "Wave 6 exposes recording export under diagnostics subcommands without modifying packages/profiler or command-names.ts",
  "diagnostics.compare":
    "Wave 6 exposes recording compare under diagnostics subcommands without modifying packages/profiler or command-names.ts",
  "profiler.ingest":
    "P2 b05112f4 covers HTTP profiler.ingest under M6-8 without changing packages/profiler or command-names.ts",
  "profiler.runs":
    "P2 b05112f4 covers HTTP profiler.runs under M6-8 without changing packages/profiler or command-names.ts",
  "profiler.show":
    "P2 b05112f4 covers HTTP profiler.show under M6-8 without changing packages/profiler or command-names.ts",
  "profiler.export":
    "P2 b05112f4 covers HTTP profiler.export under M6-8 without changing packages/profiler or command-names.ts",
  "profiler.compare":
    "P2 b05112f4 covers HTTP profiler.compare under M6-8 without changing packages/profiler or command-names.ts",
  "remote.add":
    "M10 77724ca6 manages remote hosts and their routes on this computer without a C01-C08 vocabulary row",
  "remote.list":
    "M10 77724ca6 manages remote hosts and their routes on this computer without a C01-C08 vocabulary row",
  "remote.status":
    "M10 77724ca6 manages remote hosts and their routes on this computer without a C01-C08 vocabulary row",
  "remote.use":
    "M10 77724ca6 manages remote hosts and their routes on this computer without a C01-C08 vocabulary row",
  "remote.token":
    "M10 77724ca6 manages remote hosts and their routes on this computer without a C01-C08 vocabulary row",
  "remote.remove":
    "M10 77724ca6 manages remote hosts and their routes on this computer without a C01-C08 vocabulary row",
  "remote.route.add":
    "M10 77724ca6 manages remote hosts and their routes on this computer without a C01-C08 vocabulary row",
  "remote.route.remove":
    "M10 77724ca6 manages remote hosts and their routes on this computer without a C01-C08 vocabulary row",
  "remote.route.reorder":
    "M10 77724ca6 manages remote hosts and their routes on this computer without a C01-C08 vocabulary row",
};

const clientSubtypes = interactionCategories
  .filter(({ id }) => id.startsWith("C"))
  .flatMap(({ id, subtypes }) =>
    subtypes.map((subtype) => [id, subtype] as const),
  );

it("registers exactly the commands the trace names", () => {
  const names = registered.map((path) => prepareArgv(path).command ?? "(none)");
  expect(names).toEqual(registered.map((path) => path.join(".")));
  expect(
    new Set([...names, "purge", "diagnostics", "diagnostics.follow"]),
  ).toEqual(new Set([...commandNames, ...Object.keys(outsideVocabulary)]));
  expect(new Set(commandNames).size).toBe(commandNames.length);
  expect(new Set(extraCommandNames).size).toBe(extraCommandNames.length);
  expect(new Set(extraCommandNames)).toEqual(
    new Set(Object.keys(outsideVocabulary)),
  );
  expect(
    extraCommandNames.filter((name) => commandNames.includes(name)),
  ).toEqual([]);
  for (const name of Object.keys(outsideVocabulary))
    expect(cliCategory(name), name).toEqual(Option.none());
  expect(
    prepareArgv(["skip", "task-1", "--expected-version", "2"]).command,
  ).toBe("skip");
  expect(prepareArgv(["diagnostics", "--follow=false"]).command).toBe(
    "diagnostics",
  );
  expect(
    prepareArgv(["diagnostics", "--server", "http://127.0.0.1:9"]).command,
  ).toBe("diagnostics");
  expect(prepareArgv(["diagnostics", "runs"]).command).toBe("diagnostics.runs");
  expect(
    prepareArgv(["diagnostics", "--server", "http://127.0.0.1:9", "runs"])
      .command,
  ).toBe("diagnostics.runs");
  expect(
    prepareArgv(["diagnostics", "compare", "--before", "a", "--after", "b"])
      .command,
  ).toBe("diagnostics.compare");
  expect(prepareArgv(["profiler", "runs"]).command).toBe("profiler.runs");
  expect(
    prepareArgv(["profiler", "compare", "--before", "a", "--after", "b"])
      .command,
  ).toBe("profiler.compare");
});

it("puts every registered command in its category, by the vocabulary", () => {
  expect(Object.keys(expected).sort()).toEqual([...commandNames].sort());
  for (const name of commandNames) {
    const category = cliCategory(name);
    expect(Option.isSome(category), name).toBe(true);
    expect(Option.getOrUndefined(category), name).toEqual({
      inventory_id: expected[name],
      subtype: name,
    });
  }
});

it("names every other subtype of the client categories, with the reason it has none", () => {
  const listed = [...notBuilt, ...Object.keys(withoutInteraction)];
  expect(new Set(listed).size).toBe(listed.length);
  expect(new Set(clientSubtypes.map(([, subtype]) => subtype))).toEqual(
    new Set([...commandNames, ...listed]),
  );
  expect(listed.filter((name) => commandNames.includes(name))).toEqual([]);
  for (const name of listed)
    expect(cliCategory(name), name).toEqual(Option.none());
  expect(cliCategory(undefined)).toEqual(Option.none());
  expect(cliCategory("nothing")).toEqual(Option.none());
});

it("names the argv of every subtype by the vocabulary, built or not", () => {
  for (const [, subtype] of clientSubtypes) {
    if (subtype in withoutInteraction) continue;
    const argv =
      subtype === "purge" ? ["rm", "task-1", "--force"] : subtype.split(".");
    expect(prepareArgv(argv).command, subtype).toBe(subtype);
  }
});

it("names the words that look like a command but are not", () => {
  expect(prepareArgv(["rm", "task-1"]).command).toBe("rm");
  expect(prepareArgv(["rm", "--force", "task-1"]).command).toBe("purge");
  expect(prepareArgv(["rm", "task-1", "--force=false"]).command).toBe("rm");
  expect(prepareArgv(["diagnostics"]).command).toBe("diagnostics");
  expect(prepareArgv(["diagnostics", "follow"]).command).toBe(
    "diagnostics.follow",
  );
  expect(prepareArgv(["diagnostics", "--follow"]).command).toBe(
    "diagnostics.follow",
  );
  expect(prepareArgv(["list", "--follow"]).command).toBe("list");
  expect(prepareArgv(["--profile", "work", "config", "show"]).command).toBe(
    "config.show",
  );
  expect(prepareArgv(["help", "config", "show"]).command).toBe("config.show");
  expect(prepareArgv(["config"]).command).toBe("config");
  expect(prepareArgv(["remote"]).command).toBe("remote");
  expect(prepareArgv(["remote", "route"]).command).toBe("remote.route");
  expect(prepareArgv(["remote", "link", "desk"]).command).toBe("remote.add");
  expect(prepareArgv(["remote", "unlink", "desk"]).command).toBe(
    "remote.remove",
  );
  expect(prepareArgv(["--remote", "desk", "list"]).command).toBe("list");
  expect(prepareArgv(["completion", "zsh"]).command).toBe("completion");
  expect(prepareArgv(["completion"]).command).toBe("completion");
  expect(prepareArgv(["parse", "buy", "milk"]).command).toBe("parse");
  expect(prepareArgv([]).command).toBeUndefined();
});

it("starts an Interaction of its category for a registered command and none for any other word", () => {
  const started: { inventory_id: string; subtype: string }[] = [];
  const interactions = channel("todo.cli.interaction");
  const listen = (event: unknown) => {
    const seen = event as { name: string; category: (typeof started)[number] };
    if (seen.name === "ui.input.observed") started.push(seen.category);
  };
  interactions.subscribe(listen);
  try {
    for (const name of [
      ...commandNames,
      ...notBuilt,
      ...Object.keys(withoutInteraction),
      ...Object.keys(outsideVocabulary),
      "nothing",
    ])
      cliTrace(name, "dev").end("refused");
    cliTrace(undefined, "dev").end("refused");
  } finally {
    interactions.unsubscribe(listen);
  }
  expect(started).toEqual(
    commandNames.map((subtype) => ({
      inventory_id: expected[subtype],
      subtype,
    })),
  );
});

// `rm --force` is the permanent delete. Its traced name must be the command the program's own parse runs, so each form below is
// parsed by the real `rm` command (its real flags, a handler that only records) and compared with `prepareArgv`. The words are
// Effect's own (`Schema.TrueLiterals`: true yes on 1 y; `FalseLiterals`: false no off 0 n), and a bare flag, `--flag=<word>`,
// `--flag <word>` (the word is consumed as the value) and `--no-flag` are the forms its parser reads.
const rmCommand = (
  root as unknown as { subcommands: { commands: Node[] }[] }
).subcommands
  .flatMap(({ commands }) => commands)
  .find(({ name }) => name === "rm") as never;
async function parsedForce(argv: readonly string[]) {
  let force: boolean | undefined;
  const recording = Command.withHandler(
    rmCommand,
    (input: { readonly force: boolean }) =>
      Effect.sync(() => {
        force = input.force;
      }),
  );
  const program = cliRoot.pipe(Command.withSubcommands([recording as never]));
  await Effect.runPromise(
    Command.runWith(program as never, {
      version: "test",
      renderErrors: false,
    })(argv) as never,
  ).catch(() => undefined);
  return force;
}
const trueForms = [
  ["task-1", "--force"],
  ["--force", "task-1"],
  ...["true", "yes", "on", "1", "y"].flatMap((word) => [
    ["task-1", `--force=${word}`],
    ["--force", word, "task-1"],
    ["task-1", "--force", word],
  ]),
  ["task-1", "--dry-run", "--force", "yes"],
  ["task-1", "--force=true", "--dry-run"],
];
const falseForms = [
  ["task-1"],
  ["task-1", "--no-force"],
  ...["false", "no", "off", "0", "n"].flatMap((word) => [
    ["task-1", `--force=${word}`],
    ["--force", word, "task-1"],
    ["task-1", "--force", word],
  ]),
];
// Forms the program refuses before it runs: none of them is a purge that was asked for in a form it accepts.
const refusedForms = [
  ["task-1", "--force=maybe"],
  ["task-1", "--force=TRUE"],
  ["task-1", "--force=Yes"],
  ["task-1", "--force="],
  ["task-1", "--force=2"],
  ["task-1", "--force", "--force"],
  ["task-1", "--force=true", "--force=false"],
  ["task-1", "--force=false", "--force=true"],
  ["task-1", "--force", "--no-force"],
  ["task-1", "--no-force", "--force"],
  ["task-1", "--no-force=true"],
];

it("names rm --force by what the program's own parse does, for every form it reads", async () => {
  for (const form of trueForms) {
    expect(await parsedForce(["rm", ...form]), form.join(" ")).toBe(true);
    expect(prepareArgv(["rm", ...form]).command, form.join(" ")).toBe("purge");
  }
  for (const form of falseForms) {
    expect(await parsedForce(["rm", ...form]), form.join(" ")).toBe(false);
    expect(prepareArgv(["rm", ...form]).command, form.join(" ")).toBe("rm");
  }
  for (const form of refusedForms) {
    expect(await parsedForce(["rm", ...form]), form.join(" ")).toBe(undefined);
    expect(prepareArgv(["rm", ...form]).command, form.join(" ")).toBe("rm");
  }
});

it("names a purge asked for without its Task as a purge the program refuses", async () => {
  // The id is missing, so nothing runs, but the person asked for the permanent form.
  for (const form of [["--force"], ["--force", "true"], ["--force", "1"]]) {
    expect(await parsedForce(["rm", ...form]), form.join(" ")).toBe(undefined);
    expect(prepareArgv(["rm", ...form]).command, form.join(" ")).toBe("purge");
  }
  expect(await parsedForce(["rm", "--force", "n"])).toBe(undefined);
  expect(prepareArgv(["rm", "--force", "n"]).command).toBe("rm");
});
