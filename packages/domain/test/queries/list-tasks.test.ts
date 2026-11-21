import { expect, it } from "@effect/vitest";
import {
  enrichTaskListRows,
  evaluateTaskList,
  fieldWords,
  listTasks,
  type PreparedField,
  SearchTooBroad,
  TaskGraph,
  type TaskListFacts,
  type TaskListRequest,
  type TaskListResult,
  TaskSearchWork,
} from "@todo/domain";
import { at, edge, other, profile, task } from "../graph/fixtures.ts";
import {
  clock,
  dates,
  day,
  filter,
  planningTasks,
  project,
  tag,
  time,
} from "../task-query/filter-fixtures.ts";

const idOrder = { order: "id" } as const;
const facts = (
  tasksById: TaskListFacts["tasksById"],
  rest: Partial<TaskListFacts> = {},
): TaskListFacts => ({
  profile_id: profile,
  tasksById,
  edges: [],
  projects: [],
  tags: [],
  ...rest,
});
function rows(result: TaskListResult) {
  if (!result.ok) throw result.error;
  return result.tasks;
}
function ids(
  cut: TaskListFacts,
  request: Partial<TaskListRequest> = {},
  planningDay = clock.day,
) {
  return rows(
    evaluateTaskList(cut, { ...idOrder, ...request }, { day: planningDay }),
  ).map(({ id }) => id);
}

it("forwards the typed request and clock to the bound Read capability and preserves refusal", () => {
  const request = {
    order: "lightest",
    text: "",
    view: { today: true },
  } as const;
  const refusal = new SearchTooBroad(5_000_001);
  expect(
    listTasks(request, clock, (received, day) => {
      expect(received).toEqual({
        order: "lightest",
        text: "",
        view: { today: true },
      });
      expect(day).toEqual({ day: "2030-11-01" });
      return { ok: false, error: refusal };
    }),
  ).toEqual({ ok: false, error: refusal });
});

it("keeps both default orders with invisible Tasks omitted", () => {
  const cut = facts([
    task("a", { priority: "P2" }),
    task("b", { priority: "P1", due_at: dates.today }),
    task("c-deleted", { deleted_at: at }),
    task("d-foreign", { profile_id: other }),
    task("\uE000"),
    task("😀"),
  ]);
  expect(ids(cut)).toEqual(["a", "b", "\uE000", "😀"]);
  expect(ids(cut, { order: "planning" })).toEqual(["b", "a", "😀", "\uE000"]);
});

it("uses the authorized full graph for both dependency orders and enrichment after filtering", () => {
  const cut = facts(
    [
      task("00", { title: "Rent D", priority: "P1" }),
      task("A", { energy: 5 }),
      task("B", { energy: 1, title: "Rent B" }),
      task("C", { energy: 2, title: "Rent C" }),
      task("E", { energy: 3, title: "Rent E", priority: "P4" }),
      task("J", { energy: 1, status: "done" }),
      task("K", { energy: 5, status: "snoozed" }),
    ],
    {
      edges: [
        edge("B", "A"),
        edge("C", "A"),
        edge("00", "B"),
        edge("00", "C"),
        edge("00", "J"),
        edge("J", "K"),
      ],
    },
  );
  const request = { filter: filter("s:open"), text: "rent" };
  expect(ids(cut, { ...request, order: "topo" })).toEqual([
    "B",
    "C",
    "00",
    "E",
  ]);
  expect(ids(cut, { ...request, order: "lightest" })).toEqual([
    "E",
    "B",
    "C",
    "00",
  ]);
  expect(
    rows(
      evaluateTaskList(
        cut,
        { ...idOrder, filter: filter("blocked s:open"), text: '"rent d"' },
        clock,
      ),
    ),
  ).toMatchObject([
    {
      id: "00",
      depends_on: ["B", "C", "J"],
      blocks: [],
      ready: false,
      blocked: true,
      remaining_energy: { energy: 8, unweighted: 1 },
    },
  ]);
  expect(ids(cut, { filter: filter("ready"), text: "rent" })).toEqual(["E"]);
  expect(
    rows(
      evaluateTaskList(cut, { ...idOrder, filter: filter("s:closed") }, clock),
    ),
  ).toMatchObject([
    {
      id: "J",
      depends_on: ["K"],
      blocks: ["00"],
      ready: false,
      blocked: false,
      remaining_energy: { energy: 0, unweighted: 0 },
    },
  ]);
});

