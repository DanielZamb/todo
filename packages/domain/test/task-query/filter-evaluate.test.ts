import { expect, it } from "@effect/vitest";
import {
  AttachmentId,
  compareTaskDay,
  filterCatalogCandidates,
  filterCatalogGroups,
  filterListView,
  filterTaskCandidates,
  matchTaskSearch,
  parseTaskSearch,
  SearchTooBroad,
  TaskSearchWork,
  taskDay,
  taskSearchExecution,
} from "@todo/domain";
import { Schema } from "effect";
import { edge, graph, id, other, task } from "../graph/fixtures.ts";
import {
  clock,
  dates,
  day,
  filter,
  ids,
  planningTasks,
  project,
  read,
  renewCut,
  tag,
  time,
} from "./filter-fixtures.ts";

it("matches only Renew contract on Friday in the zone stored on its instant", () => {
  const cut = renewCut();
  const select = (source: string) =>
    filterTaskCandidates({
      read: cut,
      clock,
      filter: filter(source),
      orderedTaskIds: cut.graph.tasks().map(({ id }) => id),
    });
  expect(
    select('p1 @"Client Launch" #OPS due:fri e>=3 est<30').map(
      ({ title }) => title,
    ),
  ).toEqual(["Renew contract"]);
  expect(ids(cut, "fri")).toEqual(["renew", "thirty", "energy-two"]);
  expect(ids(cut, "sch:Friday")).toEqual(["only-scheduled"]);
  expect(ids(cut, "today", day("2030-11-02"))).toEqual(["later"]);
  expect(ids(cut, "due:tomorrow")).toEqual(["later"]);
  expect(ids(cut, "due:friday", day("2030-11-02"))).toEqual([]);
  expect(ids(cut, "due:none")).toEqual(["only-scheduled"]);
  expect(ids(cut, "sch:none")).toEqual([
    "renew",
    "thirty",
    "later",
    "energy-two",
  ]);
  expect(ids(cut, "due:2030-11-02")).toEqual(["later"]);
});

it("compares Project names exactly including whitespace and keeps ids exact", () => {
  const a = project("Client Launch", "a");
  const b = project(" Client Launch ", "B");
  const c = project("  ", "c");
  const cut = read(
    [
      task("one", { project_id: a.id }),
      task("two", { project_id: b.id }),
      task("space", { project_id: c.id }),
      task("no-project"),
    ],
    [a, b, c],
  );
  expect(ids(cut, '@"Client Launch"')).toEqual(["one"]);
  expect(ids(cut, '@" Client Launch "')).toEqual(["two"]);
  expect(ids(cut, '@"  "')).toEqual(["space"]);
  expect(ids(cut, '@"client launch"')).toEqual([]);
  expect(ids(cut, "project-id:B")).toEqual(["two"]);
  expect(ids(cut, "project-id:b")).toEqual([]);
});

it("folds legacy Tag spelling on both sides and keeps duplicate keys separate by id", () => {
  const a = tag(" Ops ", "TagA");
  const b = tag("OPS", "TagB");
  const c = tag("field work", "TagC");
  const d = tag("é", "TagD");
  const cut = read(
    [
      task("one", { tags: [a.id, c.id] }),
      task("two", { tags: [b.id] }),
      task("three", { tags: [d.id] }),
    ],
    [],
    [a, b, c, d],
  );
  expect(ids(cut, '#"  ops  "')).toEqual(["one", "two"]);
  expect(ids(cut, "tag-id:TagB")).toEqual(["two"]);
  expect(ids(cut, "tag-id:tagb")).toEqual([]);
  expect(ids(cut, '#OPS #"field work"')).toEqual(["one"]);
  expect(ids(cut, "#É")).toEqual(["three"]);
  expect(ids(cut, "#e\u0301")).toEqual([]);
  expect(ids(cut, "#absent")).toEqual([]);
});

