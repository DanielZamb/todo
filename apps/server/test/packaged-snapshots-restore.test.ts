import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  binary,
  type Manifest,
  plant,
  schemaRows,
  snapshotFixture,
  sqlite,
  streamText,
} from "./fixtures/snapshot-http.ts";

type Report = {
  readonly operation_position?: { generation: string; seq: number };
  readonly id: string;
  readonly dry_run: boolean;
  readonly seq_before: number;
  readonly seq_after: number;
  readonly seq_delta: number;
  readonly task_counts: readonly {
    profile: string;
    name: string;
    before: number;
    after: number;
  }[];
  readonly safety_snapshot: Manifest | null;
  readonly generation: string;
};
const invalid = (message: string) => ({
  _tag: "InvalidTask",
  exit_code: 2,
  exit_meaning: "validation or usage",
  message,
});
const storage = {
  _tag: "InternalError",
  message: "Snapshot operation failed",
  exit_code: 1,
  exit_meaning: "runtime failure",
};
const at = (profile: string, id?: string) =>
  `/profiles/${profile}/tasks${id === undefined ? "" : `/${id}`}`;
// A closed copy of the database, outside the server, with its guards open.
function edit(file: string, sql: string) {
  const db = new Database(file, { readwrite: true, strict: true });
  try {
    if (!("function" in db) || typeof db.function !== "function")
      throw new Error("Bun SQLite cannot register the write guards");
    db.function("domain_write_allowed", () => 1);
    db.function("purge_history_allowed", () => 1);
    db.exec(sql);
  } finally {
    db.close(true);
  }
}
const maxSeq = (database: string) =>
  (
    sqlite(database).query("SELECT max(seq) AS seq FROM op_log").get() as {
      seq: number;
    }
  ).seq;

