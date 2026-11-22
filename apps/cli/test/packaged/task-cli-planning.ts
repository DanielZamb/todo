import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Invoke } from "./task-cli-types.ts";

const civilDay = (date: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);

export async function provePlanning(invoke: Invoke, database: string) {
  const root = dirname(database);
  const today = civilDay(new Date());
  const day = (offset: number) =>
    new Date(Date.parse(today) + offset * 86400000).toISOString().slice(0, 10);
  const call = async (
    args: readonly string[],
    format = "json",
    exitCode = 0,
  ) => {
    const reply = await invoke(database, args, format);
    assert.equal(reply.exitCode, exitCode, reply.stdout || reply.stderr);
    assert.equal(reply.stderr, "");
    return reply;
  };
  const notePath = join(root, "vault", "Todo", "CLI Tasks.md");
  const obsidian = ["sync", "obsidian", "--vault", "./vault"];
  const readFile = (path: string, phase: string) => {
    const bytes = existsSync(path) ? readFileSync(path, "utf8") : null;
    console.log(JSON.stringify({ side: path, phase, bytes }));
    return bytes;
  };
  const stamp = (text: string | null, started: number) => {
    assert(text);
    const match = /^Last synced: (.+)$/mu.exec(text);
    assert(match?.[1]);
    const time = Date.parse(match[1]);
    assert(time >= started && time <= Date.now());
    return match[1];
  };
  for (const name of [
    "review",
    "review daily",
    "review weekly",
    "export",
    "sync",
    "sync obsidian",
  ]) {
    const { stdout } = await call(["man", name], "md");
    assert(stdout.startsWith(`# todo man ${name}\n`));
    assert(stdout.includes("A stored credential is required."));
    const schema = (await call(["schema", name])).value;
    assert.equal(
      schema.$schema,
      "https://json-schema.org/draft/2020-12/schema",
    );
    assert(
      Object.hasOwn(
        schema.properties,
        name === "sync obsidian"
          ? "path"
          : name.includes(" ") || name === "export"
            ? "tasks"
            : "text",
      ),
    );
  }
  const listing = (await call(["schema", "--list"])).value.commands;
  assert.deepEqual(
    listing.filter((name: string) => /^(?:export|review|sync)/u.test(name)),
    [
      "export",
      "review",
      "review daily",
      "review weekly",
      "sync",
      "sync obsidian",
    ],
  );
  assert.match(
    (await call(["help", "sync", "obsidian"])).value.text,
    /--vault.*--file/su,
  );

  const empty = (await call(["review", "weekly"])).value;
  assert.deepEqual(Object.keys(empty), ["generated_at", "filters"]);
  assert.deepEqual(empty.filters, { review: "weekly" });
  assert.equal(
    (await call(["export"], "md")).stdout,
    "# Tasks\n\n_No tasks found._\n",
  );
  assert.equal(readFile(notePath, "before"), null);
  const emptyStart = Date.now();
  assert.equal((await call(obsidian)).value.path, notePath);
  const emptyNote = readFile(notePath, "after empty projection");
  assert.equal(
    emptyNote,
    `<!-- todo-cli:begin -->\n# CLI Tasks\n\nLast synced: ${stamp(emptyNote, emptyStart)}\n\n# Tasks\n\n_No tasks found._\n<!-- todo-cli:end -->\n`,
  );

  const add = async (title: string, priority: string, ...args: string[]) => {
    const reply = await call(["add", title, "--priority", priority, ...args]);
    const id: unknown = reply.value.task.id;
    assert.equal(typeof id, "string");
    assert(typeof id === "string" && /^[0-9a-f-]{36}$/u.test(id));
    assert.equal(reply.value.task.version, 1);
    // An Add receipt is the plain Task, even in a Profile with a Dependency.
    assert.equal(Object.hasOwn(reply.value.task, "ready"), false);
    return id;
  };
  const late = await add(
    "Late blocker [x]|&",
    "P2",
    "--due",
    day(-1),
    "--project",
    "Launch",
    "--tag",
    "ops",
  );
  const due = await add(
    "Due today",
    "P1",
    "--due",
    `${today}T00:05:00+14:00[Pacific/Kiritimati]`,
    "--depends-on",
    late,
  );
  const scheduled = await add(
    "Scheduled only",
    "P3",
    "--scheduled",
    today,
    "--project",
    "Launch",
  );
  const week = await add(
    "Week boundary",
    "P2",
    "--due",
    day(6),
    "--project",
    "Launch",
  );
  const after = await add(
    "After week",
    "P2",
    "--due",
    day(7),
    "--project",
    "Launch",
  );
  const fresh = await add("Fresh Inbox", "P1", "--project", "Launch");
  const closed = await add("Closed due today", "P1", "--due", today);
  const done = (await call(["done", closed, "--expected-version", "1"])).value
    .task;
  assert.equal(done.version, 2);
  // Once the Profile has a Dependency, a Done receipt carries its graph facts.
  assert.deepEqual(
    {
      depends_on: done.depends_on,
      blocks: done.blocks,
      ready: done.ready,
      blocked: done.blocked,
      remaining_energy: done.remaining_energy,
    },
    {
      depends_on: [],
      blocks: [],
      ready: false,
      blocked: false,
      remaining_energy: { energy: 0, unweighted: 0 },
    },
  );
  const deleted = await add("Deleted Task", "P1");
  await call(["rm", deleted, "--expected-version", "1"]);
  const before = (await call(["list"])).value.tasks;
  const historyBefore = (await call(["history", due])).value.entries;
  const order = [due, closed, fresh, late, week, after, scheduled];
  const rows = new Map([
    [
      due,
      {
        title: "Due today",
        md: `- [ ] [P1] Due today (id: ${due}, v:1) due:${today}`,
        table: `${due}\t1\topen\tP1\tDue today\n`,
      },
    ],
    [
      closed,
      {
        title: "Closed due today",
        md: `- [x] [P1] Closed due today (id: ${closed}, v:2) due:${today}`,
        table: `${closed}\t2\tdone\tP1\tClosed due today\n`,
      },
    ],
    [
      fresh,
      {
        title: "Fresh Inbox",
        md: `- [ ] [P1] Fresh Inbox (id: ${fresh}, v:1) @Launch`,
        table: `${fresh}\t1\topen\tP1\tFresh Inbox\n`,
      },
    ],
    [
      late,
      {
        title: "Late blocker #91;x#93;#124;#38;",
        md: `- [ ] [P2] Late blocker [x]|& (id: ${late}, v:1) #ops @Launch due:${day(-1)}`,
        table: `${late}\t1\topen\tP2\tLate blocker [x]|&\n`,
      },
    ],
    [
      week,
      {
        title: "Week boundary",
        md: `- [ ] [P2] Week boundary (id: ${week}, v:1) @Launch due:${day(6)}`,
        table: `${week}\t1\topen\tP2\tWeek boundary\n`,
      },
    ],
    [
      after,
      {
        title: "After week",
        md: `- [ ] [P2] After week (id: ${after}, v:1) @Launch due:${day(7)}`,
        table: `${after}\t1\topen\tP2\tAfter week\n`,
      },
    ],
    [
      scheduled,
      {
        title: "Scheduled only",
        md: `- [ ] [P3] Scheduled only (id: ${scheduled}, v:1) @Launch`,
        table: `${scheduled}\t1\topen\tP3\tScheduled only\n`,
      },
    ],
  ]);
  const group = (...ids: string[]) =>
    ids
      .sort()
      .map((id) => rows.get(id)?.md)
      .join("\n");
  for (const period of ["daily", "weekly"] as const) {
    const common = `## Overdue\n${group(late)}\n\n## Scheduled\n`;
    const markdown =
      period === "daily"
        ? `# Today\n\n${common}${group(due, scheduled)}\n\n## Inbox\n${group(fresh)}\n`
        : `# Weekly\n\n${common}${group(due, week)}\n\n## Stale Inbox\n_None_\n\n## Missing Metadata\n${group(due, fresh)}\n`;
    assert.equal((await call(["review", period], "md")).stdout, markdown);
    assert.equal(
      (await call(["review", period], "table")).stdout,
      "ID\tV\tSTATUS\tPRIO\tTITLE\n" +
        order.map((id) => rows.get(id)?.table).join(""),
    );
    const data = (await call(["review", period])).value;
    assert.deepEqual(data.filters, { review: period });
    assert.deepEqual(data.tasks, before);
    assert.deepEqual(
      data.tasks.map((task: { id: string }) => task.id),
      order,
    );
    assert.deepEqual(data.tasks[0].depends_on, [late]);
    assert.equal(data.tasks[0].blocked, true);
  }

  for (const [scope, ids] of [
    ["all", order],
    ["today", [due, closed, scheduled]],
    ["weekly", [due, closed, late, week]],
    ["project:Launch", [fresh, late, week, after, scheduled]],
    ["project:launch", []],
    [`id:${due}`, [due]],
  ] as const) {
    const data = (await call(["export", "--scope", scope])).value;
    assert.deepEqual(data.filters, { scope, template: "default" });
    assert.deepEqual(
      data.tasks?.map((task: { id: string }) => task.id),
      ids.length ? ids : undefined,
    );
    for (const task of data.tasks ?? []) {
      assert.deepEqual(task.depends_on, task.id === due ? [late] : undefined);
      for (const field of ["blocks", "ready", "blocked", "remaining_energy"])
        assert.equal(Object.hasOwn(task, field), false);
    }
  }
  const single = [
    "export",
    "--scope",
    `id:${due}`,
    "--template",
    "jira-context",
  ];
  const jira = `# Jira Context\n\n## Summary\n\n- total_tasks: 1\n\n## Tasks\n\n# Tasks\n\n${group(due)}\n  Depends on: ${late}\n\n## Agent Instructions\n\nUse this context and transform into Jira markdown.\n`;
  assert.equal((await call(single, "table")).stdout, jira);
  const jiraFile = join(root, "jira.md");
  assert.equal(readFile(jiraFile, "before"), null);
  assert.equal(
    (await call([...single, "--output", "./jira.md"], "md")).stdout,
    "./jira.md\n",
  );
  assert.equal(readFile(jiraFile, "after"), jira);
  const jsonFile = join(root, "export.json");
  assert.equal(readFile(jsonFile, "before"), null);
  const json = await call([...single, "--output", "./export.json"]);
  assert.equal(readFile(jsonFile, "after"), json.stdout);
  assert.equal(
    (await call(["export", "--scope", "bad"], "json", 2)).value.message,
    "invalid export scope",
  );
  const missing = "00000000-0000-4000-8000-000000000001";
  const refusal = (
    await call(["export", "--scope", `id:${missing}`], "json", 3)
  ).value;
  assert.equal(refusal.code, "not_found");
  assert.deepEqual(refusal.details, {
    profile: { id: "default", name: "default" },
    task_id: missing,
    recovery: `Run todo list --profile default --prefix ${missing} for this Profile, or todo lookup --prefix ${missing} --credential-profile default across Profiles this credential can access. Mutations need the full Task id and an explicit Profile.`,
  });

  const graphOrder = [...order].sort();
  const graph = graphOrder
    .map((id, index) => `  n${index}["${rows.get(id)?.title}"]`)
    .join("\n");
  const graphEdge = `  n${graphOrder.indexOf(late)} --> n${graphOrder.indexOf(due)}`;
  const noteLines = order
    .map((id) => {
      const line = `${rows.get(id)?.md} ^task-${id}`;
      return id === due
        ? `${line}\n  Depends on: [[#^task-${late}|Late blocker &#91;x&#93;&#124;&#38;]]`
        : line;
    })
    .join("\n");
  const note = (time: string) =>
    `<!-- todo-cli:begin -->\n# CLI Tasks\n\nLast synced: ${time}\n\n# Tasks\n\n${noteLines}\n\n` +
    "```mermaid\n" +
    `flowchart TD\n${graph}\n${graphEdge}\n` +
    "```\n<!-- todo-cli:end -->\n";
  assert.equal(readFile(notePath, "before Dependency projection"), emptyNote);
  const start = Date.now();
  assert.equal((await call(obsidian, "md")).stdout, `${notePath}\n`);
  const projected = readFile(notePath, "after Dependency projection");
  assert.equal(projected, note(stamp(projected, start)));
  const existing = join(root, "vault", "Plan.md");
  mkdirSync(dirname(existing), { recursive: true });
  writeFileSync(
    existing,
    "# Existing\n\n<!-- todo-cli:begin -->\nold\n<!-- todo-cli:end -->\n\n# After\n",
  );
  for (const format of ["json", "table"] as const) {
    readFile(existing, "before replacement");
    const started = Date.now();
    const reply = await call([...obsidian, "--file", "Plan.md"], format);
    if (format === "json") assert.equal(reply.value.path, existing);
    else assert.equal(reply.stdout, `${existing}\n`);
    const bytes = readFile(existing, "after replacement");
    assert.equal(
      bytes,
      `# Existing\n\n${note(stamp(bytes, started))}\n# After\n`,
    );
  }
  assert.equal(
    (await call(["sync", "obsidian", "--vault", ""], "json", 2)).value.message,
    "--vault is required",
  );
  const outside = join(root, "private-note.md");
  assert.equal(readFile(outside, "before refusal"), null);
  assert.equal(
    (await call([...obsidian, "--file", "../private-note.md"], "json", 2)).value
      .message,
    "--file must stay inside the canonical vault",
  );
  assert.equal(readFile(outside, "after refusal"), null);
  assert.deepEqual((await call(["list"])).value.tasks, before);
  assert.deepEqual((await call(["history", due])).value.entries, historyBefore);
  assert.equal(civilDay(new Date()), today, "fixture crossed midnight");
}