it("returns only ordered visible Tasks and never resolves metadata across Profiles", () => {
  const hiddenProject = {
    ...project("Hidden Project", "p"),
    profile_id: other,
  };
  const hiddenTag = { ...tag("Hidden Tag", "t"), profile_id: other };
  const cut = read(
    [
      task("open", { project_id: hiddenProject.id, tags: [hiddenTag.id] }),
      task("done", { status: "done" }),
      task("deleted", { deleted_at: task("x").updated_at }),
      task("foreign", { profile_id: other }),
    ],
    [hiddenProject],
    [hiddenTag],
  );
  const orderedTaskIds = ["done", "foreign", "open", "deleted", "missing"].map(
    (value) => id(value),
  );
  const args = { read: cut, clock, orderedTaskIds };
  expect(filterTaskCandidates(args).map(({ id }) => id)).toEqual([
    "done",
    "open",
  ]);
  expect(ids(cut, "", clock.day, orderedTaskIds)).toEqual(["done", "open"]);
  expect(ids(cut, "p1 p2")).toEqual([]);
  for (const source of [
    '@"Hidden Project"',
    '#"Hidden Tag"',
    "project-id:p",
    "tag-id:t",
  ]) {
    expect(ids(cut, source), source).toEqual([]);
  }
});

it("intersects Status and Priority and expands Closed to Done or Cancelled", () => {
  const cut = read([
    task("open", { priority: "P1" }),
    task("snoozed", { status: "snoozed", priority: "P2" }),
    task("done", { status: "done", priority: "P1" }),
    task("cancelled", { status: "cancelled", priority: "P1" }),
    task("cancelled-p2", { status: "cancelled" }),
  ]);
  expect(ids(cut, "s:closed p1")).toEqual(["done", "cancelled"]);
  expect(ids(cut, "s:open")).toEqual(["open"]);
  expect(ids(cut, "s:snoozed")).toEqual(["snoozed"]);
  expect(ids(cut, "s:done")).toEqual(["done"]);
  expect(ids(cut, "s:cancelled")).toEqual(["cancelled", "cancelled-p2"]);
  expect(ids(cut, "s:open s:closed")).toEqual([]);
});

it("uses the full visible graph for direct Ready and Blocked", () => {
  const cut = {
    projects: [],
    tags: [],
    graph: graph(
      [
        task("off-view", { status: "snoozed" }),
        task("waiting", { due_at: dates.today }),
        task("ready", { due_at: dates.today, status: "snoozed" }),
        task("done", { due_at: dates.today, status: "done" }),
        task("cancelled", { due_at: dates.today, status: "cancelled" }),
      ],
      [
        edge("waiting", "off-view"),
        edge("ready", "done"),
        edge("ready", "cancelled"),
      ],
    ),
  };
  const candidates = ["waiting", "ready", "done", "cancelled"].map((value) =>
    id(value),
  );
  expect(ids(cut, "ready", clock.day, candidates)).toEqual(["ready"]);
  expect(ids(cut, "blocked", clock.day, candidates)).toEqual(["waiting"]);
  expect(ids(cut, "ready blocked", clock.day, candidates)).toEqual([]);
  expect(ids(cut, "ready today")).toEqual(["ready"]);
});

it("evaluates each Energy comparison, equality, and missing independently", () => {
  const cut = read([
    task("one", { energy: 1 }),
    task("three", { energy: 3 }),
    task("five", { energy: 5 }),
    task("missing"),
  ]);
  const cases = [
    ["light", ["one"]],
    ["heavy", ["five"]],
    ["e=3", ["three"]],
    ["e<3", ["one"]],
    ["e<=3", ["one", "three"]],
    ["e>3", ["five"]],
    ["e>=3", ["three", "five"]],
    ["e:none", ["missing"]],
  ] as const;
  for (const [source, expected] of cases)
    expect(ids(cut, source), source).toEqual(expected);
});

