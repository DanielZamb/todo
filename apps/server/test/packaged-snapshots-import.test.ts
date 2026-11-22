import { describe, expect, it } from "@effect/vitest";
import {
  binary,
  type Http,
  type Manifest,
  snapshotFixture,
  sqlite,
} from "./fixtures/snapshot-http.ts";

const ghost = "/profiles/never-present";
const refused = {
  _tag: "InternalError",
  message: "Storage operation failed",
  exit_code: 1,
  exit_meaning: "runtime failure",
};
const candidate = {
  external_id: "reviewed",
  task_id: "missing-task",
  from_version: 1,
};

// Candidate 15 and the rewrite gave the same facts for every step below
// (stock-c15/c15-import-facts.json against stock-rewrite/rewrite-import-facts.json).
describe.skipIf(!binary)(
  "packaged Snapshots of refused and empty Imports",
  { timeout: 30_000 },
  () => {
    const list = async (http: Http) =>
      (
        (await http.call("GET", "/snapshots", 200)).body as {
          snapshots: Manifest[];
        }
      ).snapshots;
    const newer = (after: Manifest[], before: Manifest[]) =>
      after.filter(({ id }) => !before.some((known) => known.id === id));

    it("lists and shows the Snapshot an Import took before it was refused, at the admitted cut", async () => {
      await snapshotFixture(async ({ http, database }) => {
        for (const title of ["one", "two"])
          await http.write("POST", "/profiles/work/tasks", { title });
        const cut = (
          sqlite(database)
            .query("SELECT max(seq) AS seq FROM op_log")
            .get() as { seq: number }
        ).seq;
        const position = (await http.call("GET", "/profiles/work/catalog", 200))
          .body as { position: unknown };
        const before = await list(http);
        expect(before.map(({ reason }) => reason)).toEqual(["daily"]);
        const items = [{ external_id: "x1", title: "valid new" }];

        const preview = await http.call("POST", `${ghost}/import`, 500, {
          payload: { items, dry_run: true },
        });
        expect(preview.body).toEqual(refused);
        expect(await list(http)).toEqual(before);
        const apply = await http.call("POST", `${ghost}/import`, 500, {
          payload: { items, dry_run: false },
        });
        expect(apply.content).toBe(preview.content);
        const after = await list(http);
        const [taken, ...others] = newer(after, before);
        expect(others).toEqual([]);
        expect(taken).toMatchObject({
          reason: "before import request",
          seq: cut,
          task_counts: [
            { profile: "play", name: "play", count: 0 },
            { profile: "work", name: "work", count: 2 },
          ],
        });
        expect(
          (await http.call("GET", `/snapshots/${taken?.id}`, 200)).body,
        ).toEqual(taken);
        // The absent Profile has no Task or History row, and nothing moved the position.
        const db = sqlite(database);
        expect(
          db
            .query(
              "SELECT count(*) AS n FROM op_log WHERE profile = 'never-present'",
            )
            .get(),
        ).toEqual({ n: 0 });
        expect(
          db
            .query(
              "SELECT count(*) AS n FROM tasks WHERE profile_id = 'never-present'",
            )
            .get(),
        ).toEqual({ n: 0 });
        expect(
          (await http.call("GET", "/profiles/work/catalog", 200)).body,
        ).toMatchObject({ position: position.position });
        expect(
          (
            db.query("SELECT max(seq) AS seq FROM op_log").get() as {
              seq: number;
            }
          ).seq,
        ).toBe(cut);
      });
    });

    it("takes a Snapshot for every apply, even an empty one, and none for a preview", async () => {
      await snapshotFixture(async ({ http, database }) => {
        await http.write("POST", "/profiles/work/tasks", { title: "one" });
        const cut = (
          sqlite(database)
            .query("SELECT max(seq) AS seq FROM op_log")
            .get() as { seq: number }
        ).seq;
        const before = await list(http);
        const preview = await http.call("POST", `${ghost}/import`, 200, {
          payload: { items: [], dry_run: true },
        });
        expect(preview.body).toMatchObject({ dry_run: true, items: [] });
        expect(await list(http)).toEqual(before);
        for (const attempt of [1, 2])
          expect(
            (
              await http.call("POST", `${ghost}/import`, 200, {
                payload: { items: [], dry_run: false },
              })
            ).body,
            `empty apply ${attempt}`,
          ).toMatchObject({ dry_run: false, items: [] });
        const empties = newer(await list(http), before);
        // Two applies at the same cut: distinct ids, the same sequence.
        expect(empties.map(({ reason, seq }) => [reason, seq])).toEqual([
          ["before import request", cut],
          ["before import request", cut],
        ]);
        expect(new Set(empties.map(({ id }) => id)).size).toBe(2);
      });
    });

    it("counts a reviewed cancellation as work only with close_missing, and a refused batch edit takes no Snapshot", async () => {
      await snapshotFixture(async ({ http, database }) => {
        await http.write("POST", "/profiles/work/tasks", { title: "one" });
        const cut = (
          sqlite(database)
            .query("SELECT max(seq) AS seq FROM op_log")
            .get() as { seq: number }
        ).seq;
        const base = await list(http);
        // Candidates without close_missing are not work: an empty apply that still takes its Snapshot.
        await http.call("POST", `${ghost}/import`, 200, {
          payload: {
            items: [],
            close_missing_candidates: [candidate],
            dry_run: false,
          },
        });
        const afterOnly = await list(http);
        expect(afterOnly).toHaveLength(base.length + 1);
        const request = {
          items: [],
          close_missing: true,
          close_missing_candidates: [candidate],
        };
        expect(
          (
            await http.call("POST", `${ghost}/import`, 500, {
              payload: { ...request, dry_run: true },
            })
          ).body,
        ).toEqual(refused);
        expect(await list(http)).toEqual(afterOnly);
        expect(
          (
            await http.call("POST", `${ghost}/import`, 500, {
              payload: { ...request, dry_run: false },
            })
          ).body,
        ).toEqual(refused);
        const afterApply = await list(http);
        expect(
          newer(afterApply, afterOnly).map(({ reason, seq }) => [reason, seq]),
        ).toEqual([["before import request", cut]]);
        const batch = {
          items: [{ task_id: "missing-task", from_version: 1 }],
          changes: { title: "x" },
        };
        for (const dry_run of [true, false])
          expect(
            (
              await http.call("POST", `${ghost}/batch-edit`, 500, {
                payload: { ...batch, dry_run },
              })
            ).body,
          ).toEqual(refused);
        expect(await list(http)).toEqual(afterApply);
        expect(
          (
            sqlite(database)
              .query("SELECT max(seq) AS seq FROM op_log")
              .get() as { seq: number }
          ).seq,
        ).toBe(cut);
      });
    });
  },
);
