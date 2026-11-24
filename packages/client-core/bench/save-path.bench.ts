import {
  Bootstrap,
  type Cursor,
  Patch,
  TaskWrite,
  type Through,
} from "@todo/contract";
import { Schema } from "effect";
import { describe, test } from "vitest";
import { buildBootstrap, buildPatch } from "../../sync/src/patch/build.ts";
import { deriveProfile } from "../../sync/src/projection/derive.ts";
import {
  applyProfilePatch,
  profileSnapshotFromBootstrap,
  type TaskQuery,
} from "../src/index.ts";
import { createTaskQueries } from "../src/query/task-query.ts";

const at = "2026-11-13T15:00:00Z";
const priorities = ["P1", "P2", "P3", "P4"] as const;

function buildFixture(shape: {
  name: string;
  taskCount: number;
  projects: number;
  tags: number;
  due: number;
}) {
  const profile = {
    id: "work",
    name: "Work",
    created_at: at,
    updated_at: at,
  } as never;
  const projects = Array.from({ length: shape.projects }, (_, index) => ({
    id: `project-${index}`,
    name: `Project ${index}`,
    profile_id: "work",
    created_at: at,
    updated_at: at,
  })) as never;
  const tags = Array.from({ length: shape.tags }, (_, index) => ({
    id: `tag-${index}`,
    name: `tag${index}`,
    profile_id: "work",
  })) as never;
  const dueEvery = Math.floor(shape.taskCount / shape.due);
  const tasks = Array.from({ length: shape.taskCount }, (_, index) => {
    const status =
      index % 10 === 9 ? "done" : index % 10 === 8 ? "cancelled" : "open";
    return {
      id: `bench-${String(index + 1).padStart(4, "0")}`,
      profile_id: "work",
      title: `Bench ${String(index + 1).padStart(4, "0")}`,
      description: `Description of Bench ${index + 1}`,
      project_id: `project-${index % shape.projects}`,
      priority: priorities[index % 4] ?? "P2",
      scheduled_at: null,
      due_at:
        index % dueEvery === 0 ? { kind: "date", date: "2026-11-20" } : null,
      energy: null,
      estimate_min: null,
      source: "fixture",
      tags: [`tag-${index % shape.tags}`, `tag-${(index + 7) % shape.tags}`],
      version: 1,
      status,
      occurrence: null,
      created_at: at,
      updated_at: at,
      completed_at: null,
      deleted_at: null,
    };
  }) as unknown as readonly ReturnType<typeof deriveProfile>["tasks"][number][];
  const cut = {
    profile,
    projects,
    tags,
    tasks,
    dependencies: [],
    series: [],
    view_clock: { now: at, day: "2026-11-13", time_zone: "UTC" } as never,
  };
  const pos = (seq: number) => ({
    cursor: `initial/${seq}` as Cursor,
    through: { generation: "initial", seq } as Through,
  });
  const before = deriveProfile(cut);
  const edited = tasks.map((entry) =>
    entry.id === "bench-0002"
      ? {
          ...entry,
          title: "Bench 0002 edited",
          version: 2 as typeof entry.version,
          updated_at: "2026-11-13T15:00:01Z" as typeof entry.updated_at,
        }
      : entry,
  );
  const after = deriveProfile({ ...cut, tasks: edited });
  const bootstrap = buildBootstrap(before, pos(100));
  const patch = buildPatch({
    before: { ...before, ...pos(100) },
    after: { ...after, ...pos(101) },
  });
  const editedRow = edited.find(({ id }) => id === "bench-0002");
  if (!editedRow) throw new Error("Missing edited Task");
  const response = {
    operation_position: patch.through,
    ...editedRow,
  };
  return {
    bootstrapJson: JSON.stringify(bootstrap),
    patchJson: JSON.stringify(patch),
    responseJson: JSON.stringify(response),
    before: profileSnapshotFromBootstrap(
      Schema.decodeUnknownSync(Bootstrap)(bootstrap),
    ),
    patch: Schema.decodeUnknownSync(Patch)(patch),
  };
}

const fixtures = [
  buildFixture({
    name: "ordinary (40)",
    taskCount: 40,
    projects: 4,
    tags: 11,
    due: 14,
  }),
  buildFixture({
    name: "large (480)",
    taskCount: 480,
    projects: 12,
    tags: 27,
    due: 160,
  }),
] as const;

const labels = ["ordinary (40)", "large (480)"] as const;
const query: TaskQuery = {
  view: { kind: "catalog", name: "all" },
  order: "planning",
};

for (const [index, label] of labels.entries()) {
  const fixture = fixtures[index];
  if (!fixture) continue;
  const after = applyProfilePatch(fixture.before, fixture.patch);
  if (after === null) throw new Error("Expected patch to apply");
  const queries = createTaskQueries(undefined);
  const signal = new AbortController().signal;
  queries.setCut(fixture.before);
  let flip = false;

  describe(`save-path ${label}`, () => {
    test("decode Save response (JSON.parse + TaskWrite)", async ({ bench }) => {
      await bench("decode Save response (JSON.parse + TaskWrite)", () => {
        Schema.decodeUnknownSync(TaskWrite)(JSON.parse(fixture.responseJson));
      }).run();
    });

    test("decode committed Patch (JSON.parse + Patch)", async ({ bench }) => {
      await bench("decode committed Patch (JSON.parse + Patch)", () => {
        Schema.decodeUnknownSync(Patch)(JSON.parse(fixture.patchJson));
      }).run();
    });

    test("applyProfilePatch", async ({ bench }) => {
      await bench("applyProfilePatch", () => {
        applyProfilePatch(fixture.before, fixture.patch);
      }).run();
    });

    test("search prepare (upserted Task)", async ({ bench }) => {
      await bench("search prepare (upserted Task)", async () => {
        await queries.prepare(
          fixture.patch.tasks.upserted,
          fixture.patch.tasks.removed,
          { signal },
        );
      }).run();
    });

    test("setCut + list query after Patch", async ({ bench }) => {
      await bench("setCut + list query after Patch", async () => {
        flip = !flip;
        queries.setCut(flip ? after : fixture.before);
        await queries.queryTasks(query);
      }).run();
    });
  });
}
