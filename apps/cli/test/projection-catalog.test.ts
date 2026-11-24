import { CatalogReply } from "@todo/contract";
import { Option, Schema } from "effect";
import { afterAll, expect, it, vi } from "vitest";
import {
  type CatalogInput,
  CatalogResponse15,
  CatalogResponseBase,
  type CatalogValueFlag,
  catalogResponse15,
  catalogValueFlags,
  parseCatalogQuery,
  renderCatalog,
} from "../src/catalog-shape.ts";
import { mapStructs } from "../src/freeze-shape.ts";
import { CliFailure } from "../src/output.ts";
import { extra, objectCount, withExtras } from "./extras.ts";
import { attachments, ids, taskFields } from "./projection-fixtures.ts";

// P2 4dea301a: candidate 15 projection, schema freezing, query validation (catalog-flags parity),
// Markdown rendering, and Ledger `version` parity for `todo catalog`.

vi.useFakeTimers();
vi.setSystemTime(new Date("2030-11-24T00:00:00.000Z"));
afterAll(() => vi.useRealTimers());

const added = "zz_added";
const grow = <S extends Schema.Constraint>(schema: S) =>
  mapStructs(schema, (fields) => ({
    ...fields,
    [added]: Schema.optionalKey(Schema.String),
  }));
const encoded = (schema: Schema.Constraint, value: unknown) =>
  JSON.stringify(Schema.encodeSync(schema as never)(value as never));

const decodeCatalog = Schema.decodeUnknownSync(CatalogReply);

const sampleChanged = decodeCatalog({
  unchanged: false,
  position: { generation: "gen-cat", seq: 12 },
  day: "2030-11-24",
  stamp: "stamp-abc",
  now: "2030-11-24T12:00:00.000Z",
  profiles: [
    {
      id: ids.profile,
      name: "Work",
      created_at: "2030-11-20T00:00:00.000Z",
      updated_at: "2030-11-20T00:00:00.000Z",
      open_task_count: 1,
      inbox_task_count: 0,
      visible_task_count: 1,
      projects: [{ id: "project-1", name: "Launch" }],
    },
  ],
  projects: [
    {
      id: "project-1",
      profile_id: ids.profile,
      name: "Launch",
      created_at: "2030-11-20T00:00:00.000Z",
      updated_at: "2030-11-20T00:00:00.000Z",
      open_task_count: 1,
    },
  ],
  tags: [
    {
      id: "tag-1",
      profile_id: ids.profile,
      name: "writing",
      open_task_count: 1,
    },
    {
      id: "tag-2",
      profile_id: ids.profile,
      name: "ops",
      open_task_count: 1,
    },
  ],
  counts: {
    all: 3,
    today: 2,
    overdue: 1,
    scheduled: 1,
    inbox: 0,
  },
  view: {
    name: "today",
    groups: [
      { name: "Overdue", task_ids: [] },
      { name: "Due today", task_ids: [ids.taskId, "missing-task-id"] },
      { name: "Scheduled today", task_ids: [] },
    ],
  },
  tasks: [
    {
      ...taskFields,
      attachments,
      depends_on: [ids.blockerId],
      blocks: [ids.dependentId],
      ready: false,
      blocked: true,
      remaining_energy: { energy: 4, unweighted: 1 },
      search_matches: [{ field: "title", start: 0, end: 7 }],
      open_blocker_count: 1,
    },
  ],
});

const sampleUnchanged = decodeCatalog({
  unchanged: true,
  position: { generation: "gen-cat", seq: 12 },
  day: "2030-11-24",
  stamp: "stamp-abc",
});

function buildInput(
  overrides: Partial<Record<CatalogValueFlag, string>> & {
    readonly ready?: boolean;
    readonly blocked?: boolean;
  } = {},
): CatalogInput {
  const entries = catalogValueFlags.map((name) => [
    name,
    name in overrides && overrides[name] !== undefined
      ? Option.some(overrides[name] as string)
      : Option.none(),
  ]);
  return {
    ...(Object.fromEntries(entries) as Record<
      CatalogValueFlag,
      Option.Option<string>
    >),
    ready: overrides.ready ?? false,
    blocked: overrides.blocked ?? false,
  };
}

it("freezes CatalogResponse15 changed and unchanged branches and keeps Ledger version", () => {
  const grown = catalogResponse15(grow(CatalogResponseBase));
  const changedWire = withExtras({
    generated_at: "2030-11-24T00:00:00Z",
    ...sampleChanged,
  });
  const changedJson = encoded(grown, changedWire);
  expect(changedJson).not.toContain(extra);
  expect(changedJson).not.toContain(added);
  expect(changedJson).not.toContain('"row_version"');
  expect(changedJson).not.toContain('"entity_version"');
  expect(objectCount(changedWire)).toBeGreaterThan(10);

  const parsedChanged = JSON.parse(changedJson) as {
    tasks: Record<string, unknown>[];
  };
  expect(Object.keys(parsedChanged)).toEqual([
    "generated_at",
    "unchanged",
    "position",
    "day",
    "stamp",
    "now",
    "profiles",
    "projects",
    "tags",
    "counts",
    "view",
    "tasks",
  ]);
  expect(parsedChanged.tasks[0]?.version).toBe(3);

  const unchangedWire = withExtras({
    generated_at: "2030-11-24T00:00:00Z",
    ...sampleUnchanged,
  });
  const unchangedJson = encoded(grown, unchangedWire);
  expect(unchangedJson).not.toContain(extra);
  expect(unchangedJson).not.toContain(added);
  expect(Object.keys(JSON.parse(unchangedJson))).toEqual([
    "generated_at",
    "unchanged",
    "position",
    "day",
    "stamp",
  ]);
  expect(encoded(CatalogResponse15, changedWire)).not.toContain(extra);
});

