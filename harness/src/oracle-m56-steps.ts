import { isDeepStrictEqual } from "node:util";
import type { M56Input } from "./m56-driver.ts";
import type { ScenarioStep } from "./scenario.ts";

export const m56Scenario = "cli-m56-review-export-obsidian";
export const m56Profile = "m56-cli";
export const m56Credential = "m56-session";
/** The step whose reply carries the derived Planning days and the fixture root. */
export const m56First = "empty-review-weekly";

type Source = { readonly step: string; readonly path: string };
type Token = string | Source;
type Meta = NonNullable<M56Input["m56"]>;

export type M56Plan = {
  readonly id: string;
  /** The argv with `null` where an earlier observation fills the slot. */
  readonly argv: readonly (string | null)[];
  readonly bindings: readonly {
    inputPath: string;
    step: string;
    path: string;
  }[];
  readonly output: "json" | "bytes";
  readonly exit: 0 | 2 | 3;
  readonly m56?: Meta;
};

/** Task roles in setup order. Each has the step `add-<role>`. */
export const m56Roles = [
  "late",
  "due",
  "scheduled",
  "weekend",
  "afterweek",
  "fresh",
  "closed",
  "deleted",
] as const;
export type M56Role = (typeof m56Roles)[number];

export const planningAt = (key: string): Source => ({
  step: m56First,
  path: `/planning/${key}`,
});
export const fixtureAt = (key: string): Source => ({
  step: m56First,
  path: `/fixture/${key}`,
});
export const taskId = (role: M56Role): Source => ({
  step: `add-${role}`,
  path: "/output/value/task/id",
});
const exportScope: Source = { step: "add-due", path: "/m56/exportScope" };

const route = [
  "--profile",
  m56Profile,
  "--credential-profile",
  m56Credential,
  "--format",
];
const seed =
  "# Existing\n\n<!-- todo-cli:begin -->\nold\n<!-- todo-cli:end -->\n\n# After\n";

function plan(
  id: string,
  words: readonly Token[],
  format: "json" | "md" | "table" | "default",
  options: { exit?: 0 | 2 | 3; m56?: Meta } = {},
): M56Plan {
  // "default" omits --format, so the command prints its own default, Markdown.
  const tokens = [
    ...words,
    ...(format === "default" ? route.slice(0, -1) : [...route, format]),
  ];
  return {
    id,
    argv: tokens.map((token) => (typeof token === "string" ? token : null)),
    bindings: tokens.flatMap((token, index) =>
      typeof token === "string"
        ? []
        : [{ inputPath: `/argv/${index}`, ...token }],
    ),
    output: format === "json" ? "json" : "bytes",
    exit: options.exit ?? 0,
    ...(options.m56 && { m56: options.m56 }),
  };
}

const add = (
  role: M56Role,
  title: string,
  priority: string,
  ...flags: Token[]
) =>
  plan(
    `add-${role}`,
    ["add", title, "--priority", priority, ...flags],
    "json",
    role === "due" ? { m56: { emit: ["exportScope"] } } : {},
  );
const sync = (...flags: Token[]) => ["sync", "obsidian", "--vault", ...flags];
const exportScoped = (
  id: string,
  scope: Token,
  format: "json" | "md" | "table",
) => plan(id, ["export", "--scope", scope], format);
const read = (
  id: string,
  words: readonly string[],
  format: "json" | "md" | "table",
) => plan(id, words, format);
const refusal = (id: string, flags: Token[], role: boolean) =>
  plan(id, sync("./vault", ...flags), "json", {
    exit: 2,
    ...(role && { m56: { files: ["refusedDestination"] } }),
  });
const edit = (id: string, version: string, title: string) =>
  plan(
    id,
    ["edit", taskId("fresh"), "--title", title, "--expected-version", version],
    "json",
  );