it("enriches edgeless Profiles only when the request needs graph fields", () => {
  const cut = facts([task("only")]);
  expect(rows(evaluateTaskList(cut, idOrder, clock))[0]).not.toHaveProperty(
    "depends_on",
  );
  for (const request of [
    { order: "topo" },
    { order: "lightest" },
    { ...idOrder, filter: filter("ready") },
  ] satisfies TaskListRequest[]) {
    expect(rows(evaluateTaskList(cut, request, clock))).toMatchObject([
      {
        id: "only",
        depends_on: [],
        blocks: [],
        ready: true,
        blocked: false,
        remaining_energy: { energy: 0, unweighted: 1 },
      },
    ]);
  }
  expect(ids(cut, { filter: filter("blocked") })).toEqual([]);
});

it("enriches already-selected List rows using the full cut and the effective Filter", () => {
  const candidates = [task("Z"), task("A")];
  const edgeless = TaskGraph.from({
    profile_id: profile,
    tasks: candidates,
    edges: [],
  });
  const plain = { graph: edgeless, edgeCount: 0, ...idOrder };
  expect(enrichTaskListRows(candidates, plain)).toBe(candidates);
  const projected = candidates.map((task) => ({
    ...task,
    depends_on: [],
    blocks: [],
    ready: true,
    blocked: false,
    remaining_energy: { energy: 0, unweighted: 1 },
  }));
  for (const kind of ["Ready", "Blocked"] as const) {
    expect(
      enrichTaskListRows(candidates, {
        ...plain,
        filter: { kind: "And", predicates: [{ kind }] },
      }),
    ).toEqual(projected);
  }
  const edges = [edge("B", "C")];
  const graph = TaskGraph.from({
    profile_id: profile,
    tasks: [...candidates, task("B"), task("C")],
    edges,
  });
  expect(
    enrichTaskListRows(candidates, {
      ...idOrder,
      graph,
      edgeCount: edges.length,
    }),
  ).toEqual(projected);
});

it("distinguishes exact Project names from ids and meets canonical Tag and effort predicates", () => {
  const launch = project("Client Launch", "launch");
  const otherLaunch = project("launch", "other");
  const first = tag(" Ops ", "ops-a");
  const second = tag("ops", "ops-b");
  const eligible = { energy: 3, estimate_min: 29, due_at: dates.bogota };
  const cut = facts(
    [
      task("a", { ...eligible, project_id: launch.id, tags: [first.id] }),
      task("b", { ...eligible, project_id: otherLaunch.id, tags: [second.id] }),
      task("c", {
        ...eligible,
        project_id: launch.id,
        tags: [second.id],
        estimate_min: 30,
      }),
      task("d", {
        ...eligible,
        project_id: launch.id,
        tags: [first.id],
        energy: 2,
      }),
      task("e", {
        ...eligible,
        project_id: launch.id,
        tags: [first.id],
        due_at: dates.utc,
      }),
      task("f"),
    ],
    { projects: [launch, otherLaunch], tags: [first, second] },
  );
  expect(
    ids(cut, { filter: filter("@launch #OPS due:fri e>=3 est<30") }),
  ).toEqual(["b"]);
  expect(
    ids(cut, { filter: filter("project-id:launch #OPS due:fri e>=3 est<30") }),
  ).toEqual(["a"]);
  expect(ids(cut, { filter: filter('@"Client Launch" tag-id:ops-b') })).toEqual(
    ["c"],
  );
  expect(ids(cut, { filter: filter("due:none e:none est:none") })).toEqual([
    "f",
  ]);
  expect(ids(cut, { filter: filter("e<4 est<31") })).toEqual([
    "a",
    "b",
    "c",
    "d",
    "e",
  ]);
});

