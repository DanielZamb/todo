import { expect, it } from "@effect/vitest";
import {
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import { type Bootstrap, Task } from "@todo/contract";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import { fixtureTask } from "../tasks/task-fixture.ts";
import { TaskSpotlight } from "./task-spotlight.tsx";
import {
  computeTaskSpotlight,
  spotlightDueLabel,
} from "./task-spotlight-model.ts";
import type {
  CatalogQuery,
  CatalogSearchResult,
} from "./use-search-results.ts";

const at = "2026-11-24T12:00:00Z";
const profileId = Task.fields.profile_id.make("work");

const dueTop = fixtureTask({
  id: Task.fields.id.make("t-due"),
  profile_id: profileId,
  title: "Prepare release notes",
  priority: "P1",
  energy: 5,
  due_at: { kind: "date", date: "2026-11-24" } as unknown as Task["due_at"],
  project_id: "proj-1" as Task["project_id"],
});

const heavyNext = fixtureTask({
  id: Task.fields.id.make("t-heavy"),
  profile_id: profileId,
  title: "Audit release dependencies",
  priority: "P2",
  energy: 4,
  due_at: { kind: "date", date: "2026-11-29" } as unknown as Task["due_at"],
});

const unblocker = fixtureTask({
  id: Task.fields.id.make("t-unblock"),
  profile_id: profileId,
  title: "Ship release script",
  priority: "P3",
  energy: 2,
});

const blockedOpen = fixtureTask({
  id: Task.fields.id.make("t-dependent-open"),
  profile_id: profileId,
  title: "Follow-up task",
  status: "open",
});

const closedCandidate = fixtureTask({
  id: Task.fields.id.make("t-closed"),
  profile_id: profileId,
  title: "Closed urgent",
  priority: "P1",
  energy: 5,
  status: "done",
  due_at: { kind: "date", date: "2026-11-20" } as unknown as Task["due_at"],
});

const snapshot: ProfileSnapshot = profileSnapshotFromBootstrap({
  kind: "bootstrap",
  profile_id: profileId,
  cursor: "initial/1",
  through: { generation: "initial", seq: 1 },
  view_clock: { now: at, day: "2026-11-24", time_zone: "UTC" },
  tasks: [dueTop, heavyNext, unblocker, blockedOpen, closedCandidate],
  dependencies: [
    {
      profile_id: profileId,
      blocker_id: unblocker.id,
      dependent_id: blockedOpen.id,
    },
  ],
  graph: [],
  catalog: {
    profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
    projects: [
      {
        id: "proj-1",
        name: "Launch",
        profile_id: profileId,
        created_at: at,
        updated_at: at,
        open_task_count: 1,
      },
    ],
    tags: [],
    counts: { all: 4, today: 1, overdue: 0, scheduled: 2, inbox: 2 },
    views: {
      all: [
        { name: "P1", task_ids: [dueTop.id, closedCandidate.id] },
        { name: "P2", task_ids: [heavyNext.id] },
        { name: "P3", task_ids: [unblocker.id, blockedOpen.id] },
        { name: "P4", task_ids: [] },
      ],
      today: [
        { name: "Overdue", task_ids: [] },
        { name: "Due today", task_ids: [dueTop.id] },
        { name: "Scheduled today", task_ids: [] },
      ],
      overdue: [{ name: "Overdue", task_ids: [] }],
      scheduled: [{ name: "Scheduled", task_ids: [dueTop.id, heavyNext.id] }],
      inbox: [{ name: "Inbox", task_ids: [unblocker.id, blockedOpen.id] }],
    },
    dependency_order: [dueTop.id, unblocker.id, blockedOpen.id, heavyNext.id],
    lightest_first: [unblocker.id, heavyNext.id, dueTop.id, blockedOpen.id],
  },
} as unknown as Bootstrap);

const emptyResult: CatalogSearchResult = {
  kind: "catalog",
  cursor: snapshot.cursor,
  typedWords: [],
  groups: [],
  tasks: [],
  counts: snapshot.catalog.counts,
};

const emptyQuery: CatalogQuery = {
  view: { kind: "catalog", name: "all" },
  order: "planning",
  filter: { kind: "And", predicates: [] },
  input: "zzz" as never,
};

vi.mock("./use-search-results.ts", () => ({
  useSearchResults: () => ({
    layout: { current: null },
    rows: emptyResult,
    rowsSnapshot: snapshot,
    rowsQuery: emptyQuery,
    pending: false,
    message: undefined,
  }),
}));

const { TaskSearch } = await import("./task-search.tsx");

it("selects distinct open due, energy, and unblocks spotlight tasks deterministically from view_clock", () => {
  expect(spotlightDueLabel(-3)).toBe("Overdue 3 days");
  expect(spotlightDueLabel(-1)).toBe("Overdue since yesterday");
  expect(spotlightDueLabel(0)).toBe("Due today");
  expect(spotlightDueLabel(1)).toBe("Due tomorrow");
  expect(spotlightDueLabel(5)).toBe("Due in 5 days");

  const items = computeTaskSpotlight(
    [dueTop, heavyNext, unblocker, closedCandidate],
    snapshot,
  );
  expect(items.map((item) => [item.reason, item.task.id, item.fact])).toEqual([
    ["due", dueTop.id, "Due today"],
    ["energy", heavyNext.id, "Energy 4 of 5"],
    ["unblocks", unblocker.id, "Unblocks 1 task"],
  ]);

  const html = renderToStaticMarkup(
    <TaskSpotlight
      items={items.map((item) => ({
        ...item,
        task: {
          ...item.task,
          search_matches: [{ field: "title", start: 8, end: 15 }],
        },
      }))}
      onOpen={() => {}}
    />,
  );
  expect(html).toContain("Look here first");
  expect(html).toContain("Due soonest");
  expect(html).toContain("Heaviest");
  expect(html).toContain("Unblocks most");
  expect(html).toContain("task-search-match");
  expect(html).toContain("Launch");
});

it("renders centered No matching tasks empty state with Clear search button when search returns zero rows", () => {
  const html = renderToStaticMarkup(
    <TaskSearch
      snapshot={snapshot}
      queryTasks={() => undefined}
      view="all"
      compact={false}
      order={{ value: "planning", select: () => {} }}
      renderResults={() => <div className="should-not-render" />}
    />,
  );
  expect(html).toContain("No matching tasks");
  expect(html).toContain(
    '<button class="empty-state-cta" data-variant="solid" data-slot="button" type="button">Clear search</button>',
  );
  expect(html).toContain('class="task-list-total">0 tasks</footer>');
});
