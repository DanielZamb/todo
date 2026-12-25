import { expect, it } from "@effect/vitest";
import {
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import { type Bootstrap, Task } from "@todo/contract";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import type { CatalogSearchResult } from "../search/use-search-results.ts";
import { fixtureTask } from "./task-fixture.ts";

const at = "2026-11-13T15:00:00Z";
const profileId = Task.fields.profile_id.make("work");
const projectId = "proj-1" as NonNullable<Task["project_id"]>;
const task = fixtureTask({
  id: Task.fields.id.make("task-1"),
  profile_id: profileId,
  project_id: projectId,
  priority: "P1",
});

function makeSnapshot(projectName: string, cursor: string): ProfileSnapshot {
  return profileSnapshotFromBootstrap({
    kind: "bootstrap",
    profile_id: profileId,
    cursor,
    through: { generation: "initial", seq: 100 },
    view_clock: { now: at, day: "2026-11-13", time_zone: "UTC" },
    tasks: [task],
    dependencies: [],
    graph: [
      {
        task_id: task.id,
        ready: true,
        blocked: false,
        open_blocker_count: 0,
        remaining_energy: { energy: 0, unweighted: 0 },
      },
    ],
    catalog: {
      profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
      projects: [
        {
          id: projectId,
          name: projectName,
          profile_id: profileId,
          created_at: at,
          updated_at: at,
          open_task_count: 1,
        },
      ],
      tags: [],
      counts: { all: 1, today: 0, overdue: 0, scheduled: 0, inbox: 1 },
      views: {
        all: [
          { name: "P1", task_ids: [task.id] },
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
        inbox: [{ name: "Inbox", task_ids: [task.id] }],
      },
      dependency_order: [task.id],
      lightest_first: [task.id],
    },
  } as unknown as Bootstrap);
}

const s1 = makeSnapshot("Old Cut Project", "initial/100");
const s2 = makeSnapshot("Incoming Cut Project", "initial/101");
const r1: CatalogSearchResult = {
  kind: "catalog",
  cursor: s1.cursor,
  typedWords: [],
  groups: s1.catalog.views.all,
  tasks: [task],
  counts: s1.catalog.counts,
};

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) =>
      getSnapshot(),
  };
});

vi.mock("../search/task-search.tsx", () => ({
  TaskSearch: ({
    renderResults,
  }: {
    renderResults: (
      result: CatalogSearchResult,
      snapshot: ProfileSnapshot,
    ) => ReactNode;
  }) => <>{renderResults(r1, s1)}</>,
}));

const { TaskWorkspace } = await import("./workspace.tsx");

it("passes rowsSnapshot rather than the incoming snapshot into TaskList so signals match the retained rows", () => {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const previousMatchMedia = globalThis.matchMedia;
  globalThis.document = {
    documentElement: { dataset: {} },
    addEventListener() {},
    removeEventListener() {},
  } as unknown as Document;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
  } as unknown as typeof globalThis & Window;
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;

  try {
    const html = renderToStaticMarkup(
      <TaskWorkspace
        bridge={
          { setCompact: async () => {}, copyText: async () => {} } as never
        }
        session={
          {
            reconnect: async () => {},
            choose: () => {},
            signOut: async () => {},
            queryTasks: () => undefined,
            clearHistory: () => {},
            openHistory: async () => {},
            draftsFor: () => ({
              editors: new Map(),
              opened: undefined,
              quickAdd: undefined,
            }),
          } as never
        }
        state={{
          kind: "profile",
          snapshot: s2,
          profiles: [{ id: profileId, name: "Work" }],
          pending: [],
          canWrite: true,
          reconnecting: false,
        }}
      />,
    );
    expect(html).toContain(
      '<span class="task-project" title="Old Cut Project">Old Cut Project</span>',
    );
    expect(html).not.toContain(
      '<span class="task-project" title="Incoming Cut Project">',
    );
  } finally {
    globalThis.document = previousDocument;
    globalThis.window = previousWindow;
    globalThis.matchMedia = previousMatchMedia;
  }
});
