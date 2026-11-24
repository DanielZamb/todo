import { expect, it } from "@effect/vitest";
import { Bootstrap, type Cursor, Patch, type Through } from "@todo/contract";
import { Schema } from "effect";
import { buildBootstrap, buildPatch } from "../../sync/src/patch/build.ts";
import {
  deriveProfile,
  type ProfileCut,
} from "../../sync/src/projection/derive.ts";
import {
  applyProfilePatch,
  profileSnapshotFromBootstrap,
  type TaskQuery,
} from "../src/index.ts";
import { createTaskQueries } from "../src/query/task-query.ts";
import { frame, openFeed, setup, snapshotAt } from "./sync-fixture.ts";

const at = "2026-11-13T15:00:00Z";
const priorities = ["P1", "P2", "P3", "P4"] as const;

function build480Cut(): ProfileCut {
  const profile = {
    id: "work",
    name: "Work",
    created_at: at,
    updated_at: at,
  } as unknown as ProfileCut["profile"];
  const projects = Array.from({ length: 12 }, (_, index) => ({
    id: `project-${index}`,
    name: `Project ${index}`,
    profile_id: "work",
    created_at: at,
    updated_at: at,
  })) as never;
  const tags = Array.from({ length: 27 }, (_, index) => ({
    id: `tag-${index}`,
    name: `tag${index}`,
    profile_id: "work",
  })) as never;
  const tasks = Array.from({ length: 480 }, (_, index) => {
    const id = `bench-${String(index + 1).padStart(4, "0")}`;
    const status =
      index % 10 === 9 ? "done" : index % 10 === 8 ? "cancelled" : "open";
    return {
      id,
      profile_id: "work",
      title:
        index === 1
          ? "Bench 0002 alpha"
          : `Bench ${String(index + 1).padStart(4, "0")}`,
      description: `Description of Bench ${index + 1}`,
      project_id: `project-${index % 12}`,
      priority: priorities[index % 4] ?? "P2",
      scheduled_at: null,
      due_at: index % 3 === 0 ? { kind: "date", date: "2026-11-20" } : null,
      energy: null,
      estimate_min: null,
      source: "fixture",
      tags: [`tag-${index % 27}`, `tag-${(index + 7) % 27}`],
      version: 1,
      status,
      occurrence: null,
      created_at: at,
      updated_at: at,
      completed_at: null,
      deleted_at: null,
    };
  }) as unknown as readonly ReturnType<typeof deriveProfile>["tasks"][number][];
  const view_clock = {
    now: at,
    day: "2026-11-13",
    time_zone: "UTC",
  } as unknown as ProfileCut["view_clock"];
  return {
    profile,
    projects,
    tags,
    tasks,
    dependencies: [],
    series: [],
    view_clock,
  };
}

const pos = (seq: number) => ({
  cursor: `initial/${seq}` as Cursor,
  through: { generation: "initial", seq } as Through,
});

