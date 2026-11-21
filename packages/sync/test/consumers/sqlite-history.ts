import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import {
  createTask,
  deleteTask,
  editTask,
  Instant,
  ProfileId,
  type TaskAppend,
  TaskId,
  type TaskWriteResult,
  transitionTask,
  Version,
} from "@todo/domain";
import { append, type Store } from "@todo/store";
import { Schema } from "effect";
import { at, date, instant, profile } from "../fixtures.ts";

const id = Schema.decodeUnknownSync(TaskId);
const version = Schema.decodeUnknownSync(Version);
const other = Schema.decodeUnknownSync(ProfileId)("other");
export const appendTime = Schema.decodeUnknownSync(Instant)(at);
export const deleteTime = Schema.decodeUnknownSync(Instant)(
  "2026-11-13T16:00:00Z",
);

export function seedProfiles(path: string) {
  const db = new Database(path, { strict: true });
  try {
    if (!("function" in db) || typeof db.function !== "function")
      throw new Error("Missing Engine function");
    db.function("domain_write_allowed", () => 1);
    const insert = db.query("INSERT INTO profiles VALUES (?, ?, ?, ?)");
    db.transaction(() => {
      insert.run(profile.id, profile.name, at, at);
      insert.run(other, "Other", at, at);
    })();
  } finally {
    db.close(true);
  }
}

export async function writeHistory(store: Store) {
  const bind =
    (scope = profile.id, occurredAt = appendTime): TaskAppend =>
    (command) =>
      append(store, {
        command,
        profile: scope,
        occurredAt,
        actor: "fixture",
        generation: 1,
      });
  const write = bind();
  function accepted(result: TaskWriteResult, seq: number) {
    assert.equal(result.kind, "Committed", JSON.stringify(result));
    assert.equal(result.seq, seq);
    return result.task;
  }

  const a = accepted(
    await createTask(
      id("A"),
      {
        title: "A",
        priority: "P2",
        energy: 1,
        project_name: "Retained 2",
        tag_names: ["Retained"],
        external_id: "fixture-a",
        attachments: [
          { kind: "link", url: "https://example.test/notes", label: "Notes" },
        ],
      },
      write,
    ),
    1,
  );
  accepted(
    await createTask(
      id("B"),
      {
        title: "B",
        priority: "P2",
        energy: 2,
        depends_on: [id("A")],
        due_at: date("2026-11-13"),
      },
      write,
    ),
    2,
  );
  accepted(
    await createTask(
      id("C"),
      {
        title: "C",
        priority: "P2",
        energy: 3,
        depends_on: [id("A")],
        due_at: instant("2026-11-14T02:30:00Z", "America/Bogota"),
      },
      write,
    ),
    3,
  );
  accepted(
    await createTask(
      id("D"),
      {
        title: "D",
        priority: "P2",
        energy: 4,
        depends_on: [id("B"), id("C")],
        attachments: [],
        external_id: null,
      },
      write,
    ),
    4,
  );
  accepted(
    await createTask(id("F"), { title: "Other Profile Task" }, bind(other)),
    5,
  );

  const refused = await editTask(
    id("B"),
    { from_version: version(2), changes: { title: "stale" } },
    write,
  );
  assert.equal(refused.kind, "Conflict");
  assert.equal(refused.seq, 6);

  const done = accepted(
    await transitionTask(
      a.id,
      { from_version: a.version, action: "complete" },
      write,
    ),
    7,
  );
  accepted(
    await editTask(
      id("C"),
      { from_version: version(1), changes: { description: "Unrelated edit" } },
      write,
    ),
    8,
  );

  const deleteFrom = bind(profile.id, deleteTime);
  const reviewed = await deleteTask(
    a.id,
    { from_version: done.version, dry_run: true, with_dependencies: true },
    deleteFrom,
  );
  assert.equal(reviewed.kind, "Preview");
  assert.equal(reviewed.seq, null);
  accepted(
    await deleteTask(
      a.id,
      {
        from_version: done.version,
        with_dependencies: true,
        dependency_fingerprint: reviewed.dependency_fingerprint,
      },
      deleteFrom,
    ),
    9,
  );

  const change = (
    kind: "AddDependency" | "RemoveDependency",
    expectedVersion: number,
  ) =>
    append(store, {
      profile: profile.id,
      generation: 1,
      occurredAt: deleteTime,
      actor: "fixture",
      command: {
        kind,
        dependent_id: id("C"),
        blocker_id: id("B"),
        expectedVersion: version(expectedVersion),
      },
    });
  const add = await change("AddDependency", 3);
  assert.equal(add.kind, "Committed");
  assert.equal(add.seq, 10);
  const remove = await change("RemoveDependency", 4);
  assert.equal(remove.kind, "Committed");
  assert.equal(remove.seq, 11);
}
