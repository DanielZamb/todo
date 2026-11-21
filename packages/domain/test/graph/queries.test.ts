import { expect, it } from "@effect/vitest";
import {
  CalendarDate,
  criticalPath,
  dependencyOrder,
  dependencyState,
  Instant,
  lightestNext,
  reachable,
  remainingEnergy,
  TimeZoneId,
} from "@todo/domain";
import { Schema } from "effect";
import {
  at,
  diamondEdges,
  diamondTasks,
  edge,
  graph,
  id,
  task,
} from "./fixtures.ts";

it("deduplicates unresolved ancestors in the literal c15 diamond", () => {
  const current = graph([...diamondTasks].reverse(), diamondEdges);
  expect(dependencyOrder(current)).toEqual(["A", "B", "C", "D"]);
  expect(remainingEnergy(current, id("D"))).toEqual({
    energy: 10,
    unweighted: 0,
  });
  expect(lightestNext(current, id("D"))).toEqual(["A"]);
  expect(criticalPath(current)).toEqual({
    chain: ["A", "C", "D"],
    energy: 8,
    unweighted: 0,
  });
  expect([...reachable(current, id("D"), "upstream")]).toEqual(["B", "C", "A"]);
  expect([...reachable(current, id("A"), "downstream")]).toEqual([
    "B",
    "C",
    "D",
  ]);
  expect(dependencyState(current, id("D"))).toEqual({
    ready: false,
    blocked: true,
  });
  expect(dependencyState(current, id("A"))).toEqual({
    ready: true,
    blocked: false,
  });
  expect(dependencyState(current, id("missing"))).toEqual({
    ready: false,
    blocked: false,
  });
});

it("cuts the Energy walk at both closed statuses and keeps structural reachability", () => {
  const current = graph(
    [
      task("A", { energy: 1 }),
      task("B", { energy: 2, status: "done" }),
      task("C", { energy: 3, status: "cancelled" }),
      task("D", { energy: 4, status: "snoozed" }),
    ],
    [edge("B", "C"), edge("C", "A"), edge("D", "B"), edge("D", "C")],
  );
  expect(dependencyState(current, id("D"))).toEqual({
    ready: true,
    blocked: false,
  });
  expect(dependencyState(current, id("B"))).toEqual({
    ready: false,
    blocked: false,
  });
  expect(dependencyState(current, id("C"))).toEqual({
    ready: false,
    blocked: false,
  });
  expect(remainingEnergy(current, id("D"))).toEqual({
    energy: 4,
    unweighted: 0,
  });
  expect(remainingEnergy(current, id("C"))).toEqual({
    energy: 0,
    unweighted: 0,
  });
  expect(lightestNext(current, id("D"))).toEqual(["D"]);
  expect(lightestNext(current, id("B"))).toEqual([]);
  expect([...reachable(current, id("D"), "upstream")]).toEqual(["B", "C", "A"]);
  expect(criticalPath(current)).toEqual({
    chain: ["D"],
    energy: 4,
    unweighted: 0,
  });
});

it("sorts lightest next by known Energy then Dependency order, leaving missing Energy last", () => {
  const current = graph(
    [
      task("A", { priority: "P1", energy: 4 }),
      task("B", { priority: "P2", energy: 1, status: "snoozed" }),
      task("C", { priority: "P1", energy: 1 }),
      task("U", { priority: "P3" }),
      task("R", { priority: "P4", energy: 2 }),
    ],
    [edge("R", "A"), edge("R", "B"), edge("R", "C"), edge("R", "U")],
  );
  expect(dependencyState(current, id("B"))).toEqual({
    ready: true,
    blocked: false,
  });
  expect(
    dependencyState(
      graph([task("A"), task("B", { status: "snoozed" })], [edge("A", "B")]),
      id("A"),
    ),
  ).toEqual({ ready: false, blocked: true });
  expect(remainingEnergy(current, id("R"))).toEqual({
    energy: 8,
    unweighted: 1,
  });
  expect(lightestNext(current, id("R"))).toEqual(["C", "B", "A", "U"]);
  const energies = new Map(
    current.tasks().map(({ id }) => [id, remainingEnergy(current, id)]),
  );
  expect(dependencyOrder(current, energies)).toEqual(["U", "C", "B", "A", "R"]);
});

