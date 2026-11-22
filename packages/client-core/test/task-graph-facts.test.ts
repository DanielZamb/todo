import { expect, it } from "@effect/vitest";
import { Task } from "@todo/contract";
import { Schema } from "effect";
import {
  profileSnapshotFromBootstrap,
  taskWithGraphFacts,
} from "../src/index.ts";
import { edge, full, now, task } from "./sync-fixture.ts";

const facts = (row: object) => {
  const { depends_on, blocks, ready, blocked, remaining_energy } =
    row as Record<string, unknown>;
  return { depends_on, blocks, ready, blocked, remaining_energy };
};
const closed = Schema.decodeUnknownSync(Task)({
  ...task("closed"),
  status: "done",
  completed_at: now,
});
const blocker = task("blocker");
const dependent = task("dependent");
const lone = task("lone", undefined, { energy: null });
const withEdge = profileSnapshotFromBootstrap(
  full({
    tasks: [blocker, dependent, closed, lone],
    dependencies: [edge("dependent", "blocker")],
  }),
);

it("gives a closed Task, an open blocker and a blocked dependent their graph facts once the Profile has a Dependency", () => {
  expect(facts(taskWithGraphFacts(withEdge, closed))).toEqual({
    depends_on: [],
    blocks: [],
    ready: false,
    blocked: false,
    remaining_energy: { energy: 0, unweighted: 0 },
  });
  expect(facts(taskWithGraphFacts(withEdge, blocker))).toEqual({
    depends_on: [],
    blocks: ["dependent"],
    ready: true,
    blocked: false,
    remaining_energy: { energy: 2, unweighted: 0 },
  });
  expect(facts(taskWithGraphFacts(withEdge, dependent))).toEqual({
    depends_on: ["blocker"],
    blocks: [],
    ready: false,
    blocked: true,
    remaining_energy: { energy: 4, unweighted: 0 },
  });
  expect(facts(taskWithGraphFacts(withEdge, lone))).toEqual({
    depends_on: [],
    blocks: [],
    ready: true,
    blocked: false,
    remaining_energy: { energy: 0, unweighted: 1 },
  });
});

it("returns the Task unchanged when the Profile has no Dependency or the cut lacks the Task", () => {
  const plain = profileSnapshotFromBootstrap(
    full({ tasks: [blocker, closed], dependencies: [] }),
  );
  expect(taskWithGraphFacts(plain, closed)).toBe(closed);
  expect(taskWithGraphFacts(withEdge, task("elsewhere"))).toEqual(
    task("elsewhere"),
  );
  expect(Object.keys(taskWithGraphFacts(plain, closed))).not.toContain("ready");
});

it("keeps every field of the Task it decorates", () => {
  expect(taskWithGraphFacts(withEdge, dependent)).toMatchObject(dependent);
});
