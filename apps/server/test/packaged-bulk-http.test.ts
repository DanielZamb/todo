import { randomBytes } from "node:crypto";
import { readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { BatchEditReport, GraphReport, ImportReport } from "@todo/contract";
import { Schema } from "effect";
import { withCleanup } from "../../../harness/src/cleanup-error.mjs";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import {
  bootstrap,
  patch,
  streamReader,
  streamRequest,
} from "./fixtures/feed-wire.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const profile = "/profiles/default";
const batch = `${profile}/batch-edit`;
const ingest = `${profile}/import`;
const catalog =
  profile +
  "/catalog?view=overdue&tasks=matching&now=2026-11-21T15%3A00%3A00.000Z&time_zone=UTC";
const link = { kind: "link", url: "https://example.invalid/import" };
const strict = { onExcessProperty: "error" } as const;
const editReport = Schema.decodeUnknownSync(BatchEditReport, strict);
const importReport = Schema.decodeUnknownSync(ImportReport, strict);
const graphReport = Schema.decodeUnknownSync(GraphReport, strict);

async function stock(
  run: (input: {
    http: ReturnType<typeof caller>;
    root: string;
    port: number;
    credential: string;
  }) => Promise<void>,
) {
  const scratch = createScratchDirectory("todo-m62-http-");
  const db = join(scratch.path, "todo.db");
  const server = launchServer(binary, scratch.path, { TODO_DB: db });
  await withCleanup(
    async () => {
      const { port, engine } = await server.ready;
      expect(engine.version).toBe("3.54.1");
      const http = caller(port);
      const passphrase = randomBytes(24).toString("hex");
      await provision(`${db}.sock`, {
        kind: "init",
        profile: "default",
        passphrase,
      });
      const credential = await http.login(passphrase);
      await run({ http, root: scratch.path, port, credential });
    },
    () => server.stop(),
    () => scratch.remove(),
  );
}

describe.skipIf(!binary)("packaged batch-edit and Import HTTP", () => {
  it("previews and applies an ordered mixed batch with per-Task Versions and one Patch", async () => {
    await stock(async ({ http, port, credential }) => {
      const first = await http.write("POST", `${profile}/tasks`, {
        title: "First",
      });
      const second = await http.write("POST", `${profile}/tasks`, {
        title: "Second",
      });
      const stale = { task_id: second.id, from_version: 1 };
      await http.call("POST", batch, 200, {
        payload: { items: [stale], changes: { energy: 3 } },
      });
      const items = [
        { task_id: first.id, from_version: 1 },
        stale,
        { task_id: "m62-missing", from_version: 7 },
      ];
      const changes = { priority: "P2" };
      const history = (id: string) =>
        http.call("GET", `${profile}/tasks/${id}/history`, 200);
      const before = await history(second.id);
      const stream = streamReader(
        await fetch(
          streamRequest(
            `http://127.0.0.1:${port}${profile}/patches`,
            credential,
          ),
        ),
      );
      await withCleanup(
        async () => {
          const initial = (await bootstrap(stream)).value;
          const preview = editReport(
            (
              await http.call("POST", batch, 200, {
                payload: { items, changes, dry_run: true },
              })
            ).body,
          );
          expect(
            preview.items.map((row) => [
              row.outcome,
              row.from_version,
              row.current_version,
            ]),
          ).toEqual([
            ["updated", 1, 1],
            ["rejected", 1, 2],
            ["rejected", 7, null],
          ]);
          expect(preview).not.toHaveProperty("operation_position");
          expect((await history(second.id)).content).toBe(before.content);
          const apply = editReport(
            (
              await http.call("POST", batch, 200, {
                payload: { items, changes },
              })
            ).body,
          );
          expect(
            apply.items.map((row) =>
              row.outcome === "rejected"
                ? [
                    row.error.code,
                    row.error.generated_at === apply.generated_at,
                    row.current_version,
                  ]
                : [row.outcome, row.current_version],
            ),
          ).toEqual([
            ["updated", 2],
            ["occ_conflict", true, 2],
            ["not_found", true, null],
          ]);
          expect(apply.totals).toEqual({ updated: 1, rejected: 2 });
          expect(apply.operation_position).toEqual({
            generation: "initial",
            seq: 6,
          });
          const posted = await patch(stream);
          expect(posted.predecessor).toEqual(initial.cursor);
          expect(posted.through).toEqual({ generation: "initial", seq: 6 });
          expect((await http.call("GET", catalog, 200)).body).toMatchObject({
            position: { generation: "initial", seq: 8 },
            tasks: [],
          });
        },
        () => stream.cancel(),
      );
    });
  });

  it("orders related Import mutations, adopts a Task, and applies reviewed cancellations with CAS", async () => {
    await stock(async ({ http, root }) => {
      const adopted = await http.write("POST", `${profile}/tasks`, {
        title: "Adopt",
      });
      const close = await http.write("POST", `${profile}/tasks`, {
        title: "Cancel",
        external_id: "closing",
      });
      const stale = await http.write("POST", `${profile}/tasks`, {
        title: "Stale",
        external_id: "stale",
      });
      const items = [
        {
          external_id: "child",
          title: "Child",
          depends_on: ["blocker"],
          attachments: [link],
        },
        { external_id: "adopt", task_id: adopted.id, from_version: 1 },
        { external_id: "bad", title: "Bad", extra: true },
        { external_id: "blocker", title: "Blocker" },
        {
          external_id: "atomic",
          priority: "P1",
          title: "Atomic",
          status: "done",
          depends_on: ["blocker"],
        },
      ];
      const preview = importReport(
        (
          await http.call("POST", ingest, 200, {
            payload: { items, close_missing: true, dry_run: true },
          })
        ).body,
      );
      expect(
        preview.items.map((row) => [
          row.external_id,
          row.outcome,
          row.task_id,
          row.changed_fields,
        ]),
      ).toEqual([
        [
          "child",
          "created",
          null,
          ["title", "external_id", "attachments", "depends_on"],
        ],
        ["adopt", "updated", adopted.id, ["external_id"]],
        ["bad", "rejected", null, []],
        ["blocker", "created", null, ["title", "external_id"]],
        ["atomic", "rejected", null, []],
      ]);
      expect(preview).not.toHaveProperty("operation_position");
      // Only the daily Snapshot, taken at init, is there: a preview adds none.
      expect(readdirSync(join(root, "snapshots"))).toHaveLength(2);
      const applied = importReport(
        (
          await http.call("POST", ingest, 200, {
            payload: { items, close_missing: true },
          })
        ).body,
      );
      expect(applied.totals).toEqual({
        created: 2,
        updated: 1,
        unchanged: 0,
        rejected: 2,
      });
      const child = applied.items[0]?.task_id;
      const blocker = applied.items[3]?.task_id;
      if (!child || !blocker) throw new Error("Missing created IDs");
      const childPath = `${profile}/tasks/${child}`;
      expect((await http.call("GET", childPath, 200)).body).toMatchObject({
        id: child,
        version: 1,
        depends_on: [blocker],
        attachments: [link],
      });
      expect(
        (await http.call("GET", `${childPath}/history`, 200)).body,
      ).toMatchObject([
        {
          seq: 9,
          from_version: null,
          to_version: 1,
          event: { kind: "TaskCreated", entity_version: 2 },
        },
      ]);
      expect(applied.operation_position).toEqual({
        generation: "initial",
        seq: 9,
      });
      const keep = ["child", "adopt", "blocker"].map((external_id) => ({
        external_id,
      }));
      const reviewed = [];
      for (const [exclude, id] of [
        ["stale", close.id],
        ["closing", stale.id],
      ] as const) {
        const discovery = importReport(
          (
            await http.call("POST", ingest, 200, {
              payload: {
                items: [...keep, { external_id: exclude }],
                close_missing: true,
                dry_run: true,
              },
            })
          ).body,
        );
        const matching = discovery.items[4];
        expect(matching).toMatchObject({
          task_id: id,
          from_version: 1,
          outcome: "updated",
          changed_fields: ["status"],
        });
        if (!matching) throw new Error("No reviewed cancellation");
        const { external_id, task_id, from_version } = matching;
        reviewed.push({ external_id, task_id, from_version });
      }
      await http.call("POST", batch, 200, {
        payload: {
          items: [{ task_id: stale.id, from_version: 1 }],
          changes: { energy: 2 },
        },
      });
      const final = importReport(
        (
          await http.call("POST", ingest, 200, {
            payload: {
              items: keep,
              close_missing: true,
              close_missing_candidates: reviewed,
            },
          })
        ).body,
      );
      expect(final.operation_position).toEqual({
        generation: "initial",
        seq: 12,
      });
      expect(final.items.slice(3)).toEqual([
        {
          external_id: "closing",
          task_id: close.id,
          from_version: 1,
          outcome: "updated",
          changed_fields: ["status"],
        },
        {
          external_id: "stale",
          task_id: stale.id,
          from_version: 1,
          outcome: "rejected",
          changed_fields: ["status"],
          error: {
            exit_code: 4,
            exit_meaning: "Conflict",
            code: "occ_conflict",
            message: "Cancellation rejected. Preview again.",
            details: { current_version: 2 },
          },
        },
      ]);
      expect(readdirSync(join(root, "snapshots"))).toHaveLength(6);
    });
  });

  it.each(["shared", "distinct"] as const)(
    "reports the ordered planned blockers for %s adoption targets",
    async (targets) => {
      await stock(async ({ http }) => {
        const first = await http.write("POST", `${profile}/tasks`, {
          title: "Ordinary blocker",
        });
        const second =
          targets === "shared"
            ? first
            : await http.write("POST", `${profile}/tasks`, {
                title: "Ordinary blocker",
              });
        const [alpha, beta] = [first, second].sort((a, b) =>
          a.id.localeCompare(b.id),
        );
        if (!alpha || !beta) throw new Error("Missing adoption targets");
        const items = [
          { external_id: "alpha", task_id: alpha.id, from_version: 1 },
          { external_id: "beta", task_id: beta.id, from_version: 1 },
          {
            external_id: "gamma",
            title: "Done",
            status: "done",
            depends_on: ["alpha", "beta"],
          },
        ];
        for (const dry_run of [true, false]) {
          const report = importReport(
            (
              await http.call("POST", ingest, 200, {
                payload: { items, dry_run },
              })
            ).body,
          );
          expect(
            report.items.map((row) => [row.external_id, row.outcome]),
          ).toEqual([
            ["alpha", "updated"],
            ["beta", targets === "shared" ? "rejected" : "updated"],
            ["gamma", "rejected"],
          ]);
          if (targets === "shared") {
            expect(report.items[1]).toMatchObject({
              error: { code: "occ_conflict", details: { current_version: 2 } },
            });
          }
          const gamma = report.items[2];
          const witness =
            gamma?.outcome === "rejected"
              ? gamma.error.details?.dependency_error
              : undefined;
          expect(witness?.code).toBe("blocked");
          if (witness?.code !== "blocked") throw new Error("Missing blockers");
          expect(witness.details.blockers).toMatchObject(
            [alpha, beta].map(({ id, created_at, updated_at }) => ({
              id,
              created_at,
              updated_at,
              version: 1,
            })),
          );
          if (targets === "shared") {
            expect(witness.details.blockers[0]).toEqual(
              witness.details.blockers[1],
            );
          }
          await http.call(
            "GET",
            `${profile}/tasks/${witness.details.task_id}`,
            404,
          );
          const alphaShow = (
            await http.call("GET", `${profile}/tasks/${alpha.id}`, 200)
          ).body;
          expect(alphaShow).toMatchObject({ version: dry_run ? 1 : 2 });
          if (dry_run) expect(alphaShow).not.toHaveProperty("external_id");
          else expect(alphaShow).toHaveProperty("external_id", "alpha");
          if (targets === "distinct") {
            const betaShow = (
              await http.call("GET", `${profile}/tasks/${beta.id}`, 200)
            ).body;
            expect(betaShow).toMatchObject({ version: dry_run ? 1 : 2 });
            if (dry_run) expect(betaShow).not.toHaveProperty("external_id");
            else expect(betaShow).toHaveProperty("external_id", "beta");
          }
          expect(report.operation_position).toEqual(
            dry_run
              ? undefined
              : { generation: "initial", seq: targets === "shared" ? 4 : 6 },
          );
        }
      });
    },
  );

  it("checks each adoption row against the final proposed incidence before committing", async () => {
    await stock(async ({ http }) => {
      const target = await http.write("POST", `${profile}/tasks`, {
        title: "Ordinary D",
      });
      const targetPath = `${profile}/tasks/${target.id}`;
      const blockers = [];
      for (let index = 1; index <= 14; index++) {
        blockers.push(
          await http.write("POST", `${profile}/tasks`, {
            title: `B${index}`,
            external_id: `b${index}`,
          }),
        );
      }
      const beta = blockers.slice(0, 13);
      const b14 = blockers[13];
      if (!b14) throw new Error("Missing final blocker");
      const items = [
        {
          external_id: "alpha",
          task_id: target.id,
          from_version: 1,
          depends_on: [b14.external_id],
        },
        {
          external_id: "beta",
          task_id: target.id,
          from_version: 1,
          depends_on: beta.map((task) => task.external_id),
        },
      ];
      const betaIds = beta.map((task) => task.id).sort();
      for (const dry_run of [true, false]) {
        const report = importReport(
          (
            await http.call("POST", ingest, 200, {
              payload: { items, dry_run },
            })
          ).body,
        );
        expect(report.items).toMatchObject([
          {
            external_id: "alpha",
            task_id: target.id,
            from_version: 1,
            outcome: "rejected",
            changed_fields: [],
            error: {
              code: "too_many_dependencies",
              details: {
                current_version: 1,
                dependency_error: {
                  code: "too_many_dependencies",
                  details: { dependent_id: target.id, count: 14, limit: 13 },
                },
              },
            },
          },
          {
            external_id: "beta",
            task_id: target.id,
            from_version: 1,
            outcome: "updated",
            changed_fields: ["external_id", "depends_on"],
          },
        ]);
        const show = (await http.call("GET", targetPath, 200)).body;
        expect(show).toMatchObject({ version: dry_run ? 1 : 15 });
        if (dry_run) {
          expect(show).not.toHaveProperty("external_id");
          expect(show).not.toHaveProperty("depends_on");
        } else {
          expect(show).toMatchObject({
            external_id: "beta",
            depends_on: betaIds,
          });
        }
        const graph = graphReport(
          (await http.call("GET", `${targetPath}/graph`, 200)).body,
        );
        expect([...graph.ancestors].sort()).toEqual(dry_run ? [] : betaIds);
        expect(report.operation_position).toEqual(
          dry_run ? undefined : { generation: "initial", seq: 32 },
        );
      }
    });
  });

  it("classifies admitted absence and stops apply on a real Snapshot failure", async () => {
    await stock(async ({ http, root }) => {
      const candidate = {
        external_id: "reviewed",
        task_id: "missing",
        from_version: 1,
      };
      const inputs = [
        { items: [], status: 200 },
        { items: [], close_missing: true, status: 200 },
        { items: [], close_missing_candidates: [candidate], status: 200 },
        {
          items: [],
          close_missing: true,
          close_missing_candidates: [candidate],
          status: 500,
        },
        { items: [{ external_id: "new", title: "New" }], status: 500 },
      ];
      const path = join(root, "snapshots");
      for (const dry_run of [true, false])
        for (const { status, ...payload } of inputs)
          await http.call("POST", "/profiles/never-present/import", status, {
            payload: { ...payload, dry_run },
          });
      // M8-4-PLAT-04 (decision:L3-2026-11-25-m84-platform-q1-q2, Option 4A):
      // absent-profile and empty imports never pin pre-import Snapshots; only
      // the initial daily Snapshot (.sqlite + .json) exists.
      expect(readdirSync(path)).toHaveLength(2);
      const first = await http.write("POST", `${profile}/tasks`, {
        title: "Before",
        external_id: "fixed",
      });
      const before = await http.call(
        "GET",
        `${profile}/tasks/${first.id}/history`,
        200,
      );
      const displaced = `${path}-kept`;
      const { renameSync } = await import("node:fs");
      renameSync(path, displaced);
      writeFileSync(path, "intentional path obstruction", {
        flag: "wx",
        mode: 0o600,
      });
      await withCleanup(
        async () => {
          await http.call("POST", ingest, 500, {
            payload: {
              items: [
                { external_id: "fixed", title: "After", from_version: 1 },
              ],
            },
          });
          expect(
            (
              await http.call(
                "GET",
                `${profile}/tasks/${first.id}/history`,
                200,
              )
            ).content,
          ).toBe(before.content);
          expect(
            (await http.call("GET", `${profile}/tasks/${first.id}`, 200)).body,
          ).toMatchObject({ title: "Before", version: 1 });
        },
        () => unlinkSync(path),
        () => renameSync(displaced, path),
      );
    });
  });
});