describe.skipIf(!binary)(
  "packaged Snapshot Restore",
  { timeout: 30_000 },
  () => {
    it("previews without writing, then replaces content in place and keeps credentials and the schema", async () => {
      await snapshotFixture(
        async ({ http, database, snapshots, owner, port, passphrase }) => {
          const t1 = await http.write("POST", at("work"), {
            title: "keep one",
            project_name: "project",
            tag_names: ["tag"],
          });
          const t2 = await http.write("POST", at("work"), {
            title: "keep two",
          });
          const b1 = await http.write("POST", at("play"), {
            title: "play one",
          });
          await http.call("POST", `${at("work", t2.id)}/dependencies`, 200, {
            payload: { from_version: 1, blocker_id: t1.id },
          });
          const doomed = await http.token("doomed", null, "read-write");
          const s1 = (
            await http.call("POST", "/snapshots", 200, {
              payload: { reason: "restore point" },
            })
          ).body as Manifest;
          // Changes after the Snapshot.
          const edited = await http.write("PATCH", at("work", t1.id), {
            from_version: 1,
            changes: { title: "changed after" },
          });
          const t3 = await http.write("POST", at("work"), { title: "after" });
          await http.call(
            "DELETE",
            `${at("work", t2.id)}?from_version=2&with_dependencies=true`,
            200,
          );
          const b2 = await http.write("POST", at("play"), {
            title: "play two",
          });
          const late = await http.token("late", null, "read-write");
          await http.call("DELETE", "/auth/tokens/doomed", 204);
          expect(edited.version).toBe(2);
          const worklist = (await http.call("GET", at("work"), 200)).body;
          const listBefore = (await http.call("GET", "/snapshots", 200)).body;
          const schemaBefore = schemaRows(database);
          const seqBefore = maxSeq(database);
          const stateBefore = sqlite(database)
            .query("SELECT generation, public_generation FROM store_state")
            .all();

          const dry = (
            await http.call("POST", `/snapshots/${s1.id}/restore`, 200, {
              payload: { dry_run: true },
            })
          ).body as Report;
          expect(Object.keys(dry)).toEqual([
            "id",
            "dry_run",
            "seq_before",
            "seq_after",
            "seq_delta",
            "task_counts",
            "safety_snapshot",
            "generation",
          ]);
          expect(dry).toEqual({
            id: s1.id,
            dry_run: true,
            seq_before: seqBefore,
            seq_after: s1.seq,
            seq_delta: s1.seq - seqBefore,
            task_counts: [
              { profile: "play", name: "play", before: 2, after: 1 },
              { profile: "work", name: "work", before: 3, after: 2 },
            ],
            safety_snapshot: null,
            generation: "initial",
          });
          // Checked before any later request: listing Snapshots also removes leftovers.
          expect(
            readdirSync(snapshots).filter((name) =>
              name.startsWith(".restore-"),
            ),
          ).toEqual([]);
          expect((await http.call("GET", at("work"), 200)).body).toEqual(
            worklist,
          );
          expect((await http.call("GET", "/snapshots", 200)).body).toEqual(
            listBefore,
          );
          expect(existsSync(join(snapshots, "purged.json"))).toBe(false);
          expect(
            readdirSync(snapshots).filter((name) =>
              name.startsWith(".restore-"),
            ),
          ).toEqual([]);

          const applied = (
            await http.call("POST", `/snapshots/${s1.id}/restore`, 200, {
              payload: { dry_run: false },
            })
          ).body as Report;
          expect(Object.keys(applied)).toEqual([
            "operation_position",
            "id",
            "dry_run",
            "seq_before",
            "seq_after",
            "seq_delta",
            "task_counts",
            "safety_snapshot",
            "generation",
          ]);
          expect(applied).toMatchObject({
            id: s1.id,
            dry_run: false,
            seq_before: seqBefore,
            seq_after: s1.seq,
            seq_delta: s1.seq - seqBefore,
            task_counts: dry.task_counts,
          });
          expect(applied.generation).toMatch(/^[0-9a-f-]{36}$/);
          expect(applied.operation_position).toEqual({
            generation: applied.generation,
            seq: s1.seq + 1,
          });
          expect(applied.safety_snapshot).toMatchObject({
            reason: "pre-restore",
            seq: seqBefore,
            task_counts: [
              { profile: "play", name: "play", count: 2 },
              { profile: "work", name: "work", count: 3 },
            ],
          });
          // The state is the Snapshot's; the History is the Snapshot's plus the Restore.
          expect(
            (await http.call("GET", at("work", t1.id), 200)).body,
          ).toMatchObject({
            title: "keep one",
            version: 1,
          });
          await http.call("GET", at("work", t3.id), 404);
          await http.call("GET", at("play", b2.id), 404);
          await http.call("GET", at("play", b1.id), 200);
          expect(
            (await http.call("GET", at("work", t2.id), 200)).body,
          ).toMatchObject({
            deleted_at: null,
            depends_on: [t1.id],
          });
          const events = sqlite(database)
            .query(
              "SELECT seq, actor, profile, json_extract(event, '$.kind') AS kind, json_extract(event, '$.generation') AS generation, json_extract(event, '$.snapshot_id') AS snapshot FROM op_log WHERE seq > ?",
            )
            .all(s1.seq);
          expect(events).toEqual([
            {
              seq: s1.seq + 1,
              actor: "snapshot-restore",
              profile: null,
              kind: "DatabaseRestored",
              generation: applied.generation,
              snapshot: s1.id,
            },
          ]);
          const state = sqlite(database)
            .query("SELECT generation, public_generation FROM store_state")
            .all() as { generation: number; public_generation: string }[];
          expect(state).toEqual([
            {
              generation:
                (stateBefore[0] as { generation: number }).generation + 1,
              public_generation: applied.generation,
            },
          ]);
          // Credentials, the owner and the passphrase are not point-in-time data.
          await http.call("GET", "/profiles", 200, {
            authorization: late.credential,
          });
          expect(
            (
              await http.call("GET", "/profiles", 401, {
                authorization: doomed.credential,
              })
            ).body,
          ).toMatchObject({ message: "revoked" });
          await http.call("GET", "/profiles", 200, { authorization: owner });
          await http.call("POST", "/auth/sessions", 200, {
            payload: { passphrase },
            authorization: null,
          });
          // The next write names the Restore's generation and the History's end.
          const next = await http.write("POST", at("work"), {
            title: "after restore",
          });
          expect(next.operation_position).toEqual({
            generation: applied.generation,
            seq: maxSeq(database),
          });
          expect(next.operation_position?.seq).toBeGreaterThan(s1.seq + 1);
          // One schema, intact; the journal holds no Purged id; no stage is left.
          expect(schemaRows(database)).toEqual(schemaBefore);
          expect(sqlite(database).query("PRAGMA quick_check").values()).toEqual(
            [["ok"]],
          );
          expect(
            JSON.parse(readFileSync(join(snapshots, "purged.json"), "utf8")),
          ).toEqual([]);
          expect(statSync(join(snapshots, "purged.json")).mode & 0o777).toBe(
            0o600,
          );
          expect(
            readdirSync(snapshots).filter(
              (name) => name.startsWith(".restore-") || name.endsWith(".tmp"),
            ),
          ).toEqual([]);
          // Every legacy stream reloads: with a position past the restored seq, or none.
          for (const lastEventId of [seqBefore, 1, undefined]) {
            const text = await streamText(port, "work", owner, {
              ...(lastEventId === undefined ? {} : { lastEventId }),
            });
            expect(text).toContain(
              `event: reload\ndata: {"generation":"${applied.generation}","seq":${s1.seq + 1}}`,
            );
          }
          // A Restore can go forward again, and each one has its own identity.
          const head = maxSeq(database);
          const forward = (
            await http.call(
              "POST",
              `/snapshots/${applied.safety_snapshot?.id}/restore`,
              200,
              { payload: { dry_run: false } },
            )
          ).body as Report;
          expect(forward).toMatchObject({
            seq_before: head,
            seq_after: seqBefore,
            seq_delta: seqBefore - head,
          });
          expect(forward.generation).not.toBe(applied.generation);
          expect(
            (await http.call("GET", at("work", t3.id), 200)).body,
          ).toMatchObject({
            title: "after",
          });
        },
      );
    });

    it("refuses a Snapshot whose content violates a foreign key and leaves everything as it was", async () => {
      await snapshotFixture(async ({ http, database, snapshots }) => {
        const task = await http.write("POST", at("work"), { title: "kept" });
        await http.write("POST", at("play"), { title: "play" });
        const s1 = (
          await http.call("POST", "/snapshots", 200, {
            payload: { reason: "base" },
          })
        ).body as Manifest;
        const broken = plant(snapshots, s1, "profile removed", (file) =>
          edit(
            file,
            "PRAGMA foreign_keys = OFF; DELETE FROM profiles WHERE id = 'play'",
          ),
        );
        expect(broken.sha256).not.toBe(s1.sha256);
        const list = (await http.call("GET", at("work"), 200)).body;
        const schema = schemaRows(database);
        const state = sqlite(database)
          .query("SELECT generation, public_generation FROM store_state")
          .all();
        const before = (
          (await http.call("GET", "/snapshots", 200)).body as {
            snapshots: Manifest[];
          }
        ).snapshots.length;
        expect(
          (
            await http.call("POST", `/snapshots/${broken.id}/restore`, 422, {
              payload: { dry_run: false },
            })
          ).body,
        ).toEqual(invalid("Restored Snapshot violates foreign keys"));
        expect((await http.call("GET", at("work"), 200)).body).toEqual(list);
        expect(schemaRows(database)).toEqual(schema);
        expect(
          sqlite(database)
            .query("SELECT generation, public_generation FROM store_state")
            .all(),
        ).toEqual(state);
        const after = (await http.call("GET", "/snapshots", 200)).body as {
          snapshots: Manifest[];
        };
        // The safety copy was taken before the refusal, as in candidate 15.
        expect(after.snapshots.length).toBe(before + 1);
        expect(after.snapshots[0]?.reason).toBe("pre-restore");
        const next = await http.write("POST", at("work"), { title: "next" });
        expect(next).toMatchObject({
          version: 1,
          operation_position: { generation: "initial" },
        });
        expect(
          (await http.call("GET", at("work", task.id), 200)).body,
        ).toMatchObject({ version: 1 });
      });
    });

    it("refuses an unusable Snapshot before it writes anything", async () => {
      await snapshotFixture(async ({ http, database, snapshots }) => {
        await http.write("POST", at("work"), { title: "kept" });
        const s1 = (
          await http.call("POST", "/snapshots", 200, {
            payload: { reason: "base" },
          })
        ).body as Manifest;
        const list = (await http.call("GET", at("work"), 200)).body;
        const files = () => readdirSync(snapshots).sort();
        const before = files();
        const restore = (snapshot: Manifest, status: number, dry = false) =>
          http.call("POST", `/snapshots/${snapshot.id}/restore`, status, {
            payload: { dry_run: dry },
          });
        // The bytes changed but the manifest did not.
        const corrupt = plant(snapshots, s1, "corrupt");
        const bytes = readFileSync(corrupt.path);
        bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 0xff;
        writeFileSync(corrupt.path, bytes);
        const checksum = invalid(
          "Snapshot checksum mismatch; choose another Snapshot",
        );
        expect((await restore(corrupt, 422, true)).body).toEqual(checksum);
        expect((await restore(corrupt, 422)).body).toEqual(checksum);
        expect(
          (await http.call("GET", `/snapshots/${corrupt.id}`, 200)).body,
        ).toMatchObject({
          reason: "corrupt",
        });
        const cases: readonly [string, Manifest, string][] = [
          [
            "not a database",
            plant(snapshots, s1, "not a database", (file) =>
              writeFileSync(
                file,
                Buffer.from("this is not a sqlite file".repeat(40)),
              ),
            ),
            "Snapshot is not a valid SQLite database; choose another Snapshot",
          ],
          [
            "newer schema",
            plant(snapshots, s1, "newer schema", (file) =>
              edit(file, "PRAGMA user_version = 11"),
            ),
            "Snapshot uses a newer schema; upgrade Todo before restoring",
          ],
          [
            "manifest version",
            plant(snapshots, s1, "manifest version", undefined, {
              schema_version: 5,
            }),
            "Snapshot schema version does not match its manifest",
          ],
          [
            "damaged pages",
            plant(snapshots, s1, "damaged pages", (file) => {
              const data = readFileSync(file);
              for (let at = 8192; at < Math.min(data.length, 24576); at += 7)
                data[at] = (data[at] ?? 0) ^ 0x5a;
              writeFileSync(file, data);
            }),
            "Snapshot integrity_check failed",
          ],
        ];
        for (const [name, snapshot, message] of cases) {
          expect((await restore(snapshot, 422, true)).body, name).toEqual(
            invalid(message),
          );
          expect((await restore(snapshot, 422)).body, name).toEqual(
            invalid(message),
          );
        }
        const gone = plant(snapshots, s1, "missing file");
        rmSync(gone.path);
        expect((await restore(gone, 500)).body).toEqual(storage);
        expect(
          (await http.call("GET", `/snapshots/${gone.id}`, 200)).body,
        ).toMatchObject({
          reason: "missing file",
        });
        rmSync(join(snapshots, `${gone.id}.json`));
        expect((await http.call("GET", at("work"), 200)).body).toEqual(list);
        expect(
          sqlite(database)
            .query("SELECT public_generation FROM store_state")
            .get(),
        ).toEqual({
          public_generation: "initial",
        });
        // No refusal wrote a safety copy.
        const added = files().filter((name) => !before.includes(name));
        expect(
          added.every((name) =>
            [corrupt, ...cases.map(([, snapshot]) => snapshot)].some(({ id }) =>
              name.startsWith(id),
            ),
          ),
        ).toBe(true);
      });
    });

    it("refuses unsafe manifests, adopts a copy that has none, and cleans up a staging leftover", async () => {
      await snapshotFixture(async ({ http, snapshots }) => {
        const s1 = (
          await http.call("POST", "/snapshots", 200, {
            payload: { reason: "base" },
          })
        ).body as Manifest;
        const mismatch = plant(snapshots, s1, "id mismatch");
        writeFileSync(
          join(snapshots, `${mismatch.id}.json`),
          JSON.stringify({ ...mismatch, id: randomUUID() }),
        );
        const message = invalid("Snapshot manifest ID does not match");
        expect(
          (await http.call("GET", `/snapshots/${mismatch.id}`, 422)).body,
        ).toEqual(message);
        expect((await http.call("GET", "/snapshots", 422)).body).toEqual(
          message,
        );
        rmSync(join(snapshots, `${mismatch.id}.json`));
        const linked = plant(snapshots, s1, "linked");
        renameSync(
          join(snapshots, `${linked.id}.json`),
          join(snapshots, "moved.txt"),
        );
        symlinkSync(
          join(snapshots, "moved.txt"),
          join(snapshots, `${linked.id}.json`),
        );
        const regular = invalid("Snapshot must be a regular file");
        expect(
          (await http.call("GET", `/snapshots/${linked.id}`, 422)).body,
        ).toEqual(regular);
        expect((await http.call("GET", "/snapshots", 422)).body).toEqual(
          regular,
        );
        rmSync(join(snapshots, `${linked.id}.json`));
        const broken = plant(snapshots, s1, "bad json");
        writeFileSync(join(snapshots, `${broken.id}.json`), "{ not json");
        expect(
          (await http.call("GET", `/snapshots/${broken.id}`, 500)).body,
        ).toEqual(storage);
        rmSync(join(snapshots, `${broken.id}.json`));
        const orphan = plant(snapshots, s1, "no manifest");
        rmSync(join(snapshots, `${orphan.id}.json`));
        writeFileSync(join(snapshots, `${randomUUID()}.sqlite.tmp`), "x");
        writeFileSync(join(snapshots, `.restore-${randomUUID()}.sqlite`), "x");
        const listed = (await http.call("GET", "/snapshots", 200)).body as {
          snapshots: Manifest[];
        };
        expect(
          listed.snapshots.find(({ id }) => id === orphan.id),
        ).toMatchObject({
          reason: "interrupted Snapshot",
          sha256: orphan.sha256,
          size: orphan.size,
          task_counts: orphan.task_counts,
        });
        expect(
          readdirSync(snapshots).filter(
            (name) => name.endsWith(".tmp") || name.startsWith(".restore-"),
          ),
        ).toEqual([]);
      });
    });

    it("migrates a Snapshot of an older schema forward in scratch and restores it", async () => {
      await snapshotFixture(async ({ http, database, snapshots }) => {
        await http.write("POST", at("work"), { title: "older" });
        const s1 = (
          await http.call("POST", "/snapshots", 200, {
            payload: { reason: "base" },
          })
        ).body as Manifest;
        const older = plant(snapshots, s1, "schema 8", (file) =>
          edit(
            file,
            `DROP TABLE purged_tasks; DROP TABLE attachment_cleanup;
           DROP TRIGGER op_log_no_update;
           CREATE TRIGGER op_log_no_update BEFORE UPDATE ON op_log
             BEGIN SELECT RAISE(ABORT, 'op_log is append-only'); END;
           ALTER TABLE op_log DROP COLUMN actor_label;
           ALTER TABLE op_log DROP COLUMN actor_kind;
           PRAGMA user_version = 8;`,
          ),
        );
        expect(older.schema_version).toBe(8);
        const schema = schemaRows(database);
        const dry = (
          await http.call("POST", `/snapshots/${older.id}/restore`, 200, {
            payload: { dry_run: true },
          })
        ).body as Report;
        expect(dry.task_counts).toEqual([
          { profile: "play", name: "play", before: 0, after: 0 },
          { profile: "work", name: "work", before: 1, after: 1 },
        ]);
        expect(sha256Of(older.path)).toBe(older.sha256);
        await http.call("POST", `/snapshots/${older.id}/restore`, 200, {
          payload: { dry_run: false },
        });
        expect(schemaRows(database)).toEqual(schema);
        expect(sqlite(database).query("PRAGMA user_version").values()).toEqual([
          [10],
        ]);
        expect(sqlite(database).query("PRAGMA quick_check").values()).toEqual([
          ["ok"],
        ]);
        // The stored copy keeps its own schema.
        expect(
          (await http.call("GET", `/snapshots/${older.id}`, 200)).body,
        ).toMatchObject({
          schema_version: older.schema_version,
          sha256: older.sha256,
        });
      });
    });
  },
);

function sha256Of(path: string) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
