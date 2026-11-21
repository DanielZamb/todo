import { expect, it } from "@effect/vitest";
import { Bootstrap } from "@todo/contract";
import { Schema } from "effect";
import { deriveProfile } from "../src/index.ts";
import { at, cut, edge, project, tag, task } from "./fixtures.ts";

it("projects only the selected Profile's visible facts and their surviving edges", () => {
  const visible = task("visible", {
    title: "Retain this title",
    description: "Retain this description",
    project_id: "local-project",
    tags: ["local-tag"],
    version: 3,
  });
  const blocked = task("blocked");
  const spare = task("spare", { priority: "P1" });
  const facts = cut({
    tasks: [
      visible,
      blocked,
      spare,
      task("foreign", {
        profile_id: "other",
        title: "foreign secret",
        project_id: "local-project",
        tags: ["local-tag"],
      }),
      task("deleted", {
        title: "deleted secret",
        deleted_at: at,
        project_id: "local-project",
        tags: ["local-tag"],
      }),
    ],
    projects: [
      project("local-project", "Local"),
      project("foreign-project", "foreign secret", "other"),
    ],
    tags: [
      tag("local-tag", "local"),
      tag("foreign-tag", "foreign secret", "other"),
    ],
    dependencies: [
      edge("foreign", "visible"),
      edge("visible", "deleted"),
      edge("spare", "visible", "other"),
      edge("visible", "missing"),
      edge("blocked", "visible"),
      edge("blocked", "visible"),
    ],
  });
  expect(() => deriveProfile(facts)).not.toThrow();
  const result = deriveProfile(facts);
  expect(result.tasks).toEqual([spare, blocked, visible]);
  expect(result.dependencies).toEqual([
    { profile_id: "work", blocker_id: "visible", dependent_id: "blocked" },
  ]);
  expect(result.graph).toEqual([
    {
      task_id: "spare",
      ready: true,
      blocked: false,
      open_blocker_count: 0,
      remaining_energy: { energy: 0, unweighted: 1 },
    },
    {
      task_id: "visible",
      ready: true,
      blocked: false,
      open_blocker_count: 0,
      remaining_energy: { energy: 0, unweighted: 1 },
    },
    {
      task_id: "blocked",
      ready: false,
      blocked: true,
      open_blocker_count: 1,
      remaining_energy: { energy: 0, unweighted: 2 },
    },
  ]);
  expect(result.catalog.counts).toEqual({
    all: 3,
    today: 0,
    overdue: 0,
    scheduled: 0,
    inbox: 3,
  });
  expect(result.catalog.views.all[1].task_ids).toEqual(["blocked", "visible"]);
  expect(result.catalog.dependency_order).toEqual([
    "spare",
    "visible",
    "blocked",
  ]);
  expect(result.catalog.lightest_first).toEqual([
    "spare",
    "visible",
    "blocked",
  ]);
  expect(
    result.catalog.projects.map(({ id, open_task_count }) => [
      id,
      open_task_count,
    ]),
  ).toEqual([["local-project", 1]]);
  expect(
    result.catalog.tags.map(({ id, open_task_count }) => [id, open_task_count]),
  ).toEqual([["local-tag", 1]]);
  expect(JSON.stringify(result)).not.toMatch(/foreign|deleted secret|missing/);
  expect(
    Schema.decodeUnknownSync(Bootstrap)({
      kind: "bootstrap",
      cursor: "test",
      through: { generation: "initial", seq: 0 },
      ...result,
    }),
  ).toMatchObject(result);
});

it("fails a foreign Project reference without disclosing its id", () => {
  expect(() =>
    deriveProfile(
      cut({
        tasks: [task("A", { project_id: "foreign-secret" })],
        projects: [project("foreign-secret", "secret", "other")],
      }),
    ),
  ).toThrow(/^Inconsistent Profile cut$/);
});

it("fails a dangling Tag reference on a closed Task without disclosing its id", () => {
  expect(() =>
    deriveProfile(
      cut({
        tasks: [task("A", { tags: ["missing-secret"], status: "done" })],
      }),
    ),
  ).toThrow(/^Inconsistent Profile cut$/);
});
