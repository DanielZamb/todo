import { expect, it } from "@effect/vitest";
import {
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import { type Bootstrap, Task } from "@todo/contract";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import { fixtureTask } from "../tasks/task-fixture.ts";
import type {
  CatalogQuery,
  CatalogSearchResult,
} from "./use-search-results.ts";

const at = "2026-11-13T15:00:00Z";
const profileId = Task.fields.profile_id.make("work");
const e1 = fixtureTask({
  id: Task.fields.id.make("e1"),
  profile_id: profileId,
  priority: "P1",
});
const a1 = fixtureTask({
  id: Task.fields.id.make("a1"),
  profile_id: profileId,
  priority: "P1",
});

function makeSnapshot(cursor: string): ProfileSnapshot {
  return profileSnapshotFromBootstrap({
    kind: "bootstrap",
    profile_id: profileId,
    cursor,
    through: { generation: "initial", seq: 100 },
    view_clock: { now: at, day: "2026-11-13", time_zone: "UTC" },
    tasks: [e1, a1],
    dependencies: [],
    graph: [],
    catalog: {
      profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
      projects: [],
      tags: [],
      counts: { all: 2, today: 0, overdue: 0, scheduled: 0, inbox: 2 },
      views: {
        all: [
          { name: "P1", task_ids: [e1.id, a1.id] },
          { name: "P2", task_ids: [] },
          { name: "P3", task_ids: [] },
          { name: "P4", task_ids: [] },
        ],
        today: [
          { name: "Overdue", task_ids: [] },
          { name: "Due today", task_ids: [] },
          { name: "Scheduled today", task_ids: [] },
        ],
        overdue: [{ name: "Overdue", task_ids: [] }],
        scheduled: [{ name: "Scheduled", task_ids: [] }],
        inbox: [{ name: "Inbox", task_ids: [e1.id, a1.id] }],
      },
      dependency_order: [e1.id, a1.id],
      lightest_first: [e1.id, a1.id],
    },
  } as unknown as Bootstrap);
}

const s1 = makeSnapshot("initial/100");
const s2 = makeSnapshot("initial/101");
const r1: CatalogSearchResult = {
  kind: "catalog",
  cursor: s1.cursor,
  typedWords: [],
  groups: s1.catalog.views.all,
  tasks: [e1, a1],
  counts: s1.catalog.counts,
};
const q1Planning: CatalogQuery = {
  view: { kind: "catalog", name: "all" },
  order: "planning",
  filter: { kind: "And", predicates: [] },
};

vi.mock("./use-search-results.ts", () => ({
  useSearchResults: () => ({
    layout: { current: null },
    rows: r1,
    rowsSnapshot: s1,
    rowsQuery: q1Planning,
    pending: true,
    message: undefined,
  }),
}));

const { TaskSearch } = await import("./task-search.tsx");

it("passes the retained rowsSnapshot and sorts displayed groups with rowsQuery rather than the incoming snapshot or query", () => {
  let captured:
    | { displayed: CatalogSearchResult; passedSnapshot: ProfileSnapshot }
    | undefined;
  renderToStaticMarkup(
    <TaskSearch
      snapshot={s2}
      queryTasks={() => undefined}
      view="all"
      compact={false}
      order={{ value: "topo", select: () => {} }}
      renderResults={(displayed, passedSnapshot) => {
        captured = { displayed, passedSnapshot };
        return <div />;
      }}
    />,
  );
  if (!captured) throw new Error("Expected renderResults to be called");
  expect(captured.passedSnapshot).toBe(s1);
  expect(captured.displayed.groups[0]?.task_ids).toEqual([a1.id, e1.id]);
});