it("validates catalog query flags against candidate 15 catalog-flags matrix", () => {
  const invalid: Partial<Record<CatalogValueFlag, string>>[] = [
    { view: "tomorrow" },
    { tasks: "some" },
    { order: "fast" },
    { status: "late" },
    { priority: "P9" },
    { due: "2026-13-40" },
    { scheduled: "yesterday" },
    { energy: "9" },
    { estimate: "0" },
    { now: "noon" },
    { "time-zone": "Mars/Olympus" },
    { "known-generation": "initial" },
    { "known-seq": "0" },
    { "known-day": "2026-11-24" },
    { "known-stamp": "abc" },
    { "known-seq": "x" },
    { "known-seq": "-1" },
    { "known-seq": "1.5" },
    { "known-seq": "01" },
    { "known-day": "2026-02-30" },
    { text: "x".repeat(201) },
    { prefix: "xyz!" },
    { tag: " " },
    { tag: "\t" },
    { tag: "\u3000" },
  ];
  for (const flag of catalogValueFlags)
    if (flag !== "text") invalid.push({ [flag]: "" });

  for (const overrides of invalid) {
    let caught: unknown;
    try {
      parseCatalogQuery(buildInput(overrides));
    } catch (error) {
      caught = error;
    }
    expect(caught, JSON.stringify(overrides)).toBeInstanceOf(CliFailure);
    expect((caught as CliFailure).exitCode, JSON.stringify(overrides)).toBe(2);
    expect((caught as CliFailure).code, JSON.stringify(overrides)).toBe(
      "invalid_args",
    );
  }

  expect(parseCatalogQuery(buildInput({ text: "", project: "  " }))).toEqual({
    text: "",
    project: "  ",
  });

  expect(
    parseCatalogQuery(
      buildInput({
        view: "today",
        tasks: "matching",
        "project-id": "proj-1",
        "tag-id": "tag-1",
        "time-zone": "America/Bogota",
        "known-generation": "gen-1",
        "known-seq": "0",
        "known-day": "2030-11-24",
        "known-stamp": "stamp-1",
        ready: true,
      }),
    ),
  ).toEqual({
    view: "today",
    tasks: "matching",
    project_id: "proj-1",
    tag_id: "tag-1",
    time_zone: "America/Bogota",
    known_generation: "gen-1",
    known_seq: 0,
    known_day: "2030-11-24",
    known_stamp: "stamp-1",
    ready: true,
  });
});

it("renders changed and unchanged Catalog in JSON and candidate 15 Markdown", () => {
  expect(renderCatalog(sampleUnchanged, "md")).toBe(
    "# Catalog\n\nUnchanged since seq 12, generation gen-cat, day 2030-11-24.\n",
  );
  const unchangedJson = JSON.parse(renderCatalog(sampleUnchanged, "json"));
  expect(unchangedJson).toEqual({
    generated_at: "2030-11-24T00:00:00Z",
    unchanged: true,
    position: { generation: "gen-cat", seq: 12 },
    day: "2030-11-24",
    stamp: "stamp-abc",
  });

  const md = renderCatalog(sampleChanged, "md");
  expect(md).toBe(
    [
      "# Catalog",
      "",
      "As of seq 12, generation gen-cat, day 2030-11-24.",
      "",
      "## Open Tasks per view",
      "",
      "- All: 3",
      "- Today: 2",
      "- Overdue: 1",
      "- Scheduled: 1",
      "- Inbox: 0",
      "",
      "## Projects",
      "",
      "- Launch (1 open)",
      "",
      "## Tags",
      "",
      "- writing (1 open)",
      "- ops (1 open)",
      "",
      "## Today",
      "",
      "### Overdue",
      "",
      "- none",
      "",
      "### Due today",
      "",
      `- [ ] [P1] Prepare launch notes (id: ${ids.taskId}, v:3) #ops #writing @Launch due:2030-11-25 energy:2 est:45m`,
      "- missing-task-id",
      "",
      "### Scheduled today",
      "",
      "- none",
      "",
    ].join("\n"),
  );

  // Empty projects and tags render "- none" in Markdown.
  const emptyLists = decodeCatalog({
    ...sampleChanged,
    projects: [],
    tags: [],
    view: { name: "inbox", groups: [{ name: "Inbox", task_ids: [] }] },
    tasks: [],
  });
  const emptyMd = renderCatalog(emptyLists, "table");
  expect(emptyMd).toContain("## Projects\n\n- none");
  expect(emptyMd).toContain("## Tags\n\n- none");
  expect(emptyMd).toContain("## Inbox\n\n### Inbox\n\n- none");
});