export const m56Plans: readonly M56Plan[] = [
  plan(m56First, ["review", "weekly"], "json", {
    m56: { emit: ["planning", "fixture"] },
  }),
  plan("empty-export", ["export"], "md"),
  plan("obsidian-empty", sync("./vault"), "json", {
    m56: { files: ["defaultNote"] },
  }),
  add(
    "late",
    "Late blocker [x]|&",
    "P2",
    "--due",
    planningAt("before"),
    "--project",
    "Launch",
    "--tag",
    "ops",
  ),
  add(
    "due",
    "Due today",
    "P1",
    "--due",
    planningAt("honoluluInput"),
    "--depends-on",
    taskId("late"),
  ),
  add(
    "scheduled",
    "Scheduled only",
    "P3",
    "--scheduled",
    planningAt("today"),
    "--project",
    "Launch",
  ),
  add(
    "weekend",
    "Week boundary",
    "P2",
    "--due",
    planningAt("weekEnd"),
    "--project",
    "Launch",
  ),
  add(
    "afterweek",
    "After week",
    "P2",
    "--due",
    planningAt("afterWeek"),
    "--project",
    "Launch",
  ),
  add("fresh", "Fresh Inbox", "P1", "--project", "Launch"),
  add("closed", "Closed due today", "P1", "--due", planningAt("today")),
  plan(
    "complete-closed",
    ["done", taskId("closed"), "--expected-version", "1"],
    "json",
  ),
  add("deleted", "Deleted Task", "P1"),
  plan(
    "delete-task",
    ["rm", taskId("deleted"), "--expected-version", "1"],
    "json",
  ),
  read("pre-list", ["list"], "json"),
  plan("pre-history", ["history", taskId("due")], "json"),
  read("review-daily-md", ["review", "daily"], "md"),
  read("review-daily-table", ["review", "daily"], "table"),
  read("review-daily-json", ["review", "daily"], "json"),
  read("review-weekly-md", ["review", "weekly"], "md"),
  read("review-weekly-table", ["review", "weekly"], "table"),
  read("review-weekly-json", ["review", "weekly"], "json"),
  exportScoped("export-all", "all", "json"),
  exportScoped("export-today", "today", "json"),
  exportScoped("export-weekly", "weekly", "json"),
  exportScoped("export-project", "project:Launch", "json"),
  exportScoped("export-wrong-case-project", "project:launch", "json"),
  exportScoped("export-id", exportScope, "json"),
  plan(
    "export-jira-table",
    ["export", "--scope", exportScope, "--template", "jira-context"],
    "table",
  ),
  plan(
    "export-jira-to-file",
    [
      "export",
      "--scope",
      exportScope,
      "--template",
      "jira-context",
      "--output",
      "./export.md",
    ],
    "md",
    { m56: { files: ["jiraOutput"] } },
  ),
  plan(
    "export-project-to-file",
    ["export", "--scope", "project:Launch", "--output", "./export.json"],
    "json",
    { m56: { files: ["jsonOutput"] } },
  ),
  plan("export-invalid-scope", ["export", "--scope", "no-such-scope"], "json", {
    exit: 2,
  }),
  plan(
    "export-missing-exact",
    ["export", "--scope", "id:00000000-0000-4000-8000-000000000001"],
    "json",
    { exit: 3 },
  ),
  plan("export-empty-id", ["export", "--scope", "id:"], "json", { exit: 2 }),
  plan("obsidian-dependent", sync("./vault"), "md", {
    m56: { files: ["defaultNote"] },
  }),
  plan(
    "obsidian-existing-first",
    sync("./vault", "--file", "Plan.md"),
    "json",
    {
      m56: { files: ["existingNote"], seed },
    },
  ),
  plan(
    "obsidian-existing-again",
    sync("./vault", "--file", "Plan.md"),
    "table",
    {
      m56: { files: ["existingNote"] },
    },
  ),
  plan("obsidian-empty-vault", sync(""), "json", { exit: 2 }),
  refusal(
    "obsidian-absolute-file",
    ["--file", fixtureAt("refusedDestination")],
    true,
  ),
  refusal("obsidian-relative-escape", ["--file", "../private-note.md"], true),
  read("post-list", ["list"], "json"),
  plan("post-history", ["history", taskId("due")], "json"),
  // The Version 2 block: edit to Version 2, read again, then write with --expected-version 2.
  edit("version-two-edit", "1", "Fresh Inbox edited"),
  read("version-two-review-daily", ["review", "daily"], "json"),
  read("version-two-review-weekly", ["review", "weekly"], "json"),
  exportScoped("version-two-export", "all", "json"),
  edit("version-two-confirm", "2", "Fresh Inbox final"),
  // Every default at once: no --format, --scope, --template or --output.
  plan("review-daily-default-format", ["review", "daily"], "default"),
  plan("export-all-defaults", ["export"], "default"),
];

const byId = new Map(m56Plans.map((entry) => [entry.id, entry]));

export function m56Plan(id: string) {
  return byId.get(id);
}

/** The exact Scenario input a plan stands for, as the driver reads it. */
export function m56Input(entry: M56Plan) {
  return {
    argv: entry.argv,
    output: entry.output,
    ...(entry.m56 && { m56: entry.m56 }),
  };
}

/** True only for a step that is exactly one planned M5-6 command with its bindings and exit. */
export function matchesM56Step(step: ScenarioStep) {
  const entry = byId.get(step.id);
  return (
    entry !== undefined &&
    step.surface === "cli" &&
    isDeepStrictEqual(step.input, m56Input(entry)) &&
    isDeepStrictEqual(step.bindings ?? [], entry.bindings) &&
    step.expect.some(
      (check) =>
        check.path === "/exitCode" &&
        "value" in check &&
        check.value === entry.exit,
    )
  );
}
