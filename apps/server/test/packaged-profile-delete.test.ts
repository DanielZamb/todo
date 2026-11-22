import { Database } from "bun:sqlite";
import {
  existsSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  badRequest,
  binary,
  forbidden,
  type Http,
  type Manifest,
  maxSeq,
  plant,
  profileNotFound,
  provision,
  query,
  rowsAfter,
  snapshotFixture,
  storageFailure,
  unauthorized,
} from "./fixtures/profile-lifecycle.ts";

const at = (profile: string, id?: string) =>
  `/profiles/${profile}/tasks${id === undefined ? "" : `/${id}`}`;
const remove = (
  http: Http,
  profile: string,
  status: number,
  payload: unknown,
  authorization?: string | null,
) =>
  http.call("DELETE", `/profiles/${profile}`, status, {
    payload,
    ...(authorization === undefined ? {} : { authorization }),
  });
const apply = { with_tasks: true, dry_run: false };
const dry = { with_tasks: true, dry_run: true };
const missing = "Profile not found; run todo profile list";
const missingRead = "Profile not found; choose a Profile from GET /profiles";
const refusal = (
  code: "last_profile" | "profile_not_empty",
  message: string,
  count: number,
) => ({
  exit_code: 2,
  exit_meaning: "validation or usage",
  generated_at: expect.any(String),
  code,
  message,
  details: { visible_task_count: count },
});
const listing = async (http: Http) =>
  (await http.call("GET", "/snapshots", 200)).body as {
    snapshots: Manifest[];
  };
const names = async (http: Http) =>
  (
    (await http.call("GET", "/profiles", 200)).body as {
      name: string;
      visible_task_count: number;
    }[]
  ).map(({ name, visible_task_count }) => `${name}:${visible_task_count}`);