it("preserves the exact c15 priority, instant, calendar date and id fixture", () => {
  const instant = {
    kind: "instant",
    utc: at,
    time_zone: Schema.decodeUnknownSync(TimeZoneId)("UTC"),
  } as const;
  const date = {
    kind: "date",
    date: Schema.decodeUnknownSync(CalendarDate)("2026-11-10"),
  } as const;
  const tasks = [
    task("Z", { priority: "P1" }),
    task("D"),
    task("C", { due_at: date }),
    task("B", { due_at: instant }),
    task("A", { due_at: instant }),
  ];
  expect(dependencyOrder(graph(tasks))).toEqual(["Z", "A", "B", "C", "D"]);
  expect(dependencyOrder(graph(tasks, [edge("A", "D")]))).toEqual([
    "Z",
    "B",
    "C",
    "D",
    "A",
  ]);
  expect(dependencyOrder(graph([...tasks].reverse()))).toEqual([
    "Z",
    "A",
    "B",
    "C",
    "D",
  ]);
  expect(dependencyOrder(graph([task("Z"), task("A")]))).toEqual(["A", "Z"]);
  const prior = Schema.decodeUnknownSync(Instant)("2026-11-08T06:00:00Z");
  expect(
    dependencyOrder(graph([task("A"), task("Z", { created_at: prior })])),
  ).toEqual(["Z", "A"]);
  expect(
    dependencyOrder(
      graph([task("A", { due_at: date }), task("Z", { due_at: instant })]),
    ),
  ).toEqual(["Z", "A"]);
  expect(
    dependencyOrder(graph([task("A"), task("Z", { due_at: date })])),
  ).toEqual(["Z", "A"]);
});

it("picks the first equal-Energy chain by Dependency order, including when an earlier ancestor is unweighted", () => {
  const current = graph(
    [
      task("A", { energy: 3 }),
      task("Z", { priority: "P1", energy: 3 }),
      task("X", { status: "snoozed" }),
      task("D", { energy: 2 }),
      task("S", { energy: 5, priority: "P4" }),
    ],
    [edge("Z", "X"), edge("D", "Z"), edge("D", "A")],
  );
  expect(dependencyOrder(current)).toEqual(["A", "X", "Z", "D", "S"]);
  expect(criticalPath(current)).toEqual({
    chain: ["A", "D"],
    energy: 5,
    unweighted: 0,
  });
  const betterRank = current.withTask(
    task("X", { priority: "P1", status: "snoozed" }),
  );
  expect(dependencyOrder(betterRank)).toEqual(["X", "Z", "A", "D", "S"]);
  expect(criticalPath(betterRank)).toEqual({
    chain: ["X", "Z", "D"],
    energy: 5,
    unweighted: 1,
  });
});

it("returns a zero-Energy chain when all unresolved Energy is missing and an empty chain when all are closed", () => {
  const current = graph(
    [task("A"), task("Z", { status: "snoozed" })],
    [edge("Z", "A")],
  );
  expect(criticalPath(current)).toEqual({
    chain: ["A"],
    energy: 0,
    unweighted: 1,
  });
  expect(
    criticalPath(
      graph(
        [task("A", { status: "done" }), task("Z", { status: "cancelled" })],
        [edge("Z", "A")],
      ),
    ),
  ).toEqual({ chain: [], energy: 0, unweighted: 0 });
  expect(criticalPath(graph([]))).toEqual({
    chain: [],
    energy: 0,
    unweighted: 0,
  });
});
