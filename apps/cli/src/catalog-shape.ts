import {
  CatalogChanged,
  type CatalogQuery,
  CatalogReply,
  CatalogViewName,
  ProjectSummary,
  TagSummary,
  TaskFilters,
  ViewClock,
} from "@todo/contract";
import { Option, Schema } from "effect";
import { freezeShape } from "./freeze-shape.ts";
import { type Format, generatedAt, invalidArgs, printJson } from "./output.ts";
import { removeKeys } from "./remove-shape.ts";
import { dueDay, taskLine, taskView } from "./task-output.ts";

// Candidate 15's `todo catalog` wire shape, query validation, Markdown
// projection, and guide (`d9a9ef9a:apps/cli/src/catalog.ts`,
// `packages/domain/src/catalog.ts:187-204`, `apps/cli/src/help.ts:321-343`),
// with Ledger single `version` parity (`TaskRead`).

const CatalogUnchanged = CatalogReply.members[1];

export const CatalogResponseBase = Schema.Union([
  Schema.Struct({ generated_at: Schema.String, ...CatalogChanged.fields }),
  Schema.Struct({ generated_at: Schema.String, ...CatalogUnchanged.fields }),
]);

/** Candidate 15's key lists for `CatalogChanged` / `CatalogUnchanged` and nested objects, in order. */
// biome-ignore format: one key list per line
export const catalogKeys: readonly (readonly string[])[] = [
  ["generated_at", "unchanged", "position", "day", "stamp", "now", "profiles", "projects", "tags", "counts", "view", "tasks"],
  ["generated_at", "unchanged", "position", "day", "stamp"],
  ["id", "name", "created_at", "updated_at", "open_task_count", "inbox_task_count", "visible_task_count", "projects"],
  ["id", "profile_id", "name", "created_at", "updated_at", "open_task_count"],
  ["id", "profile_id", "name", "open_task_count"],
  ["all", "today", "overdue", "scheduled", "inbox"],
  ["name", "groups"],
  ["name", "task_ids"],
  ["depends_on", "blocks", "ready", "blocked", "remaining_energy", "title", "description", "project_id", "priority", "scheduled_at", "due_at", "energy", "estimate_min", "source", "tags", "attachments", "external_id", "id", "profile_id", "version", "status", "occurrence", "legacy_series_detached", "created_at", "updated_at", "completed_at", "deleted_at", "search_matches", "open_blocker_count"],
  ["energy", "unweighted"],
  ["field", "start", "end"],
  ["id", "name"],
  ...removeKeys,
];

export const catalogResponse15 = <S extends Schema.Constraint>(source: S): S =>
  freezeShape(source, catalogKeys);

export const CatalogResponse15 = catalogResponse15(CatalogResponseBase);

// Every value flag is optional, so an explicit empty value is seen and refused.
export const catalogValueFlags = [
  "view",
  "tasks",
  "project-id",
  "tag-id",
  "order",
  "status",
  "project",
  "tag",
  "priority",
  "due",
  "scheduled",
  "attachment",
  "energy",
  "estimate",
  "now",
  "time-zone",
  "known-generation",
  "known-seq",
  "known-day",
  "known-stamp",
  "text",
  "prefix",
] as const;
export type CatalogValueFlag = (typeof catalogValueFlags)[number];
export type CatalogInput = Record<CatalogValueFlag, Option.Option<string>> & {
  readonly ready: boolean;
  readonly blocked: boolean;
};

// Matches `CatalogQuery` (`packages/contract/src/http/catalog.ts`) using exported `@todo/contract` schemas.
const CatalogQuerySchema = Schema.Struct({
  view: Schema.optionalKey(CatalogViewName),
  tasks: Schema.optionalKey(Schema.Literals(["all", "matching"])),
  project_id: Schema.optionalKey(ProjectSummary.fields.id),
  tag_id: Schema.optionalKey(TagSummary.fields.id),
  ...TaskFilters.fields,
  now: Schema.optionalKey(CatalogChanged.fields.now),
  time_zone: Schema.optionalKey(Schema.String),
  known_generation: Schema.optionalKey(Schema.String),
  known_seq: Schema.optionalKey(CatalogChanged.fields.position.fields.seq),
  known_day: Schema.optionalKey(CatalogChanged.fields.day),
  known_stamp: Schema.optionalKey(Schema.String),
});

const decodeCatalogQuery = Schema.decodeUnknownSync(CatalogQuerySchema);
const isValidTimeZone = Schema.is(ViewClock.fields.time_zone);

export function machineTimeZone(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return isValidTimeZone(zone) ? zone : "UTC";
}

