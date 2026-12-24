import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const seedBinary = process.env.TODO_M55_DEPENDENCIES_SEED ?? "";
const serverBinary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const cliBinary = process.env.TODO_CLI_TEST_BINARY ?? "";

const baselineTimestamp = "2026-11-20T12:00:00.000Z";
const expectedTasks = [
  {
    id: "10000000-0000-4000-8000-000000000001",
    profile_id: "default",
    title: "Blocker-late",
    priority: "P4",
    energy: 2,
  },
  {
    id: "20000000-0000-4000-8000-000000000002",
    profile_id: "default",
    title: "Blocker-early",
    priority: "P2",
    energy: 1,
  },
  {
    id: "30000000-0000-4000-8000-000000000003",
    profile_id: "default",
    title: "Sink",
    priority: "P1",
    energy: 3,
  },
  {
    id: "40000000-0000-4000-8000-000000000004",
    profile_id: "default",
    title: "Isolated",
    priority: "P4",
    energy: null,
  },
  {
    id: "50000000-0000-4000-8000-000000000005",
    profile_id: "foreign",
    title: "Foreign",
    priority: "P4",
    energy: null,
  },
  {
    id: "60000000-0000-4000-8000-000000000006",
    profile_id: "default",
    title: "Hidden",
    priority: "P4",
    energy: null,
  },
] as const;