it("compares Estimate using exact decimal bounds and keeps legacy equality strings", () => {
  const cut = read([
    task("29", { estimate_min: 29 }),
    task("30", { estimate_min: 30 }),
    task("31", { estimate_min: 31 }),
    task("max-safe", { estimate_min: 9007199254740991 }),
    task("missing"),
  ]);
  const cases = [
    ["est<30", ["29"]],
    ["est<=30", ["29", "30"]],
    ["est>30", ["31", "max-safe"]],
    ["est>=30", ["30", "31", "max-safe"]],
    ["est=30", ["30"]],
    ["est:none", ["missing"]],
    ["est=9007199254740991", ["max-safe"]],
    ["est=9007199254740992", []],
    ["est=900719925474099100000000000000000000", []],
    [
      "est<900719925474099100000000000000000000",
      ["29", "30", "31", "max-safe"],
    ],
    ["est<9007199254740991", ["29", "30", "31"]],
    ["est<9007199254740992", ["29", "30", "31", "max-safe"]],
    ["est>=9007199254740992", []],
  ] as const;
  for (const [source, expected] of cases)
    expect(ids(cut, source), source).toEqual(expected);
});

it("checks Attachment labels, names, paths and URLs and applies literal Task id prefixes", () => {
  const at = task("x").created_at;
  const attachmentId = Schema.decodeUnknownSync(AttachmentId);
  const cut = read([
    task("6AA2-x", {
      attachments: [
        {
          id: attachmentId("a"),
          kind: "file",
          path: "/private/Rate Review.txt",
          added_at: at,
        },
      ],
    }),
    task("6aa2-y", {
      attachments: [
        {
          id: attachmentId("b"),
          kind: "link",
          url: "https://example.invalid/Rate-Review",
          label: "Rate Review",
          added_at: at,
        },
      ],
    }),
    task("other", {
      attachments: [
        {
          id: attachmentId("c"),
          kind: "image",
          path: "/tmp/c",
          name: "Rate Review",
          added_at: at,
        },
      ],
    }),
    task("draft-6AA2", { description: "Rate Review" }),
  ]);
  expect(ids(cut, 'attachment:"  RATE REVIEW "')).toEqual([
    "6AA2-x",
    "6aa2-y",
    "other",
  ]);
  expect(ids(cut, "attachment:EXAMPLE.INVALID")).toEqual(["6aa2-y"]);
  expect(ids(cut, 'attachment:" "')).toEqual([
    "6AA2-x",
    "6aa2-y",
    "other",
    "draft-6AA2",
  ]);
  expect(ids(cut, "id:6Aa2-")).toEqual(["6AA2-x", "6aa2-y"]);
  expect(ids(cut, "id:2-a")).toEqual([]);
});

it("projects early years and spill sentinels once and keeps them ordered and distinct", () => {
  const values = [
    time({ kind: "instant", utc: "0009-01-01T12:00:00Z", time_zone: "UTC" }),
    time({ kind: "instant", utc: "0000-01-01T12:00:00Z", time_zone: "UTC" }),
    time({
      kind: "instant",
      utc: "0000-01-01T01:00:00Z",
      time_zone: "America/Bogota",
    }),
    time({
      kind: "instant",
      utc: "9999-12-31T23:30:00Z",
      time_zone: "Asia/Tokyo",
    }),
    null,
  ] as const;
  const [year9, year0, before, after, missing] = values.map(taskDay);
  expect([year9, year0, before, after, missing]).toEqual([
    "0009-01-01",
    "0000-01-01",
    "before_min",
    "after_max",
    null,
  ]);
  expect([
    compareTaskDay(taskDay(values[2]), day("0000-01-01")),
    compareTaskDay(taskDay(values[3]), day("9999-12-31")),
    compareTaskDay(taskDay(null), day("9999-12-31")),
  ]).toEqual([-1, 1, null]);
  const tasks = ["year9", "year0", "before", "after", "missing"].map(
    (name, i) => task(name, { due_at: values[i] ?? null }),
  );
  const cut = read(tasks);
  expect(ids(cut, "due:0009-01-01")).toEqual(["year9"]);
  expect(ids(cut, "due:0000-01-01")).toEqual(["year0"]);
  expect(ids(cut, "due:none")).toEqual(["missing"]);
  expect(ids(cut, "tomorrow", day("9999-12-31"))).toEqual([]);
  expect(
    filterListView(tasks, { overdue: true }, clock).map(({ id }) => id),
  ).toEqual(["year9", "year0", "before"]);
  expect(
    filterListView(tasks, { today: true }, { day: day("9999-12-31") }),
  ).toEqual([]);
});

