import { expect, it } from "@effect/vitest";
import { compareTaskDay, taskDay } from "@todo/domain";
import { deriveProfile } from "../src/index.ts";
import { clock, cut, date, instant, task } from "./fixtures.ts";

it("preserves calendar literals and uses the stored zone for each instant", () => {
  expect(taskDay(null)).toBeNull();
  expect(taskDay(date("2026-11-13"))).toBe("2026-11-13");
  expect(taskDay(instant("2026-11-14T03:00:00Z", "America/Bogota"))).toBe(
    "2026-11-13",
  );
  expect(taskDay(instant("2026-11-14T03:00:00Z", "UTC"))).toBe("2026-11-14");
  expect(
    compareTaskDay(
      taskDay(instant("2026-11-14T03:00:00Z", "America/Bogota")),
      clock().day,
    ),
  ).toBe(0);
  expect(taskDay(instant("2026-11-01T05:30:00Z", "America/New_York"))).toBe(
    "2026-11-01",
  );
  expect(taskDay(instant("2026-11-01T06:30:00Z", "America/New_York"))).toBe(
    "2026-11-01",
  );
});

it("pads representable years and orders both spills outside every Planning day", () => {
  const yearZero = instant("0000-01-01T00:00:00Z", "UTC");
  const yearNine = instant("0009-01-01T00:00:00Z", "UTC");
  const before = instant("0000-01-01T00:00:00Z", "America/Bogota");
  const after = instant("9999-12-31T23:59:00Z", "Asia/Tokyo");
  expect([
    taskDay(yearZero),
    taskDay(yearNine),
    taskDay(before),
    taskDay(after),
  ]).toEqual(["0000-01-01", "0009-01-01", "before_min", "after_max"]);
  const low = clock("0000-01-01", "UTC", "0000-01-01T00:00:00Z").day;
  const high = clock("9999-12-31", "UTC", "9999-12-31T23:59:00Z").day;
  for (const day of [low, high]) {
    expect([
      compareTaskDay(taskDay(before), day),
      compareTaskDay(taskDay(after), day),
      compareTaskDay(null, day),
    ]).toEqual([-1, 1, null]);
  }
  const { catalog } = deriveProfile(
    cut({
      tasks: [
        task("nine", { due_at: yearNine }),
        task("zero", { due_at: yearZero }),
        task("before", { due_at: before }),
        task("after", { due_at: after, scheduled_at: after }),
      ],
    }),
  );
  expect(catalog.counts).toEqual({
    all: 4,
    today: 3,
    overdue: 3,
    inbox: 0,
    scheduled: 1,
  });
  expect(catalog.views.today).toEqual([
    { name: "Overdue", task_ids: ["before", "zero", "nine"] },
    { name: "Due today", task_ids: [] },
    { name: "Scheduled today", task_ids: [] },
  ]);
});

it("treats equal spill sentinels as the same day for standalone Today", () => {
  const before = "before_min";
  const after = "after_max";
  const ordinary = clock("2026-06-01").day;
  expect([
    compareTaskDay(before, before),
    compareTaskDay(after, after),
    compareTaskDay(before, after),
    compareTaskDay(after, before),
    compareTaskDay(before, ordinary),
    compareTaskDay(ordinary, ordinary),
    compareTaskDay(after, ordinary),
    compareTaskDay(null, ordinary),
  ]).toEqual([0, 0, -1, 1, -1, 0, 1, null]);
});
