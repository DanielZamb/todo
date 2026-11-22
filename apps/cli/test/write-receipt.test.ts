import { expect, it } from "@effect/vitest";
import { profileSnapshotFromBootstrap } from "@todo/client-core";
import { Task } from "@todo/contract";
import { Schema } from "effect";
import {
  edge,
  full,
  now,
  task,
} from "../../../packages/client-core/test/sync-fixture.ts";
import { receiptView } from "../src/task-output.ts";

const closed = Schema.decodeUnknownSync(Task)({
  ...task("closed"),
  status: "done",
  completed_at: now,
  version: 2,
});
const blocker = task("blocker");
const dependent = task("dependent");
const facts = {
  depends_on: [],
  blocks: [],
  ready: false,
  blocked: false,
  remaining_energy: { energy: 0, unweighted: 0 },
};
const withEdge = profileSnapshotFromBootstrap(
  full({
    tasks: [blocker, dependent, closed],
    dependencies: [edge("dependent", "blocker")],
  }),
);
const withoutEdge = profileSnapshotFromBootstrap(
  full({ tasks: [blocker, closed], dependencies: [] }),
);
const keys = (view: object) => Object.keys(view);

it("prints a closed Task's graph facts in its write receipt once the Profile has a Dependency", () => {
  const view = receiptView(closed, withEdge);
  expect(view).toMatchObject({
    id: "closed",
    version: 2,
    status: "done",
    ...facts,
  });
  expect(keys(view).slice(0, 5)).toEqual([
    "depends_on",
    "blocks",
    "ready",
    "blocked",
    "remaining_energy",
  ]);
  expect(receiptView(dependent, withEdge)).toMatchObject({
    depends_on: ["blocker"],
    blocked: true,
    ready: false,
    remaining_energy: { energy: 4, unweighted: 0 },
  });
});

it("leaves the receipt plain with no Dependency in the Profile or no cut", () => {
  for (const cut of [withoutEdge, undefined]) {
    const view = receiptView(closed, cut);
    expect(view).toMatchObject({ id: "closed", version: 2, status: "done" });
    for (const key of Object.keys(facts)) expect(keys(view)).not.toContain(key);
  }
});

const versioned = (version: number) =>
  Schema.decodeUnknownSync(Task)({ ...closed, version });
const position = (seq: number, generation = "initial") => ({
  operation_position: { generation, seq },
});
const factKeys = Object.keys(facts);
const plain = (view: object) => {
  for (const key of factKeys) expect(Object.keys(view)).not.toContain(key);
};

it("prints the facts when the cut is at or past the reply's position in its generation, or the reply names none", () => {
  for (const reply of [
    { ...closed, ...position(7) },
    { ...closed, ...position(6) },
    { ...closed, ...position(9, "restored") },
    closed,
  ])
    expect(receiptView(reply, withEdge)).toMatchObject(facts);
});

it("keeps the receipt plain when the cut lags the reply, holds another Version or lacks the Task", () => {
  plain(receiptView({ ...closed, ...position(8) }, withEdge));
  const older = profileSnapshotFromBootstrap(
    full({
      tasks: [blocker, dependent, versioned(1)],
      dependencies: [edge("dependent", "blocker")],
    }),
  );
  plain(receiptView(closed, older));
  const newer = profileSnapshotFromBootstrap(
    full({
      tasks: [blocker, dependent, versioned(3)],
      dependencies: [edge("dependent", "blocker")],
    }),
  );
  plain(receiptView(closed, newer));
  const missing = profileSnapshotFromBootstrap(
    full({
      tasks: [blocker, dependent],
      dependencies: [edge("dependent", "blocker")],
    }),
  );
  plain(receiptView(closed, missing));
});