it("applies flat planning flags as a post-search AND and preserves Match ranges", () => {
  const rows = planningTasks("irrelevant").map((task) => ({
    ...task,
    search_matches: [{ field: "title", start: 0, end: 4 }],
  }));
  const selected = filterListView(rows, { today: true }, clock);
  expect(selected.map(({ id }) => id)).toEqual([
    "overdue",
    "closed",
    "cancelled",
    "due",
    "scheduled",
    "snoozed",
  ]);
  expect(selected[1]?.search_matches).toEqual([
    { field: "title", start: 0, end: 4 },
  ]);
  expect(
    filterListView(rows, { today: true, overdue: true }, clock).map(
      ({ id }) => id,
    ),
  ).toEqual(["overdue"]);
  expect(filterListView(rows, { today: true, inbox: true }, clock)).toEqual([]);
  expect(
    filterListView(rows, { inbox: true }, clock).map(({ id }) => id),
  ).toEqual(["inbox"]);
});

it("narrows Catalog groups before the meter while List searches the full candidate set", () => {
  const rows = planningTasks("x".repeat(70));
  const args = {
    read: read(rows),
    clock,
    orderedTaskIds: rows.map(({ id }) => id),
  };
  const groups = [
    { name: "Overdue", task_ids: [id("overdue")] },
    { name: "Due today", task_ids: [id("due")] },
    { name: "Scheduled today", task_ids: [id("scheduled")] },
  ];
  const search = (candidates: readonly (typeof rows)[number][]) => {
    const execution = {
      ...taskSearchExecution(),
      work: new TaskSearchWork(70),
    };
    const clauses = parseTaskSearch("rent");
    return candidates.filter(
      (task) => matchTaskSearch(task, clauses, execution).accepted,
    );
  };
  const catalog = filterCatalogCandidates({ ...args, groups });
  expect(search(catalog.candidates).map(({ id }) => id)).toEqual([
    "overdue",
    "due",
    "scheduled",
  ]);
  const catalogGroups = filterCatalogGroups(
    catalog.groups,
    new Set([id("due"), id("overdue")]),
  );
  expect(catalogGroups).toEqual([
    { name: "Overdue", task_ids: ["overdue"] },
    { name: "Due today", task_ids: ["due"] },
    { name: "Scheduled today", task_ids: [] },
  ]);
  const filtered = filterCatalogCandidates({
    ...args,
    groups,
    filter: filter("due:none"),
  });
  expect(filtered.candidates.map(({ id }) => id)).toEqual(["scheduled"]);
  expect(filtered.groups).toEqual([
    { name: "Overdue", task_ids: [] },
    { name: "Due today", task_ids: [] },
    { name: "Scheduled today", task_ids: ["scheduled"] },
  ]);
  expect(() =>
    filterListView(search(filterTaskCandidates(args)), { today: true }, clock),
  ).toThrow(SearchTooBroad);
});

it("accepts literal legacy search text and keeps absent and supplied blank text distinct", () => {
  const rows = [
    task("query", { title: "P1 today" }),
    task("filtered", { title: "P1 today", priority: "P1" }),
    task("not-query", { title: "Rent" }),
  ];
  const candidates = filterTaskCandidates({
    read: read(rows),
    clock,
    orderedTaskIds: rows.map(({ id }) => id),
    filter: filter("p2"),
  });
  const search = (text?: string) =>
    candidates.flatMap((task) => {
      if (text === undefined) return [{ id: task.id }];
      const result = matchTaskSearch(task, parseTaskSearch(text));
      return result.accepted
        ? [{ id: task.id, search_matches: result.matches }]
        : [];
    });
  expect(search("p1 today")).toEqual([
    {
      id: "query",
      search_matches: [
        { field: "title", start: 0, end: 2 },
        { field: "title", start: 3, end: 8 },
      ],
    },
  ]);
  expect(search("")).toEqual([
    { id: "query", search_matches: [] },
    { id: "not-query", search_matches: [] },
  ]);
  expect(search()).toEqual([{ id: "query" }, { id: "not-query" }]);
});
