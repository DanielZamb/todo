import { statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  absent,
  binary,
  type Manifest,
  manifestFiles,
  plant,
  sha,
  snapshotFixture,
  sqlite,
} from "./fixtures/snapshot-http.ts";

const owner = {
  401: {
    _tag: "Unauthorized",
    message: "invalid_credential",
    exit_code: 3,
    exit_meaning: "not found or auth missing",
  },
  403: {
    _tag: "Forbidden",
    message: "owner_required",
    exit_code: 3,
    exit_meaning: "not found or auth missing",
  },
} as const;
const badParams = {
  _tag: "BadRequest",
  message: "Invalid request params; check the endpoint schema and retry.",
  exit_code: 2,
  exit_meaning: "validation or usage",
};
const badPayload = {
  ...badParams,
  message: badParams.message.replace("params", "payload"),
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
const notFound = {
  _tag: "NotFound",
  message: "Snapshot not found; run todo snapshot list",
  exit_code: 3,
  exit_meaning: "not found or auth missing",
};
const manifest = (value: unknown) => value as Manifest;

describe.skipIf(!binary)(
  "packaged Owner Snapshot routes",
  { timeout: 30_000 },
  () => {
    it("answers every route to the Owner only, and audits a refusal once per actor and minute", async () => {
      await snapshotFixture(async ({ http, database }) => {
        const first = manifest(
          (
            await http.call("POST", "/snapshots", 200, {
              payload: { reason: "first" },
            })
          ).body,
        );
        const writer = await http.token("writer", null, "read-write");
        const credentials: readonly [string, string | null][] = [
          ["none", null],
          ["garbage", `tok_${"0".repeat(64)}`],
          ["ill-formed", "not-a-credential"],
          ["token", writer.credential],
        ];
        const routes: readonly [string, string, object | undefined][] = [
          ["GET", "/snapshots", undefined],
          ["GET", `/snapshots/${first.id}`, undefined],
          ["POST", "/snapshots", { reason: "refused" }],
          ["POST", `/snapshots/${first.id}/restore`, { dry_run: true }],
          ["POST", "/snapshots/prune", { dry_run: true }],
        ];
        const before = sqlite(database)
          .query("SELECT count(*) AS n FROM op_log")
          .get() as { n: number };
        for (const [name, credential] of credentials)
          for (const [method, path, payload] of routes) {
            const { body } = await http.call(
              method,
              path,
              name === "token" ? 403 : 401,
              { authorization: credential, ...(payload && { payload }) },
            );
            expect(body, `${name} ${method} ${path}`).toEqual(
              owner[name === "token" ? 403 : 401],
            );
          }
        // 20 refused requests wrote two rows: the anonymous one, then the token's.
        const rows = sqlite(database)
          .query(
            `SELECT actor, profile, json_extract(event, '$.action') AS action,
                  json_extract(event, '$.detail') AS detail
           FROM op_log WHERE outcome = 'rejected'
             AND json_extract(event, '$.kind') = 'AuthAttemptRejected'
           ORDER BY seq`,
          )
          .all();
        expect(rows).toEqual([
          {
            actor: "anonymous",
            profile: null,
            action: "authenticate",
            detail: "invalid_credential",
          },
          {
            actor: writer.id,
            profile: null,
            action: "authenticate",
            detail: "owner_required",
          },
        ]);
        const after = sqlite(database)
          .query("SELECT count(*) AS n FROM op_log")
          .get() as { n: number };
        expect(after.n - before.n).toBe(2);
        expect(manifestFiles(join(database, "..", "snapshots"))).toHaveLength(
          2,
        );
        // Decoding comes first: a bad id or body is a 400 even without a credential.
        for (const authorization of [null, writer.credential]) {
          expect(
            (
              await http.call("GET", "/snapshots/not-an-id", 400, {
                authorization,
              })
            ).body,
          ).toEqual(badParams);
          expect(
            (
              await http.call("POST", "/snapshots", 400, {
                authorization,
                payload: {},
              })
            ).body,
          ).toEqual(badPayload);
        }
      });
    });

    it("validates ids, bodies and reasons as candidate 15 does", async () => {
      await snapshotFixture(async ({ http }) => {
        const created = manifest(
          (
            await http.call("POST", "/snapshots", 200, {
              payload: { reason: "valid" },
            })
          ).body,
        );
        const post = (payload: unknown, status: number, body: unknown) =>
          http
            .call("POST", "/snapshots", status, { payload })
            .then((reply) => expect(reply.body).toEqual(body));
        await post({}, 400, badPayload);
        await post({ reason: "" }, 400, badPayload);
        await post({ reason: 5 }, 400, badPayload);
        await post({ reason: null }, 400, badPayload);
        await post([], 400, badPayload);
        await post(
          { reason: "   " },
          422,
          invalid("Snapshot reason must contain 1 to 500 characters"),
        );
        await post(
          { reason: "r".repeat(501) },
          422,
          invalid("Snapshot reason must contain 1 to 500 characters"),
        );
        await post({ reason: "r".repeat(1001) }, 400, badPayload);
        expect(
          manifest(
            (
              await http.call("POST", "/snapshots", 200, {
                payload: { reason: "r".repeat(500), extra: 1 },
              })
            ).body,
          ).reason,
        ).toBe("r".repeat(500));
        expect(
          manifest(
            (
              await http.call("POST", "/snapshots", 200, {
                payload: { reason: "mé中😀\nline" },
              })
            ).body,
          ).reason,
        ).toBe("mé中😀\nline");
        expect((await http.call("POST", "/snapshots", 400)).body).toEqual(
          badPayload,
        );
        expect(
          (
            await http.call("POST", "/snapshots", 415, {
              headers: { "content-type": "text/plain" },
              payload: { reason: "x" },
            })
          ).body,
        ).toMatchObject({ code: "unsupported_media_type", exit_code: 2 });
        for (const id of [
          "not-an-id",
          created.id.toUpperCase(),
          created.id.slice(0, 35),
          `${created.id}a`,
          "..%2F..%2Fetc",
        ]) {
          expect(
            (await http.call("GET", `/snapshots/${id}`, 400)).body,
          ).toEqual(badParams);
          expect(
            (
              await http.call("POST", `/snapshots/${id}/restore`, 400, {
                payload: { dry_run: true },
              })
            ).body,
          ).toEqual(badParams);
        }
        for (const id of [absent, "-".repeat(36), "a".repeat(36)]) {
          expect(
            (await http.call("GET", `/snapshots/${id}`, 404)).body,
          ).toEqual(notFound);
          expect(
            (
              await http.call("POST", `/snapshots/${id}/restore`, 404, {
                payload: { dry_run: false },
              })
            ).body,
          ).toEqual(notFound);
        }
        for (const payload of [{}, { dry_run: "true" }, { dry_run: null }]) {
          expect(
            (
              await http.call("POST", `/snapshots/${created.id}/restore`, 400, {
                payload,
              })
            ).body,
          ).toEqual(badPayload);
          expect(
            (await http.call("POST", "/snapshots/prune", 400, { payload }))
              .body,
          ).toEqual(badPayload);
        }
        expect((await http.call("GET", "/snapshots/prune", 400)).body).toEqual(
          badParams,
        );
        for (const [method, path] of [
          ["DELETE", `/snapshots/${created.id}`],
          ["PUT", "/snapshots"],
          ["GET", `/snapshots/${created.id}/restore`],
        ] as const)
          await http.call(method, path, 404);
        expect(
          (await http.call("GET", "/snapshots?x=1", 400)).body,
        ).toMatchObject({ code: "invalid_query" });
      });
    });

    it("creates, lists and shows a Snapshot whose manifest describes its file", async () => {
      await snapshotFixture(async ({ http, database, snapshots }) => {
        const listed = (await http.call("GET", "/snapshots", 200)).body as {
          snapshots: Manifest[];
          last_snapshot_at: string;
        };
        // The daily Snapshot waits for the first init, and holds the Profile it made.
        expect(
          listed.snapshots.map(({ reason, task_counts }) => [
            reason,
            task_counts,
          ]),
        ).toEqual([["daily", [{ profile: "work", name: "work", count: 0 }]]]);
        expect(statSync(snapshots).mode & 0o777).toBe(0o700);
        for (const title of ["one", "two"])
          await http.write("POST", "/profiles/work/tasks", { title });
        const created = manifest(
          (
            await http.call("POST", "/snapshots", 200, {
              payload: { reason: "m64 first" },
            })
          ).body,
        );
        expect(Object.keys(created)).toEqual([
          "id",
          "created_at",
          "schema_version",
          "seq",
          "size",
          "reason",
          "sha256",
          "path",
          "task_counts",
        ]);
        expect(created).toMatchObject({
          schema_version: 10,
          reason: "m64 first",
          path: join(snapshots, `${created.id}.sqlite`),
          task_counts: [
            { profile: "play", name: "play", count: 0 },
            { profile: "work", name: "work", count: 2 },
          ],
        });
        expect(created.sha256).toBe(sha(created.path));
        expect(created.size).toBe(statSync(created.path).size);
        expect(statSync(created.path).mode & 0o777).toBe(0o600);
        expect(
          statSync(join(snapshots, `${created.id}.json`)).mode & 0o777,
        ).toBe(0o600);
        const rows = sqlite(database)
          .query("SELECT max(seq) AS seq FROM op_log")
          .get() as { seq: number };
        expect(created.seq).toBe(rows.seq);
        expect(
          (await http.call("GET", `/snapshots/${created.id}`, 200)).body,
        ).toEqual(created);
        const again = (await http.call("GET", "/snapshots", 200)).body as {
          snapshots: Manifest[];
          last_snapshot_at: string;
        };
        expect(again.snapshots.map(({ reason }) => reason)).toEqual([
          "m64 first",
          "daily",
        ]);
        expect(again.snapshots[0]).toEqual(created);
        expect(again.last_snapshot_at).toBe(created.created_at);
      });
    });

    it("prunes by the retention policy, newest first, and always keeps the newest", async () => {
      await snapshotFixture(async ({ http, snapshots }) => {
        const seed = manifest(
          (
            await http.call("POST", "/snapshots", 200, {
              payload: { reason: "seed" },
            })
          ).body,
        );
        const now = Date.now();
        const day = 86_400_000;
        const rows: readonly [string, number][] = [
          ["manual", 0.1],
          ["daily", 1],
          ["daily", 2],
          ["daily", 3],
          ["daily", 4],
          ["daily", 5],
          ["daily", 6],
          ["daily", 7],
          ["daily", 8],
          ["daily", 9],
          ["pre-restore", 10],
          ["daily", 20],
          ["before import m.json", 29],
          ["before Profile delete work", 31],
          ["pre-purge", 45],
          ["daily", 100],
        ];
        const planted = rows.map(([reason, age]) =>
          plant(snapshots, seed, reason, undefined, {
            created_at: new Date(now - age * day).toISOString(),
          }),
        );
        const list = async () =>
          (
            (await http.call("GET", "/snapshots", 200)).body as {
              snapshots: Manifest[];
            }
          ).snapshots;
        const before = await list();
        const dry = (
          await http.call("POST", "/snapshots/prune", 200, {
            payload: { dry_run: true },
          })
        ).body as {
          dry_run: boolean;
          removed: Manifest[];
          retained: number;
        };
        expect(dry.dry_run).toBe(true);
        expect(dry.removed.length + dry.retained).toBe(before.length);
        expect(await list()).toEqual(before);
        writeFileSync(
          join(snapshots, "retention.json"),
          '{"daily":2,"weekly":1,"pre_change_days":5}',
        );
        const planned = (
          await http.call("POST", "/snapshots/prune", 200, {
            payload: { dry_run: true },
          })
        ).body as typeof dry;
        const applied = (
          await http.call("POST", "/snapshots/prune", 200, {
            payload: { dry_run: false },
          })
        ).body as typeof dry;
        expect(applied.removed.map(({ id }) => id)).toEqual(
          planned.removed.map(({ id }) => id),
        );
        const kept = await list();
        expect(kept).toHaveLength(applied.retained);
        expect(kept[0]?.id).toBe(before[0]?.id);
        for (const gone of applied.removed)
          expect(kept.some(({ id }) => id === gone.id)).toBe(false);
        expect(planted.length).toBe(16);
        expect(
          (
            await http.call("POST", "/snapshots/prune", 200, {
              payload: { dry_run: false },
            })
          ).body,
        ).toEqual({ dry_run: false, removed: [], retained: kept.length });
        for (const content of [
          '{"daily":-1,"weekly":1,"pre_change_days":1}',
          '{"daily":1}',
          "nope",
          '{"daily":1.5,"weekly":1,"pre_change_days":1}',
        ]) {
          writeFileSync(join(snapshots, "retention.json"), content);
          expect(
            (
              await http.call("POST", "/snapshots/prune", 500, {
                payload: { dry_run: true },
              })
            ).body,
          ).toEqual(storage);
        }
        writeFileSync(
          join(snapshots, "retention.json"),
          '{"daily":0,"weekly":0,"pre_change_days":0,"extra":1}',
        );
        const lone = (
          await http.call("POST", "/snapshots/prune", 200, {
            payload: { dry_run: false },
          })
        ).body as typeof dry;
        expect(lone.retained).toBe(1);
        expect((await list())[0]?.id).toBe(before[0]?.id);
      });
    });
  },
);