it("updates incremental search preparation and catalog query parity across a real 480-Task Title Patch while reusing untouched Task objects", async () => {
  const baseCut = build480Cut();
  const beforeProj = deriveProfile(baseCut);
  const editedTasks = baseCut.tasks.map((task) =>
    task.id === "bench-0002"
      ? {
          ...task,
          title: "Bench 0002 omega",
          version: 2 as typeof task.version,
          updated_at: "2026-11-13T15:00:01Z" as typeof task.updated_at,
        }
      : task,
  );
  const afterProj = deriveProfile({ ...baseCut, tasks: editedTasks });
  const bootstrap = Schema.decodeUnknownSync(Bootstrap)(
    buildBootstrap(beforeProj, pos(100)),
  );
  const patch = Schema.decodeUnknownSync(Patch)(
    buildPatch({
      before: { ...beforeProj, ...pos(100) },
      after: { ...afterProj, ...pos(101) },
    }),
  );

  const preparations: string[] = [];
  const stream = openFeed(frame(bootstrap));
  const { sync } = setup(
    [stream.respond],
    {},
    undefined,
    ({ stage, outcome }) => {
      if (stage === "search_preparation") preparations.push(outcome);
    },
  );

  const searchAlpha: TaskQuery = {
    view: { kind: "catalog", name: "all" },
    order: "planning",
    input: { kind: "text", text: "alpha" },
  };
  const searchOmega: TaskQuery = {
    view: { kind: "catalog", name: "all" },
    order: "planning",
    input: { kind: "text", text: "omega" },
  };
  const allPlanning: TaskQuery = {
    view: { kind: "catalog", name: "all" },
    order: "planning",
  };

  try {
    await snapshotAt(sync, bootstrap.cursor);
    const beforeAll = await sync.queryTasks(allPlanning);
    const beforeAlpha = await sync.queryTasks(searchAlpha);
    const beforeOmega = await sync.queryTasks(searchOmega);
    if (
      beforeAll.kind !== "catalog" ||
      beforeAlpha.kind !== "catalog" ||
      beforeOmega.kind !== "catalog"
    )
      throw new Error("Expected catalog results");
    expect(beforeAlpha.tasks.map((task) => task.id)).toEqual(["bench-0002"]);
    expect(beforeOmega.tasks).toEqual([]);

    stream.send(frame(patch));
    await snapshotAt(sync, patch.cursor);

    expect(preparations).toEqual(["completed", "completed"]);

    const afterAll = await sync.queryTasks(allPlanning);
    const afterAlpha = await sync.queryTasks(searchAlpha);
    const afterOmega = await sync.queryTasks(searchOmega);

    const freshSnapshot = profileSnapshotFromBootstrap(
      Schema.decodeUnknownSync(Bootstrap)(buildBootstrap(afterProj, pos(101))),
    );
    const freshQueries = createTaskQueries(undefined);
    const signal = new AbortController().signal;
    await freshQueries.prepare([...freshSnapshot.tasks.values()], [], {
      signal,
    });
    freshQueries.setCut(freshSnapshot);
    const freshAll = await freshQueries.queryTasks(allPlanning);
    const freshOmega = await freshQueries.queryTasks(searchOmega);

    expect(afterAll).toEqual(freshAll);
    expect(afterAlpha.kind === "catalog" ? afterAlpha.tasks : []).toEqual([]);
    expect(afterOmega).toEqual(freshOmega);
    if (afterOmega.kind !== "catalog") throw new Error("Expected catalog");
    expect(
      afterOmega.tasks.map(({ id, search_matches }) => [id, search_matches]),
    ).toEqual([["bench-0002", [{ field: "title", start: 11, end: 16 }]]]);

    if (afterAll.kind !== "catalog") throw new Error("Expected catalog");
    const beforeById = new Map(beforeAll.tasks.map((task) => [task.id, task]));
    let same = 0;
    let changed = 0;
    for (const task of afterAll.tasks) {
      if (beforeById.get(task.id) === task) same++;
      else changed++;
    }
    expect(same).toBe(479);
    expect(changed).toBe(1);
  } finally {
    sync.stop();
    await sync.done;
  }
});

