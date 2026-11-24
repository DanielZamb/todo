import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { Instant, Profile, Task } from "@todo/domain";
import { loadPackagedEngine, openStore } from "@todo/store";
import { Effect, Schema } from "effect";
import { withWriter } from "../../../../packages/store/src/sqlite/store.ts";
import { recordProfileDeletion } from "./profile-deletion-record.ts";
import { profileListCredentials } from "./profile-list-data.ts";

const [mode] = process.argv.slice(2);
const home = process.env.HOME;
if (!home) throw new Error("Expected a scratch HOME");
const path = join(home, ".todo", "todo.db");
const created_at = Instant.make("2024-02-03T04:05:06.000Z");
const updated_at = Instant.make("2024-02-04T05:06:07.000Z");
const expires_at = Instant.make("2090-01-01T00:00:00.000Z");
const day = { kind: "date", date: "2024-02-05" };
const deleted = Schema.decodeUnknownSync(Profile)({
  id: "deleted",
  name: "Team 2",
  created_at,
  updated_at,
});
const decodeTask = Schema.decodeUnknownSync(Task, {
  onExcessProperty: "error",
});
const task = (
  id: string,
  profile_id: string,
  title: string,
  fields: Record<string, unknown> = {},
) =>
  decodeTask({
    id,
    profile_id,
    title,
    created_at,
    updated_at,
    description: null,
    status: "open",
    project_id: null,
    priority: "P4",
    source: "manual",
    occurrence: null,
    tags: [],
    due_at: null,
    scheduled_at: null,
    completed_at: null,
    deleted_at: null,
    energy: null,
    estimate_min: null,
    attachments: [],
    external_id: null,
    version: 1,
    ...fields,
  });

const profiles = [
  ["team-2b", "Team 2"],
  ["team-10", "Team 10"],
  ["zed", "Zed"],
  [deleted.id, deleted.name],
  ["team-2a", "Team 2"],
  ["accent", "Álpha"],
] as const;
const projects = [
  ["a-accent", "team-2a", "Álpha"],
  ["a-team-2", "team-2a", "Team 2"],
  ["a-zed", "team-2a", "Zed"],
  ["a-team-10", "team-2a", "Team 10"],
  ["b-team-2", "team-2b", "Team 2"],
  ["d-team-2", "deleted", "Team 2"],
] as const;
const tasks = [
  task("first-inbox", "team-2a", "Task", { project_id: "a-team-2" }),
  task("first-due", "team-2a", "Due", { due_at: day }),
  task("first-scheduled", "team-2a", "Scheduled", { scheduled_at: day }),
  task("first-snoozed", "team-2a", "Snoozed", { status: "snoozed" }),
  task("first-done", "team-2a", "Done", {
    status: "done",
    completed_at: updated_at,
  }),
  task("first-cancelled", "team-2a", "Cancelled", { status: "cancelled" }),
  task("first-deleted", "team-2a", "Deleted", {
    deleted_at: updated_at,
    project_id: "a-zed",
  }),
  task("second-inbox", "team-2b", "Task", { project_id: "b-team-2" }),
  task("deleted-inbox", "deleted", "Task", {
    deleted_at: updated_at,
    project_id: "d-team-2",
  }),
];

const engine = loadPackagedEngine();
await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const store = yield* openStore({ path, walByteLimit: 4 * 1024 * 1024 });
      if (mode === "seed") {
        withWriter(store, (writer) => {
          for (const [id, name] of profiles)
            writer.run(
              "INSERT INTO profiles VALUES (?, ?, ?, ?)",
              id,
              name,
              created_at,
              updated_at,
            );
          for (const [id, profile, name] of projects)
            writer.run(
              "INSERT INTO projects VALUES (?, ?, ?, ?, ?)",
              id,
              profile,
              name,
              created_at,
              updated_at,
            );
          for (const task of tasks)
            writer.run(
              "INSERT INTO tasks(id, profile_id, payload) VALUES (?, ?, ?)",
              task.id,
              task.profile_id,
              JSON.stringify(task),
            );
          for (const {
            label,
            secret,
            profile,
            scope,
          } of profileListCredentials) {
            const session = secret.startsWith("ses_");
            writer.run(
              `INSERT INTO credentials
             (id, kind, secret_hash, name, profile, scope, created_at, expires_at, revoked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
              label,
              session ? "session" : "token",
              createHash("sha256").update(secret).digest("hex"),
              session ? null : label,
              profile,
              scope,
              created_at,
              label === "profile-list-expired" ? updated_at : expires_at,
            );
          }
        });
        console.log(
          JSON.stringify({
            fixture: "seeded Profile, Project, Task and credential rows",
            engine,
            created_at,
            updated_at,
            expires_at,
            profiles,
            projects,
            tasks,
            credentials: profileListCredentials.map(({ secret, ...info }) => ({
              ...info,
              secret_hash: createHash("sha256").update(secret).digest("hex"),
            })),
          }),
        );
      } else if (mode === "delete") {
        // Order binds, not an absolute position (the L3's 12:30 rule): the
        // deletion is the very next row after the last one in the Operation
        // log. The server that served the seed may already have pruned the
        // seeded expired credential and written its `cleanupExpired` row, as
        // candidate 15's scheduler does on its first pass (M5-3).
        const last = store.readCut(() => null).marker.seq;
        const seq = recordProfileDeletion(store, deleted, updated_at, [
          "profile-list-revoked",
        ]);
        assert.equal(seq, last + 1);
        console.log(
          JSON.stringify({
            fixture: "seeded committed ProfileDeleted and scope revocation",
            seq,
            profile: deleted,
          }),
        );
      } else if (mode === "fault") {
        withWriter(store, (writer) => {
          assert.equal(
            writer.run("UPDATE profiles SET name = '' WHERE id = 'zed'")
              .changes,
            1,
          );
        });
        console.log(
          JSON.stringify({
            fixture: "controlled invalid Profile projection",
            profile: "zed",
          }),
        );
      } else {
        throw new Error("Expected seed, delete, or fault");
      }
    }),
  ),
);
