import { expect, it, vi } from "@effect/vitest";
import type { ProfileSnapshot } from "@todo/client-core";
import type { Task } from "./commands.ts";
import { listSignals } from "./list-signals.ts";
import { fixtureTask } from "./task-fixture.ts";

// The date a list row shows (P1 569ddbd0): a golden table of literal strings, written against the code as it was before the Intl
// formatters were built once, and unchanged by it. The space before AM or PM is U+202F in newer ICU and a plain space in older, so the
// actual text is read with both as a plain space.
type Clock = ProfileSnapshot["view_clock"];
const clock = (now: string, day: string, zone = "UTC"): Clock =>
  ({ now, day, time_zone: zone }) as Clock;

function snapshot(view: Clock, tasks: readonly Task[]) {
  return {
    view_clock: view,
    tasks: new Map(tasks.map((task) => [task.id, task])),
    dependencies: new Map(),
    graph: new Map(),
    catalog: {
      projects: [],
      tags: [],
      views: {
        overdue: [{ name: "Overdue", task_ids: [] }],
        today: [
          { name: "Overdue", task_ids: [] },
          { name: "Due today", task_ids: [] },
        ],
      },
    },
  } as unknown as ProfileSnapshot;
}

const plain = (text: string | undefined) => text?.replace(/ /gu, " ");
const date = (value: string) =>
  ({ kind: "date", date: value }) as unknown as NonNullable<Task["due_at"]>;
const instant = (utc: string, zone: string) =>
  ({ kind: "instant", utc, time_zone: zone }) as unknown as NonNullable<
    Task["due_at"]
  >;

function read(view: Clock, fields: Partial<Task>) {
  const task = fixtureTask({ id: "t" as Task["id"], ...fields });
  const row = listSignals(snapshot(view, [task]))(task).date;
  return row === undefined
    ? undefined
    : { ...row, text: plain(row.text), description: plain(row.description) };
}

const noon = clock("2026-11-21T12:00:00Z", "2026-11-21");

const table: readonly (readonly [
  string,
  Clock,
  Partial<Task>,
  { dateTime: string; text: string; description: string } | undefined,
])[] = [
  ["no date", noon, {}, undefined],
  [
    "due today",
    noon,
    { due_at: date("2026-11-21") },
    {
      dateTime: "2026-11-21",
      text: "Due Today",
      description: "Due 2026-11-21",
    },
  ],
  [
    "due tomorrow",
    noon,
    { due_at: date("2026-11-22") },
    {
      dateTime: "2026-11-22",
      text: "Due Tomorrow",
      description: "Due 2026-11-22",
    },
  ],
  [
    "due yesterday",
    noon,
    { due_at: date("2026-11-20") },
    {
      dateTime: "2026-11-20",
      text: "Due Yesterday",
      description: "Due 2026-11-20",
    },
  ],
  [
    "due in three days, a weekday",
    noon,
    { due_at: date("2026-11-24") },
    { dateTime: "2026-11-24", text: "Due Tue", description: "Due 2026-11-24" },
  ],
  [
    "due ten days ahead, month and day",
    noon,
    { due_at: date("2026-12-01") },
    {
      dateTime: "2026-12-01",
      text: "Due Dec 1",
      description: "Due 2026-12-01",
    },
  ],
  [
    "due months ago in the same year",
    noon,
    { due_at: date("2026-02-03") },
    {
      dateTime: "2026-02-03",
      text: "Due Feb 3",
      description: "Due 2026-02-03",
    },
  ],
  [
    "due next year, with the year",
    noon,
    { due_at: date("2027-01-05") },
    {
      dateTime: "2027-01-05",
      text: "Due Jan 5, 2027",
      description: "Due 2027-01-05",
    },
  ],
  [
    "scheduled today, no prefix",
    noon,
    { scheduled_at: date("2026-11-21") },
    {
      dateTime: "2026-11-21",
      text: "Today",
      description: "Scheduled 2026-11-21",
    },
  ],
  [
    "scheduled tomorrow",
    noon,
    { scheduled_at: date("2026-11-22") },
    {
      dateTime: "2026-11-22",
      text: "Tomorrow",
      description: "Scheduled 2026-11-22",
    },
  ],
  [
    "due wins over scheduled",
    noon,
    { due_at: date("2026-11-22"), scheduled_at: date("2026-11-21") },
    {
      dateTime: "2026-11-22",
      text: "Due Tomorrow",
      description: "Due 2026-11-22",
    },
  ],
  [
    "an instant in the Profile zone",
    noon,
    { due_at: instant("2026-11-21T15:30:00Z", "UTC") },
    {
      dateTime: "2026-11-21T15:30:00Z",
      text: "Due Today 3:30 PM",
      description: "Due 2026-11-21 · 3:30 PM UTC",
    },
  ],
  [
    "an instant in another zone names it",
    noon,
    { due_at: instant("2026-11-21T23:30:00Z", "Asia/Tokyo") },
    {
      dateTime: "2026-11-21T23:30:00Z",
      text: "Due Tomorrow 8:30 AM · Asia/Tokyo",
      description: "Due 2026-11-22 · 8:30 AM Asia/Tokyo",
    },
  ],
  [
    "a scheduled instant",
    noon,
    { scheduled_at: instant("2026-11-23T09:05:00Z", "UTC") },
    {
      dateTime: "2026-11-23T09:05:00Z",
      text: "Mon 9:05 AM",
      description: "Scheduled 2026-11-23 · 9:05 AM UTC",
    },
  ],
  [
    "a closed Task still shows its date",
    noon,
    { due_at: date("2026-11-21"), status: "done" },
    {
      dateTime: "2026-11-21",
      text: "Due Today",
      description: "Due 2026-11-21",
    },
  ],
];

