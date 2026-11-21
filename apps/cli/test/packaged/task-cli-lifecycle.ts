import assert from "node:assert/strict";
import type { Invocation, Invoke } from "./task-cli-types.ts";

export async function proveLifecycle(
  invoke: Invoke,
  a: string,
  signed: Invocation,
  selection: string,
  decline?: (task: string) => Promise<void>,
) {
  const add = await invoke(a, ["add", "Fixture", "task", "--direct"]);
  assert.equal(add.exitCode, 0);
  assert.equal(
    add.stderr,
    "Notice: --direct is retained for compatibility. This command uses the Todo server.\n",
  );
  const id = add.value.task.id;
  assert.deepEqual(add.value.task, {
    attachments: [],
    id,
    user_id: "default",
    version: 1,
    title: "Fixture task",
    status: "open",
    priority: "P3",
    source: "manual",
    created_at: add.value.task.created_at,
    updated_at: add.value.task.created_at,
  });
  const edit = await invoke(a, [
    "edit",
    id,
    "--title",
    "Fixture edited",
    "--expected-version",
    "1",
  ]);
  assert.equal(edit.exitCode, 0);
  assert.deepEqual(
    [
      edit.value.task.version,
      edit.value.task.title,
      edit.value.task.attachments,
    ],
    [2, "Fixture edited", []],
  );
  for (const args of [
    ["done", id],
    ["done", id, "--expected-version", "0"],
  ]) {
    const result = await invoke(a, args);
    assert.deepEqual(
      [
        result.exitCode,
        result.value.code,
        result.value.message,
        result.value.details?.latest,
      ],
      [
        2,
        "invalid_args",
        "--expected-version is required; pass --expected-version 2",
        edit.value.task,
      ],
    );
  }
  const conflict = await invoke(a, [
    "edit",
    id,
    "--title",
    "Wrong",
    "--expected-version",
    "1",
  ]);
  assert.deepEqual(
    [
      conflict.exitCode,
      conflict.value.code,
      conflict.value.message,
      conflict.value.details,
    ],
    [
      4,
      "occ_conflict",
      "stale Version; retry with --expected-version 2",
      { current_version: 2, latest: edit.value.task },
    ],
  );
  const unchanged = await invoke(a, ["show", id]);
  assert.deepEqual(unchanged.value.task, edit.value.task);
  const done = await invoke(a, ["done", id, "--expected-version", "2"]);
  assert.deepEqual(
    [
      done.exitCode,
      done.value.task?.status,
      done.value.task?.version,
      done.value.task?.title,
      done.value.task?.attachments,
    ],
    [0, "done", 3, "Fixture edited", []],
  );
  const beforePreview = await invoke(a, ["history", id]);
  const entries = beforePreview.value.entries;
  assert.deepEqual(
    entries.map(
      (entry: {
        event: { kind: string };
        from_version: number;
        to_version: number;
      }) => [entry.event.kind, entry.from_version, entry.to_version],
    ),
    [
      ["TaskCreated", null, 1],
      ["TaskEdited", 1, 2],
      ["TaskAttemptRejected", 1, null],
      ["TaskCompleted", 2, 3],
    ],
  );
  assert.deepEqual(
    [
      entries[1].event.after.entity_version,
      entries[1].event.after.row_version,
      entries[1].event.after.version,
    ],
    [1, 2, undefined],
  );
  assert.deepEqual(
    [entries[2].event.violations[0].code, entries[2].reason],
    ["conflict", "conflict"],
  );
  assert.deepEqual(entries[2].event.violations[0].received.changes, {
    title: "Wrong",
    project_id: null,
  });

  const table = `ID\tV\tSTATUS\tPRIO\tTITLE\n${id}\t3\tdone\tP3\tFixture edited\n`;
  const mdLine = `- [x] [P3] Fixture edited (id: ${id}, v:3)`;
  const showTable = await invoke(a, ["show", id, "--require-server"], "table");
  assert.deepEqual(
    [showTable.exitCode, showTable.stdout, showTable.stderr],
    [
      0,
      table,
      "Notice: --require-server is retained for compatibility. This command uses the Todo server.\n",
    ],
  );
  assert.equal(
    (await invoke(a, ["list", "--status", "done"], "table")).stdout,
    table,
  );
  assert.equal(
    (await invoke(a, ["list"], "md")).stdout,
    `# Tasks\n\n${mdLine}\n`,
  );
  const humanError = await invoke(
    a,
    ["done", id, "--expected-version", "2"],
    "table",
  );
  assert.deepEqual(
    [humanError.exitCode, humanError.stdout, humanError.stderr],
    [
      4,
      "",
      `error 4 - Conflict\nERROR\tocc_conflict\tstale Version; retry with --expected-version 3\n${table}`,
    ],
  );
  const humanHistory = await invoke(a, ["history", id], "md");
  assert(
    humanHistory.stdout.startsWith(
      "# History\n\nSEQ\tOPERATION\tOUTCOME\tFROM\tTO\tTIME\tREASON\n",
    ),
  );
  const reopened = await invoke(a, ["reopen", id, "--expected-version", "3"]);
  assert.deepEqual(
    [reopened.value.task.status, reopened.value.task.version],
    ["open", 4],
  );
  const cancelled = await invoke(a, ["cancel", id, "--expected-version", "4"]);
  assert.deepEqual(
    [cancelled.value.task.status, cancelled.value.task.version],
    ["cancelled", 5],
  );

  const dependent = await invoke(a, [
    "add",
    "Dependent",
    "--depends-on",
    id,
    "--link",
    "https://example.test/fixture",
    "--label",
    "fixture",
    "--project",
    "Fixture Project",
    "--tag",
    "Alpha,Bravo",
    "--due",
    "2030-02-01",
    "--desc",
    "- literal",
  ]);
  assert.equal(dependent.exitCode, 0);
  const dependentId = dependent.value.task.id;
  assert.deepEqual(
    [
      dependent.value.task.attachments[0].url,
      dependent.value.task.project,
      dependent.value.task.tags,
      dependent.value.task.due_at,
      dependent.value.task.description,
    ],
    [
      "https://example.test/fixture",
      "Fixture Project",
      ["alpha", "bravo"],
      "2030-02-01",
      "- literal",
    ],
  );
  const listed = await invoke(a, ["list"]);
  assert.deepEqual(
    listed.value.tasks.map((task: { id: string }) => task.id),
    [dependentId, id],
  );
  const pre = await invoke(a, ["history", id]);
  const projectHistory = await invoke(a, ["history", dependentId]);
  const project = projectHistory.value.entries[0].event.task.project_id;
  assert.equal(typeof project, "string");
  const changedProjectTask = await invoke(a, [
    "edit",
    dependentId,
    "--title",
    "Dependent edited",
    "--expected-version",
    "1",
  ]);
  assert.deepEqual(
    [
      changedProjectTask.exitCode,
      changedProjectTask.value.task.project,
      changedProjectTask.value.task.tags,
    ],
    [0, "Fixture Project", ["alpha", "bravo"]],
  );
  const staleProjectTask = await invoke(a, [
    "edit",
    dependentId,
    "--title",
    "Stale Project Task",
    "--expected-version",
    "1",
  ]);
  assert.equal(staleProjectTask.exitCode, 4);
  const projectReceipt = await invoke(a, ["history", dependentId]);
  assert.deepEqual(
    projectReceipt.value.entries.at(-1).event.violations[0].received.changes,
    {
      title: "Stale Project Task",
      project_id: project,
    },
  );
  const cleared = await invoke(a, [
    "edit",
    dependentId,
    "--project=",
    "--expected-version",
    "2",
  ]);
  assert.deepEqual(
    [cleared.exitCode, cleared.value.task.project, cleared.value.task.tags],
    [0, undefined, ["alpha", "bravo"]],
  );
  const preview = await invoke(a, [
    "rm",
    id,
    "--expected-version",
    "5",
    "--dry-run",
  ]);
  assert.equal(preview.exitCode, 0);
  assert.deepEqual(
    [
      preview.value.status,
      preview.value.dry_run,
      preview.value.confirm_from_version,
      preview.value.task.version,
      preview.value.operation_position,
      preview.value.task.attachments,
    ],
    ["deleted", true, 5, 6, undefined, []],
  );
  assert.deepEqual(preview.value.removed_dependencies, [
    { profile_id: "default", dependent_id: dependentId, blocker_id: id },
  ]);
  assert.match(preview.value.dependency_fingerprint, /^[a-f0-9]{64}$/u);
  await decline?.(id);
  assert.deepEqual(
    (await invoke(a, ["history", id])).value.entries,
    pre.value.entries,
  );
  const deleted = await invoke(a, [
    "rm",
    id,
    "--expected-version",
    "5",
    "--with-dependencies",
    "--dependency-fingerprint",
    preview.value.dependency_fingerprint,
  ]);
  assert.deepEqual(
    [
      deleted.exitCode,
      deleted.value.status,
      deleted.value.dry_run,
      deleted.value.task.version,
      deleted.value.task.attachments,
    ],
    [0, "deleted", false, 6, []],
  );
  assert.equal((await invoke(a, ["show", id])).exitCode, 3);
  assert.equal(
    (await invoke(a, ["history", id])).value.entries.at(-1).event.kind,
    "TaskDeleted",
  );
  if (selection === "spans") {
    for (const [receipt, category, subtype, outcome] of [
      [signed, "C01", "login", "completed"],
      [add, "C03", "add", "completed"],
      [conflict, "C03", "edit", "conflicted"],
      [listed, "C02", "list", "completed"],
    ] as const) {
      const events = receipt.events;
      const input = events.find(
        (event: { name: string }) => event.name === "ui.input.observed",
      );
      const drain = events.find(
        (event: { name: string }) => event.name === "ui.result.committed",
      );
      assert(drain, "stdout did not commit the result");
      const stdout = events.find(
        (event: { name: string; stage: string }) =>
          event.name === "span.finished" && event.stage === "stdout",
      );
      assert.deepEqual(
        [
          input.category.inventory_id,
          input.category.subtype,
          drain.outcome,
          drain.render_stage,
          drain.correct,
        ],
        [category, subtype, outcome, "stdout_drain", true],
      );
      assert.equal(input.trace_id, drain.trace_id);
      assert.equal(input.action_id, drain.action_id);
      assert(stdout.sequence < drain.sequence);
    }
  }
}