export function parseCatalogQuery(input: CatalogInput): CatalogQuery {
  const value: Record<string, unknown> = {};
  for (const name of catalogValueFlags) {
    const flag = input[name];
    if (Option.isNone(flag)) continue;
    // Blank text is a documented search (empty search_matches).
    if (flag.value === "" && name !== "text")
      throw invalidArgs(`--${name} needs a value`);
    value[name.replaceAll("-", "_")] = flag.value;
  }
  if (value.known_seq !== undefined) {
    const seq = Number(value.known_seq);
    if (
      !Number.isSafeInteger(seq) ||
      seq < 0 ||
      String(seq) !== value.known_seq
    )
      throw invalidArgs("--known-seq must be a whole number");
    value.known_seq = seq;
  }
  if (input.ready) value.ready = true;
  if (input.blocked) value.blocked = true;
  let decoded: typeof CatalogQuerySchema.Type;
  try {
    decoded = decodeCatalogQuery(value);
  } catch (error) {
    throw invalidArgs(`Invalid catalog flags: ${String(error)}`);
  }
  if (decoded.time_zone !== undefined && !isValidTimeZone(decoded.time_zone))
    throw invalidArgs(
      `Unknown time zone ${JSON.stringify(decoded.time_zone)}; send an IANA name such as America/Bogota.`,
    );
  const known = [
    decoded.known_generation,
    decoded.known_seq,
    decoded.known_day,
    decoded.known_stamp,
  ];
  if (
    known.some((entry) => entry === undefined) &&
    known.some((entry) => entry !== undefined)
  )
    throw invalidArgs(
      "known_generation, known_seq, known_day and known_stamp go together; send all four from an earlier reply, or none.",
    );
  return decoded as CatalogQuery;
}

const viewTitles = {
  all: "All",
  today: "Today",
  overdue: "Overdue",
  scheduled: "Scheduled",
  inbox: "Inbox",
} as const;

export function renderCatalog(
  reply: typeof CatalogReply.Type,
  format: Format,
  stamp = generatedAt(),
) {
  if (format === "json")
    return printJson(CatalogResponse15, { generated_at: stamp, ...reply });
  const position = `seq ${reply.position.seq}, generation ${reply.position.generation}, day ${reply.day}`;
  if (reply.unchanged) return `# Catalog\n\nUnchanged since ${position}.\n`;
  const tasks = new Map<string, (typeof reply.tasks)[number]>(
    reply.tasks.map((task) => [task.id, task]),
  );
  const cutBase = { projects: reply.projects, tags: reply.tags };
  const line = (id: string) => {
    const task = tasks.get(id);
    if (!task) return `- ${id}`;
    return taskLine(
      taskView(
        task,
        {
          profile_id: task.profile_id,
          catalog: cutBase,
          series: new Map(),
        } as unknown as Parameters<typeof taskView>[1],
        "list",
      ),
      dueDay(task.due_at),
    );
  };
  const counts = (Object.keys(viewTitles) as (keyof typeof viewTitles)[]).map(
    (name) => `- ${viewTitles[name]}: ${reply.counts[name]}`,
  );
  const named = (rows: readonly { name: string; open_task_count: number }[]) =>
    rows.length
      ? rows.map((row) => `- ${row.name} (${row.open_task_count} open)`)
      : ["- none"];
  const groups = reply.view.groups.flatMap((group) => [
    `### ${group.name}`,
    "",
    ...(group.task_ids.length ? group.task_ids.map(line) : ["- none"]),
    "",
  ]);
  return [
    "# Catalog",
    "",
    `As of ${position}.`,
    "",
    "## Open Tasks per view",
    "",
    ...counts,
    "",
    "## Projects",
    "",
    ...named(reply.projects),
    "",
    "## Tags",
    "",
    ...named(reply.tags),
    "",
    `## ${viewTitles[reply.view.name]}`,
    "",
    ...groups,
  ].join("\n");
}

export const catalogGuide = {
  purpose:
    "Show the Catalog of the selected Profile: open Tasks per view, Projects and Tags with counts, and one view's Tasks in order, as of a History position.",
  synopsis: "todo catalog [--view all|today|overdue|scheduled|inbox] [filters]",
  flags: [
    "--view all|today|overdue|scheduled|inbox (default all)",
    "--tasks all|matching (default all: every visible Task; matching: only the view's)",
    "--project-id <id> (default all)",
    "--tag-id <id> (default all)",
    "--project <name>, --tag <name> and every list filter (combine by AND)",
    "--time-zone <IANA zone> (default: this machine's zone)",
    "--now <instant> (default the current time)",
    "--known-generation <g> --known-seq <n> --known-day YYYY-MM-DD --known-stamp <s> (all four, from an earlier reply)",
  ],
  output:
    "md lists the counts, Projects, Tags and the view's groups. json is the HTTP Catalog plus generated_at: position {generation, seq}, day, counts of distinct open Tasks per view (filters and search never change them), profiles, projects and tags in name order, view.groups as ordered Task ids with each Task once, and tasks. stamp digests what History does not record (the Profiles this credential sees, the schema version). With the four known flags, nothing committed since and the same stamp, json is unchanged: true with position, day and stamp only.",
  examples: [
    "todo catalog --format json",
    "todo catalog --view today --time-zone America/Bogota --format json",
    "todo catalog --view inbox --tag-id TAG --tasks matching --format json",
  ],
} as const;
