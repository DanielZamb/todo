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

// M8-4-PLAT-04 (decision:L3-2026-11-25-m84-platform-q1-q2, Option 4A):
// Approved difference from Candidate 15: absent-profile and empty-work imports
// never create 30-day-retained Owner Snapshots; only live-profile imports with
// committed work create a pre-import Snapshot.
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

    it("skips Snapshots on refused absent-profile Imports and takes one at the admitted cut for live work", async () => {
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
        const absentApply = await http.call("POST", `${ghost}/import`, 500, {
          payload: { items, dry_run: false },
        });
        expect(absentApply.content).toBe(preview.content);
        expect(await list(http)).toEqual(before);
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

        // Live-profile apply with work takes its pre-import Snapshot at the admitted cut.
        await http.call("POST", "/profiles/work/import", 200, {
          payload: { items, dry_run: false },
        });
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
      });
    });

    it("takes zero Snapshots for empty Imports, preview or apply", async () => {
      await snapshotFixture(async ({ http }) => {
        await http.write("POST", "/profiles/work/tasks", { title: "one" });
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
            `empty absent apply ${attempt}`,
          ).toMatchObject({ dry_run: false, items: [] });
        for (const dry_run of [true, false])
          expect(
            (
              await http.call("POST", "/profiles/work/import", 200, {
                payload: { items: [], dry_run },
              })
            ).body,
          ).toMatchObject({ dry_run, items: [] });
        expect(newer(await list(http), before)).toEqual([]);
      });
    });

    it("takes zero Snapshots for absent-profile reviewed cancellations or refused batch edits", async () => {
      await snapshotFixture(async ({ http, database }) => {
        await http.write("POST", "/profiles/work/tasks", { title: "one" });
        const cut = (
          sqlite(database)
            .query("SELECT max(seq) AS seq FROM op_log")
            .get() as { seq: number }
        ).seq;
        const base = await list(http);
        await http.call("POST", `${ghost}/import`, 200, {
          payload: {
            items: [],
            close_missing_candidates: [candidate],
            dry_run: false,
          },
        });
        expect(await list(http)).toEqual(base);
        const request = {
          items: [],
          close_missing: true,
          close_missing_candidates: [candidate],
        };
        for (const dry_run of [true, false])
          expect(
            (
              await http.call("POST", `${ghost}/import`, 500, {
                payload: { ...request, dry_run },
              })
            ).body,
          ).toEqual(refused);
        expect(await list(http)).toEqual(base);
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
        expect(await list(http)).toEqual(base);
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
