import assert from "node:assert/strict";
import type { Invoke } from "./task-cli-types.ts";

export async function proveSearch(
  invoke: Invoke,
  database: string,
  baseline: boolean,
) {
  const now = new Date();
  const today = new Intl.DateTimeFormat("sv-SE", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const add = async (title: string, ...args: string[]) => {
    const result = await invoke(database, ["add", title, ...args]);
    assert.equal(result.exitCode, 0, result.stdout);
    assert.equal(result.value.task.version, 1);
    return result.value.task.id;
  };
  const later = await add("Straße later", "--priority", "P4", "--tag", "ops");
  const first = await add(
    "😀 Straße first",
    "--desc",
    "Cafe\u0301",
    "--due",
    today,
    "--scheduled",
    today,
    "--priority",
    "P1",
    "--project",
    "Work space",
    "--tag",
    "ops",
    "--tag",
    "urgent",
    "--energy",
    "3",
    "--estimate",
    "25",
    "--link",
    "https://example.test/notes",
  );
  const list = (...args: string[]) => invoke(database, ["list", ...args]);
  const text = await list("--text", "STRASSE");
  assert.equal(text.exitCode, 0, text.stdout);
  assert.deepEqual(text.value.filters, { text: "STRASSE" });
  assert.deepEqual(
    text.value.tasks.map(
      ({
        id,
        version,
        search_matches,
      }: {
        id: string;
        version: number;
        search_matches: unknown;
      }) => [id, version, search_matches],
    ),
    [
      [first, 1, [{ field: "title", start: 3, end: 9 }]],
      [later, 1, [{ field: "title", start: 0, end: 6 }]],
    ],
  );
  assert.equal(Object.hasOwn(text.value.tasks[0], "ready"), false);

  const strict = await list(
    "--filter",
    'P1 @"Work space" #ops #urgent',
    "--text",
    'strasse "cafe"',
  );
  if (baseline) {
    assert.equal(strict.exitCode, 2);
    assert.equal(strict.value.code, "invalid_args");
    assert.match(strict.value.message, /--filter/u);
    return;
  }

  const ids = async (expected: readonly string[], ...args: string[]) => {
    const result = await list(...args);
    assert.equal(result.exitCode, 0, result.stdout);
    assert.deepEqual(
      result.value.tasks.map(({ id }: { id: string }) => id),
      expected,
    );
    return result.value;
  };
  assert.equal(strict.exitCode, 0, strict.stdout);
  assert.deepEqual(strict.value.filters, {
    filter: 'P1 @"Work space" #ops #urgent',
    text: 'strasse "cafe"',
  });
  assert.deepEqual(
    strict.value.tasks.map((row: object) =>
      "search_matches" in row ? row.search_matches : undefined,
    ),
    [
      [
        { field: "title", start: 3, end: 9 },
        { field: "description", start: 0, end: 5 },
      ],
    ],
  );
  assert.equal(strict.value.tasks[0].id, first);
  assert.equal(strict.value.tasks[0].version, 1);
  assert.equal(strict.value.tasks[0].project, "Work space");
  assert.deepEqual(strict.value.tasks[0].tags, ["ops", "urgent"]);

  for (const flags of [
    ["--priority", "P1"],
    ["--energy", "3"],
    ["--estimate", "25"],
    ["--due", today],
    ["--scheduled", today],
    ["--project", "Work space"],
    ["--attachment", "  NOTES  "],
    ["--prefix", first],
    ["--tag", " OPS ", "--tag", "urgent"],
    ["--tag", "ops", "--filter", "#urgent"],
  ])
    await ids([first], ...flags);
  await ids([], "--project", "work space");
  await ids([], "--filter", "p1 p4");
  await ids([], "--estimate", "900719925474099201");
  await ids(
    [later],
    "--due",
    "none",
    "--scheduled",
    "none",
    "--energy",
    "none",
    "--estimate",
    "none",
  );
  await ids([later], "--inbox");
  await ids([], "--today", "--inbox");
  await ids([], "--text", "p1");
  const blank = await ids([first, later], "--text=");
  assert.deepEqual(blank.tasks[0].search_matches, []);
  const ready = await ids([first, later], "--ready");
  assert.deepEqual(
    ready.tasks.map(
      (row: {
        ready: boolean;
        blocked: boolean;
        depends_on: unknown;
        blocks: unknown;
      }) => [row.ready, row.blocked, row.depends_on, row.blocks],
    ),
    [
      [true, false, [], []],
      [true, false, [], []],
    ],
  );
  await ids([], "--ready", "--blocked");
  const done = await invoke(database, [
    "done",
    first,
    "--expected-version",
    "1",
  ]);
  assert.equal(done.exitCode, 0, done.stdout);
  const closed = await ids([first], "--today", "--status", "closed");
  assert.equal(closed.tasks[0].version, 2);
  await ids([], "--today", "--ready", "--status", "closed");

  const blocker = await add("Meter anchor", "--tag", "small", "--due", today);
  const dependent = await add(
    "Meter dependent",
    "--due",
    "2099-01-01",
    "--depends-on",
    blocker,
  );
  const blocked = await ids([dependent], "--blocked");
  assert.deepEqual(
    [
      blocked.tasks[0].ready,
      blocked.tasks[0].blocked,
      blocked.tasks[0].depends_on,
    ],
    [false, true, [blocker]],
  );
  const topo = await ids(
    [blocker, dependent],
    "--order",
    "topo",
    "--text",
    "meter",
  );
  assert.deepEqual(topo.tasks[0].blocks, [dependent]);
  await ids([blocker, dependent], "--order", "lightest", "--text", "meter");
  const overdue = await add("Previously due", "--due", "2000-01-01");
  await ids([overdue], "--overdue");

  for (const [flag, word] of [
    ["--filter", "mystery"],
    ["--filter", "est<0"],
    ["--prefix", "not-hex"],
  ] as const) {
    const refused = await list(flag, word);
    assert.equal(refused.exitCode, 2, refused.stdout);
    assert.equal(refused.value.code, "invalid_args");
    assert.equal(Object.hasOwn(refused.value, "tasks"), false);
    if (flag === "--filter") {
      assert.deepEqual(refused.value.details, {
        errors: [
          {
            kind: word === "mystery" ? "unknown-word" : "invalid-value",
            word,
            start: 0,
            end: word.length,
          },
        ],
      });
    }
  }

  for (let index = 0; index < 5; index++)
    await add(
      "Meter future",
      "--due",
      "2099-01-01",
      "--desc",
      "ﷺ".repeat(60_000),
    );
  const broad = await list("--today", "--text", "meter");
  assert.equal(broad.exitCode, 2, broad.stdout);
  assert.equal(broad.value.code, "search_too_broad");
  assert.equal(
    broad.value.message,
    "Search is too broad. Narrow the search with a Project, Tag or Status filter, use fewer or shorter words, or quote a phrase.",
  );
  assert.equal(Object.hasOwn(broad.value, "tasks"), false);
  await ids([blocker], "--today", "--filter", "#small", "--text", "meter");

  for (const [invocation, outcome] of [
    [text, "completed"],
    [broad, "refused"],
  ] as const) {
    if (invocation.events.length === 0) continue;
    assert.deepEqual(
      invocation.events
        .filter(({ name }) => name === "ui.result.committed")
        .map((event) => [
          event.category.inventory_id,
          event.category.subtype,
          event.render_stage,
          event.outcome,
        ]),
      [["C02", "list", "stdout_drain", outcome]],
    );
    assert.deepEqual(
      invocation.events
        .filter(({ name }) => name === "ui.action.ended")
        .map(({ outcome }) => outcome),
      [outcome],
    );
  }
}
