import assert from "node:assert/strict";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import type { Invoke } from "./task-cli-types.ts";

export async function proveDeferred(
  invoke: Invoke,
  db: (name: string) => string,
  sessionPath: (database: string, profile: string) => string,
) {
  const unused = db("unused");
  const recurrence =
    '{"dtstart":{"kind":"date","date":"2030-01-01"},"rrule":"FREQ=DAILY","exdate":[]}';
  let discoveries = 0;
  const connections = new Set<Socket>();
  const listener = createServer((socket) => {
    discoveries++;
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
    socket.end(Buffer.from([0, 0, 0, 1, 120]));
  });
  await new Promise<void>((done, fail) => {
    listener.once("error", fail);
    listener.listen(`${unused}.sock`, done);
  });
  try {
    // Install inert authority so a dispatch regression would try endpoint discovery.
    const directory = `${unused}.credentials`;
    const { mkdirSync } = await import("node:fs");
    mkdirSync(directory, { mode: 0o700 });
    writeFileSync(sessionPath(unused, "default"), "inert-bearer", {
      mode: 0o600,
    });
    for (const [args, code, message] of [
      [
        ["add", "literal", "--parse", "draft"],
        "invalid_args",
        "Use a literal title or --parse <text>",
      ],
      [["add"], "invalid_args", "Use a literal title or --parse <text>"],
      [["add", "--parse="], "invalid_args", "Quick-add text must not be empty"],
      [
        ["add", `--parse=${"x".repeat(2001)}`],
        "invalid_args",
        "Quick-add text must not be empty",
      ],
      [
        ["add", "recurring", "--recurrence", recurrence],
        "not_yet_available",
        "Recurrence is not available in this build (M5-4)",
      ],
      [
        ["add", "--parse", "Review", "invoice", "--recurrence", recurrence],
        "not_yet_available",
        "Recurrence is not available in this build (M5-4)",
      ],
      [
        ["add", "--parse=", "--recurrence", recurrence],
        "invalid_args",
        "Quick-add text must not be empty",
      ],
      [
        [
          "add",
          "--parse",
          "Review",
          "invoice",
          "--recurrence",
          recurrence,
          "--depends-on",
          "same",
          "--depends-on",
          "same",
        ],
        "invalid_args",
        "--depends-on requires distinct nonempty Task ids, at most 13 and at most 200 characters each. Choose visible Tasks in this Profile and retry.",
      ],
      [
        ["edit", "some-task", "--expected-version", "2", "--recurrence="],
        "not_yet_available",
        "Recurrence is not available in this build (M5-4)",
      ],
      [
        ["rm", "some-task", "--force", "--expected-version", "2", "--dry-run"],
        "not_yet_available",
        "Purge is not available in this build (M6-3)",
      ],
      [
        [
          "rm",
          "some-task",
          "--force",
          "--expected-version",
          "2",
          "--dependency-fingerprint",
          "broken",
        ],
        "invalid_args",
        "rm requires a nonempty task-id, --expected-version <positive integer> and, when supplied, --dependency-fingerprint <64 lowercase hex characters>. Preview with --dry-run, then retry with the current Version and confirmation.",
      ],
    ] as const) {
      const result = await invoke(unused, args);
      assert.deepEqual(
        [result.exitCode, result.value.code, result.value.message],
        [2, code, message],
      );
    }
    assert.equal(discoveries, 0);
    assert(!existsSync(unused));
    assert.deepEqual(readdirSync(directory), [
      sessionPath(unused, "default").split("/").at(-1),
    ]);
    console.log(JSON.stringify({ discoveries, databaseCreated: false }));
  } finally {
    for (const socket of connections) socket.destroy();
    await new Promise<void>((done) => listener.close(() => done()));
  }
}
