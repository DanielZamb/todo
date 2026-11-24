import { expect, it } from "@effect/vitest";
import { profileSnapshotFromBootstrap } from "@todo/client-core";
import type { Bootstrap, Task } from "@todo/contract";
import { vi } from "vitest";
import { fixtureTask } from "../tasks/task-fixture.ts";
import type { CatalogQuery } from "./use-search-results.ts";

const layoutCleanups: Array<() => void> = [];
let throwOnPassiveEffect = true;

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  let refSlot = 0;
  const refs: Array<{ current: unknown }> = [];
  return {
    ...actual,
    useState: (initial: unknown) => [
      typeof initial === "function" ? (initial as () => unknown)() : initial,
      () => undefined,
    ],
    useRef: (initial: unknown) => {
      const idx = refSlot++;
      refs[idx] ??= { current: initial };
      return refs[idx];
    },
    useLayoutEffect: (effect: () => undefined | (() => void)) => {
      const cleanup = effect();
      if (cleanup) layoutCleanups.push(cleanup);
    },
    useEffect: () => {
      if (throwOnPassiveEffect) {
        throw new Error(
          "useSearchResults must not schedule in passive useEffect",
        );
      }
    },
  };
});

const { useSearchResults } = await import("./use-search-results.ts");

const at = "2026-11-13T15:00:00Z";
const profileId = "work" as Task["profile_id"];
const t1 = fixtureTask({
  id: "t1" as Task["id"],
  profile_id: profileId,
  priority: "P1",
});
const snapshot = profileSnapshotFromBootstrap({
  kind: "bootstrap",
  profile_id: profileId,
  cursor: "initial/1",
  through: { generation: "initial", seq: 1 },
  view_clock: { now: at, day: "2026-11-13", time_zone: "UTC" },
  tasks: [t1],
  dependencies: [],
  graph: [],
  catalog: {
    profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
    projects: [],
    tags: [],
    counts: { all: 1, today: 0, overdue: 0, scheduled: 0, inbox: 1 },
    views: {
      all: [
        { name: "P1", task_ids: [t1.id] },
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
      inbox: [{ name: "Inbox", task_ids: [t1.id] }],
    },
    dependency_order: [t1.id],
    lightest_first: [t1.id],
  },
} as unknown as Bootstrap);

const query: CatalogQuery = {
  view: { kind: "catalog", name: "all" },
  order: "planning",
  filter: { kind: "And", predicates: [] },
};

it("starts queries in useLayoutEffect before paint and aborts cleanly on cleanup", () => {
  layoutCleanups.length = 0;
  throwOnPassiveEffect = true;
  let capturedSignal: AbortSignal | undefined;
  let ended: string | undefined;

  useSearchResults({
    snapshot,
    query,
    run: (_snap, _q, options) => {
      capturedSignal = options.signal;
      return Promise.resolve({
        kind: "catalog",
        cursor: snapshot.cursor,
        typedWords: [],
        groups: snapshot.catalog.views.all,
        tasks: [t1],
        counts: snapshot.catalog.counts,
      });
    },
    takeInteraction: () =>
      ({
        request: (signal?: AbortSignal) => ({ signal }),
        modelPublished: () => undefined,
        resultCommitted: () => undefined,
        end: (outcome: string) => {
          ended = outcome;
        },
      }) as never,
  });

  expect(capturedSignal).toBeDefined();
  expect(capturedSignal?.aborted).toBe(false);
  expect(layoutCleanups).toHaveLength(1);
  layoutCleanups[0]?.();
  expect(capturedSignal?.aborted).toBe(true);
  expect(ended).toBe("superseded");
});
