import { CalendarDate } from "@todo/domain";
import type { TaskQueryResult } from "../src/index.ts";
import {
  beforeClock,
  type Check,
  edge,
  frame,
  full,
  openFeed,
  setup,
  snapshotAt,
  task,
  work,
} from "./sync-fixture.ts";

export function matching(result: TaskQueryResult) {
  if (result.kind !== "list" && result.kind !== "catalog") return result.kind;
  return result.tasks.map(({ id, search_matches }) => [id, search_matches]);
}

const today = { kind: "date", date: beforeClock.day } as const;

export async function typedWords(check: Check) {
  const cut = full({
    tasks: [
      task("z", work.id, {
        title: "🧭 Straße",
        description: "Straße",
        priority: "P1",
        due_at: today,
      }),
      task("b", work.id, { title: "Straße", priority: "P1", due_at: today }),
      task("a", work.id, { title: "Straße", due_at: today }),
      task("blocker"),
    ],
    dependencies: [edge("b", "blocker")],
  });
  const stream = openFeed(frame(cut));
  const { sync } = setup([stream.respond]);
  try {
    await snapshotAt(sync, cut.cursor);
    const view = { kind: "list" } as const;
    const mixed = await sync.queryTasks({
      view,
      input: { kind: "mixed", source: "Straße p1" },
    });
    if (mixed.kind !== "list")
      throw new Error(`Expected list, received ${mixed.kind}`);
    check(
      [mixed.text, mixed.typedWords],
      [
        "Straße",
        [{ start: 7, end: 9, predicate: { kind: "Priority", priority: "P1" } }],
      ],
    );
    const request = await sync.queryTasks({
      view,
      input: { kind: "mixed", source: "strasse p1 due:today ready" },
    });
    check(matching(request), [
      [
        "z",
        [
          { field: "title", start: 3, end: 9 },
          { field: "description", start: 0, end: 6 },
        ],
      ],
    ]);
    if (request.kind !== "list") throw new Error("Expected list");
    check(
      request.tasks.map(({ title, search_matches }) =>
        search_matches
          ?.filter(({ field }) => field === "title")
          .map(({ start, end }) => title.slice(start, end)),
      ),
      [["Straße"]],
    );
    const strict = await sync.queryTasks({
      view,
      input: { kind: "filter", source: "Straße p1" },
    });
    check(strict, {
      kind: "invalid_filter",
      cursor: cut.cursor,
      errors: [{ kind: "unknown-word", start: 0, end: 6, word: "Straße" }],
    });
    const ordered = await sync.queryTasks({
      view,
      order: "topo",
      input: { kind: "text", text: "" },
    });
    check(matching(ordered), [
      ["z", []],
      ["a", []],
      ["blocker", []],
      ["b", []],
    ]);
  } finally {
    sync.stop();
    await sync.done;
  }
}

export async function planningStages(check: Check) {
  const cut = full({
    tasks: [
      task("overlap", work.id, {
        title: "Rent overlap",
        scheduled_at: today,
        due_at: { ...today, date: CalendarDate.make("2026-11-20") },
      }),
      task("closed", work.id, {
        title: "Rent closed",
        due_at: today,
        status: "done",
      }),
      task("due", work.id, { title: "Rent due", due_at: today }),
      task("scheduled", work.id, {
        title: "Rent scheduled",
        priority: "P1",
        due_at: null,
        scheduled_at: today,
      }),
      task("future", work.id, { title: "Rent future" }),
    ],
  });
  const stream = openFeed(frame(cut));
  const { sync } = setup([stream.respond]);
  try {
    await snapshotAt(sync, cut.cursor);
    const input = { kind: "text", text: "rent" } as const;
    const ids = (result: TaskQueryResult) =>
      "tasks" in result ? result.tasks.map(({ id }) => id) : result.kind;
    check(
      ids(
        await sync.queryTasks({
          view: { kind: "list", flags: { today: true } },
          input,
        }),
      ),
      ["closed", "due", "overlap", "scheduled"],
    );
    check(
      ids(
        await sync.queryTasks({
          view: { kind: "list", flags: { today: true, overdue: true } },
          input,
        }),
      ),
      ["overlap"],
    );
    const catalog = await sync.queryTasks({
      view: { kind: "catalog", name: "today" },
      input,
    });
    check(ids(catalog), ["overlap", "due", "scheduled"]);
    if (catalog.kind !== "catalog") throw new Error("Expected Catalog");
    check(catalog.groups, [
      { name: "Overdue", task_ids: ["overlap"] },
      { name: "Due today", task_ids: ["due"] },
      { name: "Scheduled today", task_ids: ["scheduled"] },
    ]);
    check(catalog.counts, {
      all: 4,
      today: 3,
      overdue: 1,
      scheduled: 2,
      inbox: 0,
    });
  } finally {
    sync.stop();
    await sync.done;
  }
}

export async function stageMeter(check: Check) {
  const title = "Rent";
  const description = "ﷺ".repeat(100_000);
  const cut = full({
    tasks: [
      task("a", work.id, { title, due_at: today, priority: "P1" }),
      ...["b", "c", "d"].map((id) => task(id, work.id, { title, description })),
    ],
  });
  const stream = openFeed(frame(cut));
  const { sync } = setup([stream.respond]);
  try {
    await snapshotAt(sync, cut.cursor);
    const input = { kind: "text", text: "rent" } as const;
    const list = await sync.queryTasks({
      view: { kind: "list", flags: { today: true } },
      input,
    });
    check(
      list.kind === "too_broad"
        ? [list.error.code, list.error.work]
        : matching(list),
      ["search_too_broad", 5_460_016.5],
    );
    const expected = [["a", [{ field: "title", start: 0, end: 4 }]]];
    check(
      matching(
        await sync.queryTasks({
          view: { kind: "catalog", name: "today" },
          input,
        }),
      ),
      expected,
    );
    check(
      matching(
        await sync.queryTasks({
          view: { kind: "list" },
          input: { kind: "mixed", source: "rent p1" },
        }),
      ),
      expected,
    );
  } finally {
    sync.stop();
    await sync.done;
  }
}

export async function binaryOrder(check: Check) {
  const bmp = "peer-\uE000";
  const astral = "peer-\u{10000}";
  const cut = full({ tasks: [task(astral), task(bmp)] });
  const stream = openFeed(frame(cut));
  const { sync } = setup([stream.respond]);
  try {
    await snapshotAt(sync, cut.cursor);
    const view = { kind: "list" } as const;
    for (const options of [{ view }, { view, order: "id" }] as const) {
      check(matching(await sync.queryTasks(options)), [
        [bmp, undefined],
        [astral, undefined],
      ]);
    }
    check(matching(await sync.queryTasks({ view, order: "planning" })), [
      [astral, undefined],
      [bmp, undefined],
    ]);
  } finally {
    sync.stop();
    await sync.done;
  }
}