it.each(table)("shows %s", (_name, view, fields, expected) => {
  expect(read(view, fields)).toEqual(expected);
});

it("reads the same dated Task as Today before midnight in the Profile zone and Yesterday after it", () => {
  const due = { due_at: date("2026-11-21") };
  expect(read(clock("2026-11-21T23:59:00Z", "2026-11-21"), due)?.text).toBe(
    "Due Today",
  );
  expect(read(clock("2026-11-22T00:01:00Z", "2026-11-22"), due)?.text).toBe(
    "Due Yesterday",
  );
  expect(read(clock("2026-11-21T23:59:00Z", "2026-11-21"), due)?.text).toBe(
    "Due Today",
  );
});

it("reads the same dated Task and instant again when the Profile's zone changes between two reads", () => {
  const due = { due_at: date("2026-11-21") };
  const now = "2026-11-21T02:00:00Z";
  expect(read(clock(now, "2026-11-21", "UTC"), due)?.text).toBe("Due Today");
  expect(read(clock(now, "2026-11-20", "America/Los_Angeles"), due)?.text).toBe(
    "Due Tomorrow",
  );
  expect(read(clock(now, "2026-11-21", "UTC"), due)?.text).toBe("Due Today");
  const at = { due_at: instant("2026-11-21T02:00:00Z", "UTC") };
  expect(read(clock(now, "2026-11-21", "UTC"), at)?.text).toBe(
    "Due Today 2:00 AM",
  );
  expect(read(clock(now, "2026-11-20", "America/Los_Angeles"), at)?.text).toBe(
    "Due Today 2:00 AM · UTC",
  );
});

// The cost, as a count of what is built, not a time: 480 Tasks, a third of them dated, make seven formatters in all (three shapes of
// date text in the Profile's zone, the day in two zones and the time in two zones), however many Tasks there are.
it("builds each formatter once: reading 480 dated and undated Tasks constructs seven, not one set for every dated Task", async () => {
  vi.resetModules();
  const constructed = vi.spyOn(Intl, "DateTimeFormat");
  const { listSignals: fresh } = await import("./list-signals.ts");
  // The heading's own formatter is made when the module loads.
  const atLoad = constructed.mock.calls.length;
  const dates = [
    date("2026-11-21"),
    date("2026-11-22"),
    date("2026-11-20"),
    date("2026-11-24"),
    date("2026-12-01"),
    date("2027-01-05"),
  ];
  const tasks = Array.from({ length: 480 }, (_, index) =>
    fixtureTask({
      id: `bench-${index}` as Task["id"],
      due_at:
        index % 12 === 0
          ? instant(
              "2026-11-21T15:30:00Z",
              index % 24 === 0 ? "UTC" : "Asia/Tokyo",
            )
          : index % 3 === 0
            ? dates[(index / 3) % dates.length]
            : null,
    }),
  );
  const signals = fresh(snapshot(noon, tasks));
  for (const task of tasks) signals(task);
  expect(constructed.mock.calls.length - atLoad).toBe(7);
  for (const task of tasks) signals(task);
  expect(constructed.mock.calls.length - atLoad).toBe(7);
  constructed.mockRestore();
});

it("caches RowSignals per Task object reference, recomputes on patched Task objects, and separates today/time formatters by zone within a snapshot", () => {
  const sameId = "t-cache" as Task["id"];
  const before = fixtureTask({
    id: sameId,
    due_at: date("2026-11-21"),
    version: 1 as Task["version"],
  });
  const after = fixtureTask({
    id: sameId,
    due_at: date("2026-11-22"),
    version: 2 as Task["version"],
  });
  const utcTask = fixtureTask({
    id: "t-utc" as Task["id"],
    due_at: instant("2026-11-21T02:00:00Z", "UTC"),
  });
  const laTask = fixtureTask({
    id: "t-la" as Task["id"],
    due_at: instant("2026-11-21T08:00:00Z", "America/Los_Angeles"),
  });
  const signals = listSignals(
    snapshot(clock("2026-11-21T02:00:00Z", "2026-11-21", "UTC"), [
      before,
      utcTask,
      laTask,
    ]),
  );
  const cached = signals(before);
  expect(signals(before)).toBe(cached);
  const recomputed = signals(after);
  expect(recomputed).not.toBe(cached);
  expect(plain(recomputed.date?.text)).toBe("Due Tomorrow");
  expect(plain(signals(utcTask).date?.text)).toBe("Due Today 2:00 AM");
  expect(plain(signals(laTask).date?.text)).toBe(
    "Due Tomorrow 12:00 AM · America/Los_Angeles",
  );
});