it("matches a fresh query engine on Priority edit, Dependency add, absent-Task removal, and 481st Task upsert across 480 Tasks", async () => {
  const baseCut = build480Cut();
  const beforeProj = deriveProfile(baseCut);
  const bootstrap = Schema.decodeUnknownSync(Bootstrap)(
    buildBootstrap(beforeProj, pos(100)),
  );
  const beforeSnapshot = profileSnapshotFromBootstrap(bootstrap);

  const queries = createTaskQueries(undefined);
  const signal = new AbortController().signal;
  await queries.prepare([...beforeSnapshot.tasks.values()], [], { signal });
  queries.setCut(beforeSnapshot);
  const allPlanning: TaskQuery = {
    view: { kind: "catalog", name: "all" },
    order: "planning",
  };
  const beforeAll = await queries.queryTasks(allPlanning);
  if (beforeAll.kind !== "catalog") throw new Error("Expected catalog");
  const beforeMap = new Map(beforeAll.tasks.map((task) => [task.id, task]));

  async function assertAgainstFresh(
    nextCut: ReturnType<typeof build480Cut>,
    query: TaskQuery,
    seq: number,
    expectedSameCount: number,
  ) {
    const afterProj = deriveProfile(nextCut);
    const patch = Schema.decodeUnknownSync(Patch)(
      buildPatch({
        before: { ...beforeProj, ...pos(100) },
        after: { ...afterProj, ...pos(seq) },
      }),
    );
    const nextSnapshot = applyProfilePatch(beforeSnapshot, patch);
    if (nextSnapshot === null) throw new Error("Expected patch to apply");

    const local = createTaskQueries(undefined);
    await local.prepare([...beforeSnapshot.tasks.values()], [], { signal });
    local.setCut(beforeSnapshot);
    await local.queryTasks(query);
    await local.prepare(patch.tasks.upserted, patch.tasks.removed, { signal });
    local.setCut(nextSnapshot);
    const patchedResult = await local.queryTasks(query);

    const freshSnapshot = profileSnapshotFromBootstrap(
      Schema.decodeUnknownSync(Bootstrap)(buildBootstrap(afterProj, pos(seq))),
    );
    const fresh = createTaskQueries(undefined);
    await fresh.prepare([...freshSnapshot.tasks.values()], [], { signal });
    fresh.setCut(freshSnapshot);
    const freshResult = await fresh.queryTasks(query);

    expect(patchedResult).toEqual(freshResult);
    let same = 0;
    for (const [id, task] of beforeSnapshot.tasks) {
      if (nextSnapshot.tasks.get(id) === task) same++;
    }
    expect(same).toBe(expectedSameCount);
  }

  // 1. Priority edit: bench-0002 P2 -> P1
  await assertAgainstFresh(
    {
      ...baseCut,
      tasks: baseCut.tasks.map((task) =>
        task.id === "bench-0002"
          ? {
              ...task,
              priority: "P1",
              version: 2 as typeof task.version,
            }
          : task,
      ),
    },
    allPlanning,
    101,
    479,
  );

  // 2. Dependency add: bench-0002 depends on bench-0001
  const blockedQuery: TaskQuery = {
    view: { kind: "catalog", name: "all" },
    filter: { kind: "And", predicates: [{ kind: "Blocked" }] },
  };
  await assertAgainstFresh(
    {
      ...baseCut,
      dependencies: [
        {
          profile_id: baseCut.profile.id,
          dependent_id: "bench-0002" as (typeof baseCut.tasks)[number]["id"],
          blocker_id: "bench-0001" as (typeof baseCut.tasks)[number]["id"],
        },
      ],
    },
    blockedQuery,
    102,
    480,
  );

  // 3. Patch removing an absent Task id
  const noopRemovePatch = Schema.decodeUnknownSync(Patch)({
    kind: "patch",
    profile_id: "work",
    cursor: "initial/103",
    predecessor: "initial/100",
    through: { generation: "initial", seq: 103 },
    view_clock: baseCut.view_clock,
    tasks: { upserted: [], removed: ["missing-task"] },
    dependencies: { added: [], removed: [] },
    graph: { upserted: [], removed: [] },
  });
  const afterRemove = applyProfilePatch(beforeSnapshot, noopRemovePatch);
  if (afterRemove === null) throw new Error("Expected patch to apply");
  expect(afterRemove.tasks.size).toBe(480);
  expect(
    [...afterRemove.tasks.values()].every(
      (task) => beforeSnapshot.tasks.get(task.id) === task,
    ),
  ).toBe(true);
  expect(beforeMap.size).toBe(480);

  // 4. Patch upserting a new 481st Task
  const extra = {
    ...baseCut.tasks[0],
    id: "bench-0481",
    title: "Bench 0481",
    status: "open",
  } as (typeof baseCut.tasks)[number];
  await assertAgainstFresh(
    { ...baseCut, tasks: [...baseCut.tasks, extra] },
    allPlanning,
    104,
    480,
  );
});