describe.skipIf(!seedBinary || !serverBinary || !cliBinary)(
  "packaged P3 4768cbde m55-dependencies-seed",
  { timeout: 60_000 },
  () => {
    it("seeds vendored SQLite 3.54.1 DB, interoperates with cold todo init, and reproduces http-m55-dependencies setup & batches", async () => {
      const scratch = createScratchDirectory("m55-seed-pkg-");
      const db = join(scratch.path, ".todo", "todo.db");
      const tmp = join(scratch.path, "tmp");
      mkdirSync(tmp, { recursive: true, mode: 0o700 });
      const passphrase = randomBytes(24).toString("base64url");
      const baseEnv = {
        PATH: process.env.PATH,
        HOME: scratch.path,
        USERPROFILE: scratch.path,
        TMPDIR: tmp,
      };

      const seeded = spawnSync(seedBinary, ["--db", db, "--passphrase-stdin"], {
        cwd: scratch.path,
        env: baseEnv,
        input: `${passphrase}\n`,
        encoding: "utf8",
        timeout: 50_000,
      });
      expect(seeded.error).toBeUndefined();
      expect(seeded.signal).toBeNull();
      expect(seeded.status, seeded.stderr).toBe(0);
      expect(seeded.stderr).toBe("");
      expect(seeded.stdout.includes(passphrase)).toBe(false);
      expect(seeded.stdout.includes("ses_")).toBe(false);
      const receipt = JSON.parse(seeded.stdout) as {
        fixture: string;
        engine: { version: string };
        profiles: string[];
        tasks: Array<{ id: string; seq: number }>;
        last_seq: number;
        generation: string;
      };
      expect(receipt).toMatchObject({
        fixture: "m55-dependencies",
        engine: { version: "3.54.1" },
        profiles: ["default", "foreign"],
        last_seq: 8,
        generation: "initial",
      });
      expect(receipt.tasks).toHaveLength(6);

      // Fail-closed guards on compiled seed binary.
      const rerun = spawnSync(seedBinary, ["--db", db, "--passphrase-stdin"], {
        cwd: scratch.path,
        env: baseEnv,
        input: `${passphrase}\n`,
        encoding: "utf8",
        timeout: 50_000,
      });
      expect(rerun.status).toBe(1);
      expect(rerun.stdout).toBe("");

      const badFlag = spawnSync(
        seedBinary,
        ["--db", join(scratch.path, ".todo", "other.db"), "--passphrase", "x"],
        {
          cwd: scratch.path,
          env: baseEnv,
          encoding: "utf8",
          timeout: 50_000,
        },
      );
      expect(badFlag.status).toBe(2);
      expect(badFlag.stdout).toBe("");

      const server = launchServer(serverBinary, scratch.path, { TODO_DB: db });
      try {
        const ready = await server.ready;
        expect(ready.engine.version).toBe("3.54.1");

        // Cold `todo init` without `--password-stdin` is idempotent and appends 0 ops.
        const init = spawnSync(
          cliBinary,
          ["init", "--profile", "default", "--format", "json"],
          {
            cwd: scratch.path,
            env: { ...baseEnv, TODO_DB: db },
            encoding: "utf8",
            timeout: 50_000,
          },
        );
        expect(init.error).toBeUndefined();
        expect(init.signal).toBeNull();
        expect(init.status, init.stderr).toBe(0);
        const initBody = JSON.parse(init.stdout) as {
          status: string;
          operation_position?: unknown;
        };
        expect(initBody.status).toBe("initialized");
        expect(initBody.operation_position).toBeUndefined();

        const http = caller(ready.port);
        await http.login(passphrase);
        const writer = (await http.token("m55-writer", "default", "read-write"))
          .credential;
        const reader = (await http.token("m55-reader", "default", "read-only"))
          .credential;

        for (const task of expectedTasks) {
          const auth = task.profile_id === "default" ? reader : undefined;
          const shown = await http.call(
            "GET",
            `/profiles/${task.profile_id}/tasks/${task.id}`,
            200,
            auth === undefined ? {} : { authorization: auth },
          );
          expect(shown.body).toMatchObject({
            id: task.id,
            profile_id: task.profile_id,
            title: task.title,
            priority: task.priority,
            energy: task.energy,
            version: 1,
            created_at: baselineTimestamp,
            updated_at: baselineTimestamp,
          });
        }

        const deletedHidden = await http.call(
          "DELETE",
          "/profiles/default/tasks/60000000-0000-4000-8000-000000000006?from_version=1",
          200,
          { authorization: writer },
        );
        expect(deletedHidden.body).toMatchObject({
          version: 2,
          operation_position: { generation: "initial", seq: 12 },
        });
        await http.call(
          "GET",
          "/profiles/default/tasks/60000000-0000-4000-8000-000000000006",
          404,
          { authorization: reader },
        );

        const singleGraph = await http.call(
          "GET",
          "/profiles/default/tasks/30000000-0000-4000-8000-000000000003/graph",
          200,
          { authorization: reader },
        );
        expect(singleGraph.body).toMatchObject({
          edges: [],
          nodes: [
            {
              task: {
                id: "30000000-0000-4000-8000-000000000003",
                title: "Sink",
              },
            },
          ],
        });

        const added = await http.call(
          "POST",
          "/profiles/default/tasks/30000000-0000-4000-8000-000000000003/dependencies",
          200,
          {
            authorization: writer,
            payload: {
              blocker_id: "10000000-0000-4000-8000-000000000001",
              from_version: 1,
            },
          },
        );
        expect(added.body).toMatchObject({
          outcome: "added",
          from_version: 1,
          to_version: 2,
          seq: 13,
          operation_position: { generation: "initial", seq: 13 },
        });

        const cycleCurrent = await http.call(
          "POST",
          "/profiles/default/tasks/10000000-0000-4000-8000-000000000001/dependencies",
          422,
          {
            authorization: writer,
            payload: {
              blocker_id: "30000000-0000-4000-8000-000000000003",
              from_version: 1,
            },
          },
        );
        expect(cycleCurrent.body).toMatchObject({
          code: "dependency_cycle",
          exit_code: 2,
          details: {
            dependent_id: "10000000-0000-4000-8000-000000000001",
            blocker_id: "30000000-0000-4000-8000-000000000003",
            path: [
              "10000000-0000-4000-8000-000000000001",
              "30000000-0000-4000-8000-000000000003",
              "10000000-0000-4000-8000-000000000001",
            ],
          },
        });

        const cycleStale = await http.call(
          "POST",
          "/profiles/default/tasks/10000000-0000-4000-8000-000000000001/dependencies",
          409,
          {
            authorization: writer,
            payload: {
              blocker_id: "30000000-0000-4000-8000-000000000003",
              from_version: 2,
            },
          },
        );
        expect(cycleStale.body).toMatchObject({
          _tag: "Conflict",
          latest: { title: "Blocker-late", priority: "P4", energy: 2 },
        });

        const mixedItems = [
          {
            action: "depend",
            dependent_id: "30000000-0000-4000-8000-000000000003",
            blocker_id: "20000000-0000-4000-8000-000000000002",
            from_version: (added.body as { to_version: number }).to_version,
          },
          {
            action: "depend",
            dependent_id: "30000000-0000-4000-8000-000000000003",
            blocker_id: "20000000-0000-4000-8000-000000000002",
            from_version: 1,
          },
          {
            action: "depend",
            dependent_id: "20000000-0000-4000-8000-000000000002",
            blocker_id: "30000000-0000-4000-8000-000000000003",
            from_version: 1,
          },
          {
            action: "undepend",
            dependent_id: "30000000-0000-4000-8000-000000000003",
            blocker_id: "10000000-0000-4000-8000-000000000001",
            from_version: 1,
          },
          {
            action: "depend",
            dependent_id: "30000000-0000-4000-8000-000000000003",
            blocker_id: "00000000-0000-4000-8000-00000000aaaa",
            from_version: 3,
          },
          {
            action: "depend",
            dependent_id: "20000000-0000-4000-8000-000000000002",
            blocker_id: "10000000-0000-4000-8000-000000000001",
            from_version: 1,
          },
        ];

        const preview = await http.call(
          "POST",
          "/profiles/default/dependencies/batch",
          200,
          {
            authorization: writer,
            payload: { items: mixedItems, dry_run: true },
          },
        );
        expect(preview.body).toMatchObject({
          dry_run: true,
          results: [
            { result: { outcome: "added", seq: 16, dry_run: true } },
            { result: { outcome: "unchanged", seq: null, dry_run: true } },
            { error: { code: "dependency_cycle", exit_code: 2 } },
            { error: { code: "occ_conflict", exit_code: 4 } },
            { error: { code: "dependency_profile_mismatch", exit_code: 2 } },
            { result: { outcome: "added", seq: 20, dry_run: true } },
          ],
        });

        const afterPreview = await http.call(
          "GET",
          "/profiles/default/tasks/30000000-0000-4000-8000-000000000003/graph",
          200,
          { authorization: reader },
        );
        expect((afterPreview.body as { edges: unknown[] }).edges).toHaveLength(
          1,
        );

        const applied = await http.call(
          "POST",
          "/profiles/default/dependencies/batch",
          200,
          {
            authorization: writer,
            payload: { items: mixedItems },
          },
        );
        expect(applied.body).toMatchObject({
          dry_run: false,
          operation_position: { generation: "initial", seq: 20 },
          results: [
            { result: { outcome: "added", seq: 16 } },
            { result: { outcome: "unchanged", seq: null } },
            { error: { code: "dependency_cycle", exit_code: 2 } },
            { error: { code: "occ_conflict", exit_code: 4 } },
            { error: { code: "dependency_profile_mismatch", exit_code: 2 } },
            { result: { outcome: "added", seq: 20 } },
          ],
        });

        const dag = await http.call(
          "GET",
          "/profiles/default/tasks/20000000-0000-4000-8000-000000000002/graph",
          200,
          { authorization: reader },
        );
        expect((dag.body as { edges: unknown[] }).edges).toHaveLength(3);
      } finally {
        try {
          await server.stop();
        } finally {
          scratch.remove();
        }
      }
    });
  },
);
