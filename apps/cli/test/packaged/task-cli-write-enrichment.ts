import assert from "node:assert/strict";
import type { Invocation, Invoke } from "./task-cli-types.ts";

export type BootstrapFault =
  | "503"
  | "slow-503"
  | "stall"
  | "empty-200"
  | "disconnect";

export type WireIdentity = {
  requestId: string;
  traceId: string;
};

type ProbeResult = {
  command: Invocation;
  writes: readonly number[];
  reads: readonly (BootstrapFault | "live")[];
  readMs: number;
  readIds: readonly WireIdentity[];
  writeIds: readonly WireIdentity[];
};

const warning = (status: number | "unavailable") =>
  `enrichment_unavailable: recurrence and graph facts omitted (server ${status})\n`;

const missingRule = (task: object) => {
  assert(!Object.hasOwn(task, "recurrence"));
  assert(!Object.hasOwn(task, "series_id"));
};

export async function proveWriteEnrichment(
  probe: (
    args: readonly string[],
    faults: readonly BootstrapFault[],
  ) => Promise<ProbeResult>,
  invoke: Invoke,
  database: string,
  recurrenceFlag: string,
) {
  const unavailable = ["503", "503", "503"] as const;
  const add = await probe(["add", "Acknowledged Task"], unavailable);
  assert.deepEqual(
    [add.command.exitCode, add.command.stderr],
    [0, warning(503)],
  );
  assert.deepEqual(add.writes, [200]);
  assert.deepEqual(add.reads, ["503", "503"]);
  assert.equal(add.command.value.task.title, "Acknowledged Task");
  assert.equal(add.command.value.task.version, 1);
  missingRule(add.command.value.task);
  const id = add.command.value.task.id;
  const attached = await invoke(database, [
    "edit",
    id,
    "--expected-version",
    "1",
    "--recurrence",
    recurrenceFlag,
  ]);
  assert.deepEqual([attached.exitCode, attached.value.task.version], [0, 2]);
  const current = attached.value.task.occurrence;
  assert(current);

  const stale = await probe(
    ["edit", id, "--expected-version", "1", "--title", "Stale"],
    unavailable,
  );
  assert.deepEqual(
    [stale.command.exitCode, stale.command.value.code, stale.command.stderr],
    [4, "occ_conflict", warning(503)],
  );
  assert.deepEqual(stale.writes, [409]);
  assert.deepEqual(stale.reads, ["503", "503"]);
  assert.equal(stale.command.value.details.current_version, 2);
  const latest = stale.command.value.details.latest;
  assert.deepEqual(
    [latest.id, latest.version, latest.title, latest.occurrence],
    [id, 2, "Acknowledged Task", current],
  );
  missingRule(latest);

  const history = await invoke(database, ["history", id]);
  assert.equal(history.exitCode, 0);
  const { entries } = history.value;
  assert.deepEqual(
    entries.map(
      ({
        outcome,
        to_version,
      }: {
        outcome: string;
        to_version: number | null;
      }) => [outcome, to_version],
    ),
    [
      ["committed", 1],
      ["committed", 2],
      ["rejected", null],
    ],
  );
  assert.deepEqual(add.command.value.operation_position, {
    generation: "initial",
    seq: entries[0].seq,
  });

  const interrupted = await probe(
    [
      "edit",
      id,
      "--expected-version",
      "2",
      "--title",
      "Confirmed before disconnect",
    ],
    ["disconnect", "disconnect"],
  );
  assert.deepEqual(interrupted.writes, [200]);
  assert.deepEqual(interrupted.reads, ["disconnect", "disconnect"]);
  assert.equal(interrupted.writeIds.length, 1);
  assert.equal(interrupted.readIds.length, 2);
  const trace = [...interrupted.writeIds, ...interrupted.readIds];
  assert.equal(new Set(trace.map(({ traceId }) => traceId)).size, 1);
  assert.equal(new Set(trace.map(({ requestId }) => requestId)).size, 3);
  assert(interrupted.readMs < 1500, String(interrupted.readMs));
  assert.deepEqual(
    [interrupted.command.exitCode, interrupted.command.stderr],
    [0, warning("unavailable")],
  );
  const { task: edited, operation_position } = interrupted.command.value;
  assert.deepEqual(
    [edited.id, edited.version, edited.title, edited.occurrence],
    [id, 3, "Confirmed before disconnect", current],
  );
  missingRule(edited);
  const after = await invoke(database, ["history", id]);
  assert.equal(after.exitCode, 0);
  assert.equal(after.value.entries.length, entries.length + 1);
  assert.deepEqual(after.value.entries.slice(0, -1), entries);
  const committed = after.value.entries.at(-1);
  assert.deepEqual(
    [committed.outcome, committed.from_version, committed.to_version],
    ["committed", 2, 3],
  );
  assert.deepEqual(operation_position, {
    generation: "initial",
    seq: committed.seq,
  });

  for (const args of [["show", id], ["list"]] as const) {
    const failed = await probe(args, unavailable);
    assert.deepEqual(
      [
        failed.command.exitCode,
        failed.command.value.code,
        failed.command.stderr,
      ],
      [1, "invalid_response", ""],
    );
    assert.deepEqual(failed.writes, []);
    assert.deepEqual(failed.reads, ["503"]);
  }

  const retried = await probe(
    ["add", "Retry enrichment", "--recurrence", recurrenceFlag],
    ["503"],
  );
  assert.deepEqual([retried.command.exitCode, retried.command.stderr], [0, ""]);
  assert.deepEqual(retried.writes, [200]);
  assert.deepEqual(retried.reads, ["503", "live"]);
  assert.deepEqual(
    retried.command.value.task.recurrence,
    JSON.parse(recurrenceFlag),
  );
  assert.equal(
    retried.command.value.task.series_id,
    retried.command.value.task.occurrence.series_id,
  );

  const stalled = await probe(
    ["add", "No response headers", "--recurrence", recurrenceFlag],
    ["stall", "stall"],
  );
  assert.deepEqual(
    [stalled.command.exitCode, stalled.command.stderr],
    [0, warning("unavailable")],
  );
  assert.deepEqual(stalled.writes, [200]);
  assert.deepEqual(stalled.reads, ["stall"]);
  assert(stalled.command.value.task.occurrence.series_id);
  missingRule(stalled.command.value.task);

  const expired = await probe(
    ["add", "Shared deadline"],
    ["slow-503", "stall"],
  );
  assert.deepEqual(
    [expired.command.exitCode, expired.command.stderr],
    [0, warning(503)],
  );
  assert.deepEqual(expired.writes, [200]);
  assert.deepEqual(expired.reads, ["slow-503", "stall"]);
  assert(
    expired.readMs >= 800 && expired.readMs < 1500,
    String(expired.readMs),
  );

  const empty = await probe(
    ["add", "Empty Bootstrap"],
    ["empty-200", "empty-200"],
  );
  assert.deepEqual(
    [empty.command.exitCode, empty.command.stderr],
    [0, warning(200)],
  );
  assert.deepEqual(empty.writes, [200]);
  assert.deepEqual(empty.reads, ["empty-200", "empty-200"]);
}