it("applies flat planning flags and the ruled extreme days", () => {
  const cut = facts(planningTasks(""));
  expect(ids(cut, { view: { today: true }, text: "rent" })).toEqual([
    "overdue",
    "closed",
    "cancelled",
    "due",
    "scheduled",
    "snoozed",
  ]);
  expect(ids(cut, { view: { today: true, overdue: true } })).toEqual([
    "overdue",
  ]);
  expect(ids(cut, { view: { inbox: true } })).toEqual(["inbox"]);
  const extreme = facts([
    task("before", {
      due_at: time({
        kind: "instant",
        utc: "0000-01-01T01:00:00Z",
        time_zone: "America/Bogota",
      }),
    }),
    task("zero", {
      due_at: time({
        kind: "instant",
        utc: "0000-01-01T12:00:00Z",
        time_zone: "UTC",
      }),
    }),
    task("last", { due_at: time({ kind: "date", date: "9999-12-31" }) }),
    task("after", {
      due_at: time({
        kind: "instant",
        utc: "9999-12-31T23:30:00Z",
        time_zone: "Asia/Tokyo",
      }),
    }),
  ]);
  expect(ids(extreme, { view: { overdue: true } }, day("0000-01-01"))).toEqual([
    "before",
  ]);
  expect(
    ids(
      extreme,
      { filter: filter("due:0000-01-01"), view: { today: true } },
      day("0000-01-01"),
    ),
  ).toEqual(["zero"]);
  expect(ids(extreme, { view: { today: true } }, day("9999-12-31"))).toEqual([
    "last",
  ]);
});

it("preserves omitted, blank, exclusion-only and literal UTF-16 Match ranges", () => {
  const cut = facts([
    task("a", { title: "🧭 Straße", description: "Cafe\u0301 Straße" }),
    task("b", { title: "Draft Straße" }),
  ]);
  expect(rows(evaluateTaskList(cut, idOrder, clock))[0]).not.toHaveProperty(
    "search_matches",
  );
  expect(
    rows(evaluateTaskList(cut, { ...idOrder, text: " \t " }, clock)).map(
      ({ search_matches }) => search_matches,
    ),
  ).toEqual([[], []]);
  expect(
    rows(evaluateTaskList(cut, { ...idOrder, text: "-draft" }, clock)),
  ).toMatchObject([{ id: "a", search_matches: [] }]);
  expect(
    rows(
      evaluateTaskList(cut, { ...idOrder, text: "strasse cafe -draft" }, clock),
    ),
  ).toMatchObject([
    {
      id: "a",
      search_matches: [
        { field: "title", start: 3, end: 9 },
        { field: "description", start: 0, end: 5 },
        { field: "description", start: 6, end: 12 },
      ],
    },
  ]);
});

it("shares one meter across prepared candidates after relational filters and before List Today", () => {
  const prepared = new Map<string, PreparedField>();
  function* prepare(value: string) {
    const cached = prepared.get(value);
    if (cached) return cached;
    const result = yield* fieldWords(value);
    prepared.set(value, result);
    return result;
  }
  const cut = facts(
    [
      task("a", { title: "Rent", due_at: dates.today, status: "done" }),
      task("b", { title: "Rent", due_at: dates.tomorrow }),
    ],
    { edges: [edge("b", "a")] },
  );
  const request = { ...idOrder, text: "rent", view: { today: true } };
  const coldWork = new TaskSearchWork(6);
  const warmWork = new TaskSearchWork(6);
  for (const work of [coldWork, warmWork]) {
    const result = evaluateTaskList(cut, request, clock, {
      search: { work, prepare },
    });
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: "search_too_broad",
        message:
          "Search is too broad. Narrow the search with a Project, Tag or Status filter, use fewer or shorter words, or quote a phrase.",
        work: 8.1,
      },
    });
    expect([work.preparedUnits, work.damerauCells, work.clauseVisits]).toEqual([
      8, 0, 1,
    ]);
  }
  const work = new TaskSearchWork(6);
  const narrowed = evaluateTaskList(
    cut,
    { ...request, filter: filter("s:closed") },
    clock,
    { search: { work, prepare } },
  );
  expect(narrowed.ok).toBe(true);
  expect(rows(narrowed)).toMatchObject([
    { id: "a", search_matches: [{ field: "title", start: 0, end: 4 }] },
  ]);
  expect([
    work.preparedUnits,
    work.damerauCells,
    work.clauseVisits,
    work.units,
  ]).toEqual([4, 0, 1, 4.1]);
});
