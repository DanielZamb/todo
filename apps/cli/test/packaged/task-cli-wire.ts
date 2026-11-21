import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import type { Invoke } from "./task-cli-types.ts";

export async function proveHistoryWire({
  invoke,
  database,
  wire,
  readerFile,
}: {
  invoke: Invoke;
  database: string;
  wire(
    operation: "history" | "create" | "reader",
    id?: string,
  ): Promise<ReturnType<typeof JSON.parse>>;
  readerFile: string;
}) {
  const add = await invoke(database, [
    "add",
    "CLI Task with empty Attachments",
  ]);
  assert.equal(add.exitCode, 0);
  const id = add.value.task.id;
  const edited = await invoke(database, [
    "edit",
    id,
    "--title",
    "CLI edited",
    "--expected-version",
    "1",
  ]);
  assert.equal(edited.exitCode, 0);
  const stale = await invoke(database, [
    "edit",
    id,
    "--title",
    "Stale title",
    "--expected-version",
    "1",
  ]);
  assert.equal(stale.exitCode, 4);
  const cli = await invoke(database, ["history", id]);
  const http = await wire("history", id);
  assert.deepEqual(cli.value.entries, http);
  assert.deepEqual(http[0].event.task.attachments, []);
  assert.deepEqual(http[1].event.before.attachments, []);
  assert.deepEqual(http[1].event.after.attachments, []);
  assert.deepEqual(http[2].event.violations[0].received.changes, {
    title: "Stale title",
    project_id: null,
  });
  assert.deepEqual(
    [http[1].event.after.entity_version, http[1].event.after.row_version],
    [1, 2],
  );

  const httpTask = await wire("create");
  const httpHistory = await wire("history", httpTask.id);
  const cliHistory = await invoke(database, ["history", httpTask.id]);
  assert.deepEqual(cliHistory.value.entries, httpHistory);
  assert(!Object.hasOwn(httpHistory[0].event.task, "attachments"));
  const shown = await invoke(database, ["show", httpTask.id]);
  assert.deepEqual(shown.value.task.attachments, []);

  const attached = await invoke(database, [
    "add",
    "CLI Task with a link",
    "--link",
    "https://example.test/item",
  ]);
  assert.equal(attached.exitCode, 0);
  const linkId = attached.value.task.id;
  const linkHistory = await wire("history", linkId);
  assert.deepEqual(
    (await invoke(database, ["history", linkId])).value.entries,
    linkHistory,
  );
  assert.equal(
    linkHistory[0].event.task.attachments[0].url,
    "https://example.test/item",
  );
  assert.equal(linkHistory[0].event.task.attachments[0].kind, "link");

  const missing = "00000000-0000-4000-8000-000000000001";
  const failed = await invoke(database, [
    "edit",
    missing,
    "--title",
    "Nothing",
    "--expected-version",
    "1",
  ]);
  assert.deepEqual([failed.exitCode, failed.value.code], [3, "not_found"]);
  const rejected = await wire("history", missing);
  assert.equal(rejected.length, 1);
  assert.deepEqual(
    [rejected[0].event.kind, rejected[0].outcome, rejected[0].from_version],
    ["TaskAttemptRejected", "rejected", 1],
  );

  const reader = await wire("reader");
  assert.equal(reader.scope, "read-only");
  writeFileSync(readerFile, reader.credential, { mode: 0o600, flag: "wx" });
  const readArgs = ["--credential-profile", "fixture-read"];
  const readOnlyShow = await invoke(database, ["show", id, ...readArgs]);
  assert.equal(readOnlyShow.value.task.version, 2);
  const rejectedReader = await invoke(database, [
    "edit",
    id,
    "--title",
    "Read-only attempt",
    "--expected-version",
    "2",
    ...readArgs,
  ]);
  assert.deepEqual(
    [
      rejectedReader.exitCode,
      rejectedReader.value.code,
      rejectedReader.value.details,
    ],
    [3, "auth_required", undefined],
  );
  const readerOmit = await invoke(database, [
    "edit",
    id,
    "--title",
    "Read-only no Version",
    ...readArgs,
  ]);
  assert.deepEqual(
    [
      readerOmit.exitCode,
      readerOmit.value.code,
      readerOmit.value.details.current_version,
    ],
    [2, "invalid_args", 2],
  );
  assert.deepEqual(await wire("history", id), http);
  console.log(
    JSON.stringify({
      sameTaskCliAndHttp: true,
      emptyAttachments: true,
      omittedAttachments: true,
      populatedLink: true,
      readOnly: "no writes",
      missing: "one rejected write",
    }),
  );
}
