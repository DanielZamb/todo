import { expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import type { OpLogEntry } from "@todo/contract";
import { Task } from "@todo/contract";
import { Effect, Schema } from "effect";
import { now, task } from "../../../packages/client-core/test/sync-fixture.ts";
import { renderFailure } from "../src/failure-output.ts";
import { CliFailure } from "../src/output.ts";
import {
  currentFromHistory,
  renderPurge,
  versionRequired,
} from "../src/task-purge.ts";
import { taskFailure } from "../src/task-scope.ts";

const generated = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/u;

it("prints candidate 15's Purge JSON and text, stamped by the CLI's own clock", () => {
  const preview = JSON.parse(
    renderPurge(
      { generated_at: now, status: "would_purge", dry_run: true } as never,
      "json",
    ),
  );
  expect(Object.keys(preview)).toEqual(["dry_run", "generated_at", "status"]);
  expect(preview).toMatchObject({ dry_run: true, status: "would_purge" });
  expect(preview.generated_at).toMatch(generated);
  expect(preview.generated_at).not.toBe(now);
  const applied = JSON.parse(
    renderPurge({ generated_at: now, status: "deleted" } as never, "json"),
  );
  expect(Object.keys(applied)).toEqual(["generated_at", "status"]);
  expect(applied.status).toBe("deleted");
  for (const format of ["md", "table"] as const) {
    expect(
      renderPurge(
        { generated_at: now, status: "would_purge", dry_run: true } as never,
        format,
      ),
    ).toBe("Dry run: would Purge Task\n");
    expect(
      renderPurge({ generated_at: now, status: "deleted" } as never, format),
    ).toBe("deleted\n");
  }
  const text = renderPurge(
    { generated_at: now, status: "deleted" } as never,
    "json",
  );
  expect(text).toBe(
    `{\n  "generated_at": "${JSON.parse(text).generated_at}",\n  "status": "deleted"\n}\n`,
  );
});

const historical = (id: string, version: number, deleted: boolean) => {
  const { version: _, ...rest } = Schema.encodeSync(Task)(
    task(id, undefined, deleted ? { deleted_at: now as never } : {}),
  );
  return { ...rest, entity_version: 1, row_version: version };
};
// Only the fields currentFromHistory reads; the packaged tests carry the real rows.
const row = (
  seq: number,
  kind: string,
  outcome: "committed" | "rejected",
  to_version: number | null,
  after: object | null,
) =>
  ({
    seq,
    outcome,
    to_version,
    event: { kind, after },
  }) as unknown as typeof OpLogEntry.Type;

it("reads a deleted Task's current Version and latest record from the last committed History row", () => {
  const entries = [
    row(1, "TaskCreated", "committed", 1, historical("t", 1, false)),
    row(2, "TaskAttemptRejected", "rejected", null, null),
    row(3, "TaskDeleted", "committed", 4, historical("t", 4, true)),
    row(4, "TaskAttemptRejected", "rejected", null, null),
  ];
  const current = currentFromHistory(entries, "t");
  expect(current?.version).toBe(4);
  expect(current?.latest).toMatchObject({ id: "t", version: 4 });
  expect(current?.latest.deleted_at).toBe(now);
  expect(Object.keys(current?.latest ?? {})).not.toContain("row_version");
  expect(Object.keys(current?.latest ?? {})).not.toContain("entity_version");
  // A rejected row never counts, whatever it carries.
  const noisy = [
    row(1, "TaskDeleted", "committed", 4, historical("t", 4, true)),
    row(2, "TaskDeleted", "rejected", 9, historical("t", 9, true)),
  ];
  expect(currentFromHistory(noisy, "t")?.version).toBe(4);
  // A row about another Task, or no committed row at all, gives nothing.
  expect(currentFromHistory(entries, "other")).toBeUndefined();
  expect(currentFromHistory([entries[1] as never], "t")).toBeUndefined();
  expect(currentFromHistory([], "t")).toBeUndefined();
});

const host = {
  trace: { request: () => ({}) },
  write: () => Effect.void,
} as never;
const scope = {
  patches: () => ({
    next: async () => {
      throw new Error("no cut");
    },
    return: async () => ({ done: true, value: undefined }),
  }),
} as never;
const cfg = {
  db: { _tag: "None" },
  profile: "work",
  credentialProfile: { _tag: "None" },
} as never;

it("maps a live Task's Purge refusal to exit 2 update_failed with the Task's current Version", async () => {
  const live = Schema.encodeSync(Task)(
    task("t", undefined, { version: 4 as never }),
  );
  const failure = await taskFailure(
    host,
    cfg,
    scope,
    new HttpRefusal(422, {
      _tag: "InvalidTask",
      exit_code: 2,
      exit_meaning: "validation or usage",
      message: "validation",
      latest: live,
    }),
  );
  expect(failure).toBeInstanceOf(CliFailure);
  expect(failure).toMatchObject({
    exitCode: 2,
    code: "update_failed",
    message: "validation",
    details: { current_version: 4, latest: { id: "t", version: 4 } },
  });
  // The ordinary validation refusal still carries no Task.
  const plain = await taskFailure(
    host,
    cfg,
    scope,
    new HttpRefusal(422, {
      _tag: "InvalidTask",
      exit_code: 2,
      exit_meaning: "validation or usage",
      message: "validation",
    }),
  );
  expect(plain).toMatchObject({ exitCode: 2, code: "update_failed" });
  expect((plain as CliFailure).details).toBeUndefined();
});

it("maps a Purge stopped by a stored Snapshot whose checksum fails to exit 2 invalid_snapshot, printed as candidate 15 prints it", async () => {
  const snapshot = "8f3c0a52-5d1e-4b6a-9c47-2e0d1b7a6f10";
  const message = `Snapshot ${snapshot} checksum mismatch; Purge stopped`;
  const stopped = {
    _tag: "InvalidTask",
    exit_code: 2,
    exit_meaning: "validation or usage",
    message,
    code: "invalid_snapshot",
    details: { snapshot_id: snapshot },
  };
  const failure = await taskFailure(
    host,
    cfg,
    scope,
    new HttpRefusal(422, stopped),
  );
  expect(failure).toBeInstanceOf(CliFailure);
  expect(failure).toMatchObject({
    exitCode: 2,
    code: "invalid_snapshot",
    message,
  });
  // Candidate 15 prints no details (its archived stock run, row 15): the Snapshot id stays in the message.
  expect((failure as CliFailure).details).toBeUndefined();
  const printed = JSON.parse(renderFailure(failure as CliFailure, "json"));
  expect(Object.keys(printed)).toEqual([
    "generated_at",
    "code",
    "message",
    "exit_code",
    "exit_meaning",
  ]);
  expect(printed).toMatchObject({
    code: "invalid_snapshot",
    message,
    exit_code: 2,
    exit_meaning: "validation or usage",
  });
  // The map is on the body's code, never on its words: the same message with another code, or with no code, is the
  // ordinary validation refusal.
  for (const body of [
    { ...stopped, code: "invalid_input" },
    (({ code: _code, details: _details, ...rest }) => rest)(stopped),
  ]) {
    const ordinary = await taskFailure(
      host,
      cfg,
      scope,
      new HttpRefusal(422, body),
    );
    expect(ordinary).toMatchObject({
      exitCode: 2,
      code: "update_failed",
      message,
    });
    expect((ordinary as CliFailure).details).toBeUndefined();
  }
});

it("lists a Purge refusal's Task without an empty attachments list, and an Edit's with one", async () => {
  const live = Schema.encodeSync(Task)(
    task("t", undefined, { version: 4 as never }),
  );
  const refusals = [
    new HttpRefusal(422, {
      _tag: "InvalidTask",
      exit_code: 2,
      exit_meaning: "validation or usage",
      message: "validation",
      latest: live,
    }),
    new HttpRefusal(409, {
      _tag: "Conflict",
      exit_code: 4,
      exit_meaning: "Conflict",
      latest: live,
    }),
  ];
  const latestKeys = (failure: unknown) =>
    Object.keys((failure as { details: { latest: object } }).details.latest);
  for (const refusal of refusals) {
    expect(latestKeys(await taskFailure(host, cfg, scope, refusal))).toContain(
      "attachments",
    );
    expect(
      latestKeys(await taskFailure(host, cfg, scope, refusal, "sparse")),
    ).not.toContain("attachments");
  }
});

it("names the current Version when a Purge has none, and shows the Task without an empty attachments list", () => {
  const failure = versionRequired(
    {
      version: 4 as never,
      latest: Schema.decodeUnknownSync(Task)(
        Schema.encodeSync(Task)(task("t", undefined, { version: 4 as never })),
      ),
    },
    undefined,
  );
  expect(failure).toMatchObject({
    exitCode: 2,
    code: "invalid_args",
    message: "--expected-version is required; pass --expected-version 4",
    details: { current_version: 4, latest: { id: "t", version: 4 } },
  });
  expect(
    Object.keys((failure.details as { latest: object }).latest),
  ).not.toContain("attachments");
});