describe.skipIf(!binary)(
  "packaged DELETE /profiles/{profile}",
  { timeout: 60_000 },
  () => {
    it("answers only the Owner, decodes before it authorizes, and audits each refusal once", async () => {
      await snapshotFixture(async ({ http, database }) => {
        await http.write("POST", at("work"), { title: "kept" });
        const scoped = await http.token("m65-work-rw", "work", "read-write");
        const readOnly = await http.token("m65-work-ro", "work", "read-only");
        const other = await http.token("m65-play-rw", "play", "read-write");
        const all = await http.token("m65-all-rw", null, "read-write");
        const allRead = await http.token("m65-all-ro", null, "read-only");
        const gone = await http.token("m65-gone", "work", "read-write");
        await http.call("DELETE", "/auth/tokens/m65-gone", 204);
        const baseline = await listing(http);
        const cut = maxSeq(database);
        for (const authorization of [null, "nope", `tok_${"0".repeat(64)}`])
          expect(
            (await remove(http, "work", 401, dry, authorization)).body,
          ).toEqual(unauthorized("invalid_credential"));
        expect(
          (await remove(http, "work", 401, dry, gone.credential)).body,
        ).toEqual(unauthorized("revoked"));
        for (const token of [scoped, readOnly, other, all, allRead])
          expect(
            (await remove(http, "work", 403, dry, token.credential)).body,
          ).toEqual(forbidden("owner_required"));
        // One row per actor and reason: three anonymous refusals share one.
        expect(
          rowsAfter(database, cut).map(
            ({ kind, actor, profile, action, detail }) => ({
              kind,
              actor,
              profile,
              action,
              detail,
            }),
          ),
        ).toEqual([
          {
            kind: "AuthAttemptRejected",
            actor: "anonymous",
            profile: "work",
            action: "deleteProfile",
            detail: "invalid_credential",
          },
          {
            kind: "AuthAttemptRejected",
            actor: gone.id,
            profile: "work",
            action: "deleteProfile",
            detail: "revoked",
          },
          ...[scoped, readOnly, other, all, allRead].map((token) => ({
            kind: "AuthAttemptRejected",
            actor: token.id,
            profile: "work",
            action: "deleteProfile",
            detail: "owner_required",
          })),
        ]);
        // Decoding comes first, so a bad body is a 400 even without a bearer.
        for (const payload of [
          undefined,
          {},
          { with_tasks: true },
          { dry_run: true },
          { with_tasks: "true", dry_run: false },
          { with_tasks: 1, dry_run: 0 },
          { with_tasks: null, dry_run: null },
          null,
          [],
        ])
          for (const authorization of [undefined, null])
            expect(
              (
                await http.call("DELETE", "/profiles/work", 400, {
                  ...(payload === undefined ? {} : { payload }),
                  ...(authorization === undefined ? {} : { authorization }),
                })
              ).body,
            ).toEqual(badRequest("payload"));
        // Extra fields are ignored, and an unknown query parameter is the carried guard.
        expect(
          (await remove(http, "work", 200, { ...dry, extra: 1 })).body,
        ).toMatchObject({ dry_run: true, tasks_affected: 1 });
        expect(
          (
            await http.call("DELETE", "/profiles/work?force=1", 400, {
              payload: dry,
            })
          ).body,
        ).toEqual({
          exit_code: 2,
          exit_meaning: "validation or usage",
          generated_at: expect.any(String),
          code: "invalid_query",
          message: "Unknown query parameter: force",
        });
        for (const method of ["GET", "POST", "PUT", "PATCH"])
          await http.call(method, "/profiles/work", 404, {
            ...(method === "GET" ? {} : { payload: dry }),
          });
        // Nothing was written but the audit rows, and the Profile and its Tokens are intact.
        expect(
          rowsAfter(database, cut).every(
            ({ kind }) => kind === "AuthAttemptRejected",
          ),
        ).toBe(true);
        expect((await listing(http)).snapshots).toEqual(baseline.snapshots);
        await http.call("GET", at("work"), 200, {
          authorization: scoped.credential,
        });
      });
    });

    it("refuses in the order of the rules, for a dry run and a deletion, and records only a refused deletion", async () => {
      await snapshotFixture(async ({ http, database }) => {
        const socket = `${database}.sock`;
        await provision(socket, { kind: "init", profile: "lone" });
        await provision(socket, { kind: "init", profile: "empty" });
        await http.write("POST", at("work"), { title: "one" });
        const second = await http.write("POST", at("work"), { title: "two" });
        await http.write("POST", at("play"), { title: "single" });
        await http.call(
          "DELETE",
          `${at("work", second.id)}?from_version=${second.version}`,
          200,
        );
        const cut = maxSeq(database);
        // Not found comes first, whatever else is true, and writes nothing.
        for (const dry_run of [true, false])
          expect(
            (
              await remove(http, "never-present", 404, {
                with_tasks: false,
                dry_run,
              })
            ).body,
          ).toEqual(profileNotFound(missing));
        expect(rowsAfter(database, cut)).toEqual([]);
        // One visible Task (the other is deleted) is "1 visible Task ... it".
        const single = refusal(
          "profile_not_empty",
          "Profile has 1 visible Task; use --with-tasks to delete it recoverably first",
          1,
        );
        expect(
          (
            await remove(http, "work", 422, {
              with_tasks: false,
              dry_run: true,
            })
          ).body,
        ).toEqual(single);
        expect(rowsAfter(database, cut)).toEqual([]);
        expect(
          (
            await remove(http, "work", 422, {
              with_tasks: false,
              dry_run: false,
            })
          ).body,
        ).toEqual(single);
        const rejected = rowsAfter(database, cut);
        expect(
          rejected.map(({ kind, outcome, reason, profile, actor }) => ({
            kind,
            outcome,
            reason,
            profile,
            ownerActor: actor !== "anonymous",
          })),
        ).toEqual([
          {
            kind: "ProfileDeletionRejected",
            outcome: "rejected",
            reason: "profile_not_empty",
            profile: "work",
            ownerActor: true,
          },
        ]);
        expect(JSON.parse(rejected[0]?.event ?? "{}")).toMatchObject({
          kind: "ProfileDeletionRejected",
          entity_version: 1,
          code: "profile_not_empty",
          visible_task_count: 1,
        });
        // Two visible Tasks is the plural.
        await http.write("POST", at("work"), { title: "three" });
        expect(
          (
            await remove(http, "work", 422, {
              with_tasks: false,
              dry_run: true,
            })
          ).body,
        ).toEqual(
          refusal(
            "profile_not_empty",
            "Profile has 2 visible Tasks; use --with-tasks to delete them recoverably first",
            2,
          ),
        );
        // An empty Profile needs no flag; a dry run reports what a deletion would do.
        expect(
          (
            await remove(http, "empty", 200, {
              with_tasks: false,
              dry_run: true,
            })
          ).body,
        ).toEqual({
          generated_at: expect.any(String),
          profile: expect.objectContaining({ id: "empty", name: "empty" }),
          dry_run: true,
          tasks_affected: 0,
          sessions_revoked: 0,
          access_tokens_revoked: 0,
        });
        // The last live Profile stays: it wins over "not empty", also on a dry run.
        for (const profile of ["lone", "empty", "play"])
          await remove(http, profile, 200, {
            with_tasks: true,
            dry_run: false,
          });
        const last = refusal(
          "last_profile",
          "The last remaining Profile cannot be deleted; create another Profile first",
          2,
        );
        const before = maxSeq(database);
        for (const body of [
          { with_tasks: true, dry_run: true },
          { with_tasks: false, dry_run: true },
        ])
          expect((await remove(http, "work", 422, body)).body).toEqual(last);
        expect(rowsAfter(database, before)).toEqual([]);
        for (const body of [
          { with_tasks: true, dry_run: false },
          { with_tasks: false, dry_run: false },
        ])
          expect((await remove(http, "work", 422, body)).body).toEqual(last);
        expect(
          rowsAfter(database, before).map(({ kind, reason, profile }) => ({
            kind,
            reason,
            profile,
          })),
        ).toEqual([
          {
            kind: "ProfileDeletionRejected",
            reason: "last_profile",
            profile: "work",
          },
          {
            kind: "ProfileDeletionRejected",
            reason: "last_profile",
            profile: "work",
          },
        ]);
        // A deleted Profile is not found again, dry run or not.
        for (const dry_run of [true, false])
          expect(
            (await remove(http, "play", 404, { with_tasks: true, dry_run }))
              .body,
          ).toEqual(profileNotFound(missing));
      });
    });

    it("takes the Snapshot at the cut before its rows, deletes Tasks in id order, tombstones, and revokes Tokens at one instant", async () => {
      await snapshotFixture(async ({ http, database, snapshots }) => {
        const socket = `${database}.sock`;
        await provision(socket, { kind: "init", profile: "early" });
        await http.call("DELETE", "/profiles/early", 200, { payload: apply });
        const w1 = await http.write("POST", at("work"), {
          title: "blocker",
          project_name: "Errands",
          tag_names: ["errand"],
        });
        const w2 = await http.write("POST", at("work"), { title: "dependent" });
        const w3 = await http.write("POST", at("work"), {
          title: "deleted before",
        });
        await http.call("POST", `${at("work", w2.id)}/dependencies`, 200, {
          payload: { from_version: w2.version, blocker_id: w1.id },
        });
        await http.call(
          "DELETE",
          `${at("work", w3.id)}?from_version=${w3.version}`,
          200,
        );
        await http.write("POST", at("play"), { title: "elsewhere" });
        const rw = await http.token("m65-work-rw", "work", "read-write");
        const ro = await http.token("m65-work-ro", "work", "read-only");
        await http.token("m65-gone", "work", "read-write");
        const all = await http.token("m65-all", null, "read-write");
        const playToken = await http.token("m65-play", "play", "read-write");
        await http.call("DELETE", "/auth/tokens/m65-gone", 204);
        const goneRevokedAt = (
          query<{ revoked_at: string }>(
            database,
            "SELECT revoked_at FROM credentials WHERE name = 'm65-gone'",
          )[0] ?? { revoked_at: "" }
        ).revoked_at;
        const beforeList = await listing(http);
        const cut = maxSeq(database);

        // A dry run reports and writes nothing, takes no Snapshot, and revokes nothing.
        const listBefore = (await http.call("GET", at("work"), 200)).content;
        expect((await remove(http, "work", 200, dry)).body).toEqual({
          generated_at: expect.any(String),
          profile: {
            id: "work",
            name: "work",
            created_at: expect.any(String),
            updated_at: expect.any(String),
          },
          dry_run: true,
          tasks_affected: 2,
          sessions_revoked: 0,
          access_tokens_revoked: 2,
        });
        expect(maxSeq(database)).toBe(cut);
        expect((await listing(http)).snapshots).toEqual(beforeList.snapshots);
        expect((await http.call("GET", at("work"), 200)).content).toBe(
          listBefore,
        );
        await http.call("GET", at("work"), 200, {
          authorization: rw.credential,
        });

        const started = Date.now();
        const report = (await remove(http, "work", 200, apply)).body as {
          operation_position: { generation: string; seq: number };
          generated_at: string;
          profile: { id: string; name: string };
          dry_run: boolean;
          tasks_affected: number;
          sessions_revoked: number;
          access_tokens_revoked: number;
        };
        expect(report).toEqual({
          operation_position: { generation: "initial", seq: cut + 3 },
          generated_at: expect.any(String),
          profile: {
            id: "work",
            name: "work",
            created_at: expect.any(String),
            updated_at: expect.any(String),
          },
          dry_run: false,
          tasks_affected: 2,
          sessions_revoked: 0,
          access_tokens_revoked: 2,
        });

        // The rows: TaskDeleted in ascending id, then the tombstone, all at one instant.
        const rows = rowsAfter(database, cut);
        expect(rows.map(({ kind }) => kind)).toEqual([
          "TaskDeleted",
          "TaskDeleted",
          "ProfileDeleted",
        ]);
        expect(rows.map(({ seq }) => seq)).toEqual([cut + 1, cut + 2, cut + 3]);
        expect(rows.every(({ profile }) => profile === "work")).toBe(true);
        expect(new Set(rows.map(({ actor }) => actor)).size).toBe(1);
        const events = rows.map(({ event }) => JSON.parse(event));
        const [first, second, tombstone] = events;
        expect(events.map(({ occurred_at }) => occurred_at)).toEqual(
          Array(3).fill(report.generated_at),
        );
        const deleted = [w1.id, w2.id].sort();
        expect([first.before.id, second.before.id]).toEqual(deleted);
        // The first Delete removes the Dependency (entity_version 2); the second finds none.
        expect(first.entity_version).toBe(2);
        expect(first.dependencies.removed).toEqual([
          { profile_id: "work", dependent_id: w2.id, blocker_id: w1.id },
        ]);
        expect(second.entity_version).toBe(1);
        expect(second.dependencies).toBeUndefined();
        expect(first.after.deleted_at).toBe(report.generated_at);
        const tokens = query<{
          id: string;
          name: string;
          revoked_at: string | null;
        }>(
          database,
          "SELECT id, name, revoked_at FROM credentials WHERE profile = 'work' ORDER BY name",
        );
        expect(
          tokens.map(({ name, revoked_at }) => [name, revoked_at]),
        ).toEqual([
          ["m65-gone", goneRevokedAt],
          ["m65-work-ro", report.generated_at],
          ["m65-work-rw", report.generated_at],
        ]);
        expect(tombstone.kind).toBe("ProfileDeleted");
        expect(tombstone.profile).toMatchObject({ id: "work", name: "work" });
        expect(tombstone.access_token_ids).toEqual([ro.id, rw.id].sort());
        expect(
          tokens
            .filter(({ name }) => name !== "m65-gone")
            .map(({ id }) => id)
            .sort(),
        ).toEqual(tombstone.access_token_ids);
        expect(first.after.row_version).toBe(first.before.row_version + 1);

        // The Snapshot is the state at the cut, before this deletion's own rows.
        const taken = (await listing(http)).snapshots;
        expect(taken.map(({ reason }) => reason)).toEqual([
          "before Profile delete work",
          "before Profile delete early",
          "daily",
        ]);
        const [snapshot] = taken;
        if (!snapshot) throw new Error("No Snapshot");
        expect(snapshot.seq).toBe(cut);
        expect(snapshot.task_counts).toEqual([
          { profile: "early", name: "early", count: 0 },
          { profile: "play", name: "play", count: 1 },
          { profile: "work", name: "work", count: 3 },
        ]);
        expect(Date.parse(snapshot.created_at)).toBeGreaterThanOrEqual(
          started - 1000,
        );
        expect(Date.parse(snapshot.created_at)).toBeLessThanOrEqual(
          Date.parse(report.generated_at),
        );
        expect(existsSync(snapshot.path)).toBe(true);
        expect(
          readdirSync(snapshots).filter((n) => n.endsWith(".tmp")),
        ).toEqual([]);
        const copy = new Database(snapshot.path, {
          readonly: true,
          strict: true,
        });
        try {
          expect(
            copy
              .query(
                "SELECT count(*) AS n FROM op_log WHERE json_extract(event, '$.kind') IN ('ProfileDeleted') AND profile = 'work'",
              )
              .get(),
          ).toEqual({ n: 0 });
          expect(
            copy.query("SELECT max(seq) AS seq FROM op_log").get(),
          ).toEqual({ seq: cut });
        } finally {
          copy.close(true);
        }

        // Afterwards: the Profile is gone for the Owner and unscoped Tokens, scoped ones are revoked.
        for (const path of [
          at("work"),
          at("work", w1.id),
          "/profiles/work/catalog",
        ]) {
          expect((await http.call("GET", path, 404)).body).toEqual(
            profileNotFound(missingRead),
          );
          expect(
            (
              await http.call("GET", path, 404, {
                authorization: all.credential,
              })
            ).body,
          ).toEqual(profileNotFound(missingRead));
          for (const token of [rw, ro])
            expect(
              (
                await http.call("GET", path, 401, {
                  authorization: token.credential,
                })
              ).body,
            ).toEqual(unauthorized("revoked"));
        }
        await http.call("GET", at("play"), 200, {
          authorization: playToken.credential,
        });
        expect(await names(http)).toEqual(["play:1"]);
        for (const dry_run of [true, false])
          expect(
            (await remove(http, "work", 404, { with_tasks: true, dry_run }))
              .body,
          ).toEqual(profileNotFound(missing));
        expect((await listing(http)).snapshots).toHaveLength(3);
      });
    });

    it("refuses the six writes a deleted Profile can no longer take, without adding a Snapshot, and Restore brings the Profile back", async () => {
      await snapshotFixture(async ({ http, database }) => {
        const socket = `${database}.sock`;
        await provision(socket, { kind: "init", profile: "early" });
        await http.call("DELETE", "/profiles/early", 200, { payload: apply });
        const w1 = await http.write("POST", at("work"), {
          title: "come back one",
          project_name: "Errands",
        });
        await http.write("POST", at("work"), { title: "come back two" });
        await http.write("POST", at("play"), { title: "elsewhere" });
        const rw = await http.token("m65-work-rw", "work", "read-write");
        const all = await http.token("m65-all", null, "read-only");
        const cut = maxSeq(database);
        await remove(http, "work", 200, apply);
        const afterDelete = await listing(http);
        expect(afterDelete.snapshots[0]?.reason).toBe(
          "before Profile delete work",
        );
        const rowsBefore = maxSeq(database);

        // Batch edit and Import, empty and not, preview and apply: the Profile-level 404.
        const edit = {
          items: [{ task_id: w1.id, from_version: w1.version }],
          changes: { title: "x" },
        };
        const sixCalls = [
          ["batch-edit", { ...edit, dry_run: true }],
          ["batch-edit", { ...edit, dry_run: false }],
          ["import", { items: [], dry_run: true }],
          ["import", { items: [], dry_run: false }],
          [
            "import",
            { items: [{ external_id: "x1", title: "new" }], dry_run: true },
          ],
          [
            "import",
            { items: [{ external_id: "x1", title: "new" }], dry_run: false },
          ],
        ] as const;
        for (const [route, payload] of sixCalls)
          expect(
            (
              await http.call("POST", `/profiles/work/${route}`, 404, {
                payload,
              })
            ).body,
          ).toEqual(profileNotFound(missingRead));
        expect((await listing(http)).snapshots.map(({ id }) => id)).toEqual(
          afterDelete.snapshots.map(({ id }) => id),
        );
        expect(
          rowsAfter(database, rowsBefore).every(
            ({ kind, detail }) =>
              kind === "AuthAttemptRejected" && detail === "profile_deleted",
          ),
        ).toBe(true);

        // Restore the Snapshot taken by the deletion.
        const target = afterDelete.snapshots[0];
        if (!target) throw new Error("No before-delete Snapshot");
        expect(target.seq).toBe(cut);
        const live = maxSeq(database);
        const counts = [
          { profile: "early", name: "early", before: 0, after: 0 },
          { profile: "play", name: "play", before: 1, after: 1 },
          { profile: "work", name: "work", before: 2, after: 2 },
        ];
        const preview = await http.call(
          "POST",
          `/snapshots/${target.id}/restore`,
          200,
          {
            payload: { dry_run: true },
          },
        );
        expect(preview.body).toEqual({
          id: target.id,
          dry_run: true,
          seq_before: live,
          seq_after: cut,
          seq_delta: cut - live,
          task_counts: counts,
          safety_snapshot: null,
          generation: "initial",
        });
        const restored = (
          await http.call("POST", `/snapshots/${target.id}/restore`, 200, {
            payload: { dry_run: false },
          })
        ).body as { generation: string; safety_snapshot: Manifest };
        expect(restored).toEqual({
          operation_position: { generation: restored.generation, seq: cut + 1 },
          id: target.id,
          dry_run: false,
          seq_before: live,
          seq_after: cut,
          seq_delta: cut - live,
          task_counts: counts,
          safety_snapshot: expect.objectContaining({
            reason: "pre-restore",
            seq: live,
          }),
          generation: restored.generation,
        });
        expect(restored.generation).not.toBe("initial");
        // The Profile is back with its Tasks, the earlier-deleted Profile is not, and the Token stays revoked.
        expect(await names(http)).toEqual(["play:1", "work:2"]);
        expect(
          (
            (await http.call("GET", at("work"), 200)).body as {
              title: string;
            }[]
          )
            .map(({ title }) => title)
            .sort(),
        ).toEqual(["come back one", "come back two"]);
        expect(
          (await http.call("GET", "/profiles/early/tasks", 404)).body,
        ).toEqual(profileNotFound(missingRead));
        expect(
          (
            await http.call("GET", at("work"), 401, {
              authorization: rw.credential,
            })
          ).body,
        ).toEqual(unauthorized("revoked"));
        await http.call("GET", at("work"), 200, {
          authorization: all.credential,
        });
        expect(
          query(
            database,
            "SELECT count(*) AS n FROM op_log WHERE json_extract(event, '$.kind') = 'ProfileDeleted' AND profile = 'work'",
          ),
        ).toEqual([{ n: 0 }]);
      });
    });

    it("answers 500 and writes nothing when the Snapshot cannot be taken, while a dry run still answers 200", async () => {
      await snapshotFixture(async ({ http, database, snapshots }) => {
        await http.write("POST", at("work"), { title: "stays" });
        await http.write("POST", at("work"), { title: "stays too" });
        const rw = await http.token("m65-work-rw", "work", "read-write");
        await http.call("POST", "/snapshots", 200, {
          payload: { reason: "existing" },
        });
        const listBefore = await listing(http);
        const files = readdirSync(snapshots).sort();
        const cut = maxSeq(database);
        const deletedRows = () =>
          query<{ n: number }>(
            database,
            "SELECT count(*) AS n FROM op_log WHERE seq > ? AND json_extract(event, '$.kind') IN ('TaskDeleted', 'ProfileDeleted')",
            cut,
          )[0]?.n;

        // The directory is a file: no Snapshot can be published.
        renameSync(snapshots, `${snapshots}.aside`);
        writeFileSync(snapshots, "not a directory");
        try {
          expect((await remove(http, "work", 500, apply)).body).toEqual(
            storageFailure,
          );
          expect((await remove(http, "work", 200, dry)).body).toMatchObject({
            dry_run: true,
            tasks_affected: 2,
            access_tokens_revoked: 1,
          });
        } finally {
          rmSync(snapshots);
          renameSync(`${snapshots}.aside`, snapshots);
        }
        expect(maxSeq(database)).toBe(cut);
        expect(deletedRows()).toBe(0);
        expect(
          query(
            database,
            "SELECT count(*) AS n FROM tasks WHERE profile_id = 'work' AND json_extract(payload, '$.deleted_at') IS NULL",
          ),
        ).toEqual([{ n: 2 }]);
        expect(
          query(
            database,
            "SELECT revoked_at FROM credentials WHERE name = 'm65-work-rw'",
          ),
        ).toEqual([{ revoked_at: null }]);
        await http.call("GET", at("work"), 200, {
          authorization: rw.credential,
        });
        expect(readdirSync(snapshots).sort()).toEqual(files);
        expect((await listing(http)).snapshots).toEqual(listBefore.snapshots);
        // With the directory back, the same deletion succeeds and takes its Snapshot.
        expect((await remove(http, "work", 200, apply)).body).toMatchObject({
          dry_run: false,
          tasks_affected: 2,
          access_tokens_revoked: 1,
        });
        expect((await listing(http)).snapshots[0]?.reason).toBe(
          "before Profile delete work",
        );
      });
    });

    it("keeps the before-delete Snapshot for the policy's pre-change days and no longer", async () => {
      await snapshotFixture(async ({ http, snapshots }) => {
        await http.write("POST", at("work"), { title: "one" });
        await remove(http, "work", 200, apply);
        const initial = (await listing(http)).snapshots;
        const real = initial[0];
        const daily = initial.find(({ reason }) => reason === "daily");
        if (!real || !daily) throw new Error("No Snapshot");
        expect(real.reason).toBe("before Profile delete work");
        const day = 24 * 60 * 60 * 1000;
        const aged = (days: number, reason: string) =>
          plant(snapshots, real, reason, undefined, {
            created_at: new Date(Date.now() - days * day).toISOString(),
          });
        const young = aged(29, real.reason);
        const old = aged(31, real.reason);
        const plain = aged(2, "manual");
        writeFileSync(
          join(snapshots, "retention.json"),
          JSON.stringify({ daily: 0, weekly: 0, pre_change_days: 30 }),
        );
        const report = (
          await http.call("POST", "/snapshots/prune", 200, {
            payload: { dry_run: true },
          })
        ).body as { removed: { id: string }[]; retained: number };
        // The newest and the 29-day-old deletion Snapshot stay; the 31-day one, the plain one and the daily one go.
        expect(report.removed.map(({ id }) => id).sort()).toEqual(
          [old.id, plain.id, daily.id].sort(),
        );
        expect(report.retained).toBe(2);
        expect(young.reason).toBe(real.reason);
        expect(statSync(real.path).size).toBeGreaterThan(0);
      });
    });
  },
);
