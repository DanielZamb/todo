import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  AddedDependency,
  BatchEdgeReport,
  GraphReport,
  RemovedDependency,
} from "@todo/contract";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const graphReport = Schema.decodeUnknownSync(GraphReport, {
  onExcessProperty: "error",
});
const addReport = Schema.decodeUnknownSync(AddedDependency, {
  onExcessProperty: "error",
});
const removeReport = Schema.decodeUnknownSync(RemovedDependency, {
  onExcessProperty: "error",
});
const batchReport = Schema.decodeUnknownSync(BatchEdgeReport, {
  onExcessProperty: "error",
});

const profile = "/profiles/default";
const tasks = `${profile}/tasks`;
const batchPath = `${profile}/dependencies/batch`;
const missing = "00000000-0000-4000-8000-00000000aaaa";
const target = (id: string) => `${tasks}/${id}`;
const edge = (blocker_id: string, dependent_id: string) => ({
  profile_id: "default",
  blocker_id,
  dependent_id,
});

async function withServer(
  run: (http: ReturnType<typeof caller>, owner: string) => Promise<void>,
) {
  const home = createScratchDirectory("m55-http-");
  const server = launchServer(binary, home.path);
  try {
    const http = caller((await server.ready).port);
    const passphrase = randomBytes(24).toString("base64url");
    const socket = join(home.path, ".todo", "todo.db.sock");
    await provision(socket, { kind: "init", profile: "default", passphrase });
    await provision(socket, { kind: "init", profile: "foreign" });
    const owner = await http.login(passphrase);
    await run(http, owner);
  } finally {
    try {
      expect((await server.stop()).stderr).toBe("");
    } finally {
      home.remove();
    }
  }
}

function routes(http: ReturnType<typeof caller>) {
  return {
    add: (
      id: string,
      blocker_id: string,
      from_version: number,
      status = 200,
      authorization?: string,
    ) =>
      http.call("POST", `${target(id)}/dependencies`, status, {
        payload: { blocker_id, from_version },
        ...(authorization ? { authorization } : {}),
      }),
    remove: (
      id: string,
      blocker_id: string,
      from_version: number,
      status = 200,
    ) =>
      http.call("POST", `${target(id)}/dependencies/remove`, status, {
        payload: { blocker_id, from_version },
      }),
    graph: async (id: string, authorization: string) =>
      graphReport(
        (await http.call("GET", `${target(id)}/graph`, 200, { authorization }))
          .body,
      ),
    batch: async (payload: unknown, authorization: string) =>
      batchReport(
        (await http.call("POST", batchPath, 200, { payload, authorization }))
          .body,
      ),
    history: (id: string) => http.call("GET", `${target(id)}/history`, 200),
  };
}

function item(
  action: "depend" | "undepend",
  dependent_id: string,
  blocker_id: string,
  from_version: number,
) {
  return { action, dependent_id, blocker_id, from_version };
}

describe.skipIf(!binary)("compiled Dependency HTTP", () => {
  it("adds, refuses and previews in order, then commits and reads the resulting graph", {
    timeout: 15000,
  }, async () => {
    await withServer(async (http) => {
      const reader = (await http.token("reader", "default", "read-only"))
        .credential;
      const writer = (await http.token("writer", "default", "read-write"))
        .credential;
      const a = (
        await http.write("POST", tasks, {
          title: "Sink",
          priority: "P1",
          energy: 3,
        })
      ).id;
      const b = (
        await http.write("POST", tasks, {
          title: "Late",
          priority: "P4",
          energy: 2,
        })
      ).id;
      const c = (
        await http.write("POST", tasks, {
          title: "Early",
          priority: "P2",
          energy: 1,
        })
      ).id;
      await http.write("POST", tasks, { title: "Isolated" });
      const api = routes(http);
      const added = addReport((await api.add(a, b, 1, 200, writer)).body);
      const { generated_at, ...addition } = added;
      expect(addition).toEqual({
        outcome: "added",
        dependent_id: a,
        blocker_id: b,
        from_version: 1,
        to_version: 2,
        seq: 9,
        warnings: [],
        operation_position: { generation: "initial", seq: 9 },
      });
      const noop = addReport((await api.add(a, b, 1, 200, writer)).body);
      expect(noop).toMatchObject({
        outcome: "unchanged",
        from_version: 2,
        to_version: 2,
        seq: null,
        warnings: [],
      });
      expect(noop).not.toHaveProperty("operation_position");
      expect((await api.add(b, a, 1, 422, writer)).body).toMatchObject({
        code: "dependency_cycle",
        details: { dependent_id: b, blocker_id: a },
      });
      const stale = (await api.add(b, a, 2, 409, writer)).body;
      expect(stale).toMatchObject({
        _tag: "Conflict",
        latest: { id: b, version: 1 },
      });
      expect(stale).not.toHaveProperty("latest.row_version");
      const before = await api.history(a);
      const items = [
        item("depend", a, c, 2),
        item("depend", a, c, 1),
        item("depend", c, a, 1),
        item("undepend", a, b, 1),
        item("depend", a, missing, 3),
        item("depend", c, b, 1),
      ];
      const preview = await api.batch({ items, dry_run: true }, writer);
      expect(preview).not.toHaveProperty("operation_position");
      expect(preview.results).toMatchObject([
        {
          index: 0,
          result: {
            outcome: "added",
            from_version: 2,
            to_version: 3,
            seq: 12,
            dry_run: true,
          },
        },
        {
          index: 1,
          result: {
            outcome: "unchanged",
            from_version: 3,
            to_version: 3,
            seq: null,
            dry_run: true,
          },
        },
        { index: 2, exit_code: 2, error: { code: "dependency_cycle" } },
        {
          index: 3,
          exit_code: 4,
          error: {
            code: "occ_conflict",
            generated_at: preview.generated_at,
            details: { current_version: 3 },
          },
        },
        {
          index: 4,
          exit_code: 2,
          error: { code: "dependency_profile_mismatch" },
        },
        { index: 5, result: { outcome: "added", seq: 16, dry_run: true } },
      ]);
      expect((await api.history(a)).content).toBe(before.content);
      const afterPreview = await api.graph(a, reader);
      expect(afterPreview).toMatchObject({
        shape: "chain",
        topological_order: [b, a],
        edges: [edge(b, a)],
        sources: [b],
        sinks: [a],
      });
      expect(afterPreview.nodes[1]?.task).toMatchObject({
        version: 2,
        updated_at: generated_at,
      });
      expect(afterPreview).not.toHaveProperty("orientation");
      const applied = await api.batch({ items }, writer);
      if (applied.dry_run)
        throw new Error("Expected an applied Dependency batch");
      expect(applied.operation_position).toEqual({
        generation: "initial",
        seq: 16,
      });
      expect(applied.results).toMatchObject([
        { index: 0, result: { outcome: "added", seq: 12 } },
        { index: 1, result: { outcome: "unchanged", seq: null } },
        { index: 2, error: { code: "dependency_cycle" } },
        {
          index: 3,
          error: { code: "occ_conflict", details: { current_version: 3 } },
        },
        { index: 4, error: { code: "dependency_profile_mismatch" } },
        { index: 5, result: { outcome: "added", seq: 16 } },
      ]);
      for (const result of applied.results) {
        expect(result).not.toHaveProperty("result.dry_run");
        expect(result).not.toHaveProperty("result.operation_position");
      }
      const dag = await api.graph(c, reader);
      expect(dag).toMatchObject({
        shape: "dag",
        ancestors: [b],
        descendants: [a],
        sources: [b],
        sinks: [a],
        topological_order: [b, c, a],
        lightest_next: [b],
      });
      expect(
        dag.nodes.map(({ task, depth }) => [task.id, task.version, depth]),
      ).toEqual([
        [b, 1, 0],
        [c, 2, 1],
        [a, 3, 2],
      ]);
      expect(dag).not.toHaveProperty("orientation");
      await api.remove(a, b, 3);
      expect(addReport((await api.add(a, b, 4)).body)).toMatchObject({
        from_version: 4,
        to_version: 5,
        seq: 18,
        warnings: [
          {
            code: "redundant_dependency",
            dependent_id: a,
            blocker_id: b,
            path: [b, c, a],
          },
        ],
      });
      expect(removeReport((await api.remove(c, b, 2)).body)).toMatchObject({
        outcome: "removed",
        from_version: 2,
        to_version: 3,
        seq: 19,
        operation_position: { generation: "initial", seq: 19 },
      });
      const tree = await api.graph(a, reader);
      expect(tree).toMatchObject({
        shape: "tree",
        orientation: "converging",
        topological_order: [c, b, a],
        sources: [c, b],
        sinks: [a],
      });
      expect(
        tree.nodes.map(({ task, remaining_energy }) => [
          task.id,
          remaining_energy,
        ]),
      ).toEqual([
        [c, { energy: 1, unweighted: 0 }],
        [b, { energy: 2, unweighted: 0 }],
        [a, { energy: 6, unweighted: 0 }],
      ]);
      const historyBeforeNoops = await api.history(c);
      const removeNoop = removeReport((await api.remove(c, b, 1)).body);
      expect(removeNoop).toMatchObject({
        outcome: "unchanged",
        from_version: 3,
        to_version: 3,
        seq: null,
      });
      expect(removeNoop).not.toHaveProperty("operation_position");
      const allNoop = await api.batch(
        { items: [item("undepend", c, b, 1)] },
        writer,
      );
      expect(allNoop).not.toHaveProperty("operation_position");
      expect((await api.history(c)).content).toBe(historyBeforeNoops.content);
      const allRefused = await api.batch(
        { items: [item("depend", c, a, 3)] },
        writer,
      );
      expect(allRefused).not.toHaveProperty("operation_position");
      expect(allRefused.results).toMatchObject([
        { index: 0, exit_code: 2, error: { code: "dependency_cycle" } },
      ]);
      expect(removeReport((await api.remove(a, b, 5)).body)).toMatchObject({
        seq: 21,
        operation_position: { generation: "initial", seq: 21 },
      });
    });
  });

  it("reports only reachable scoped refusals and checks overflow after visibility and unchanged", {
    timeout: 15000,
  }, async () => {
    await withServer(async (http, owner) => {
      const reader = (await http.token("reader", "default", "read-only"))
        .credential;
      const a = (await http.write("POST", tasks, { title: "Dependent" })).id;
      const b = (await http.write("POST", tasks, { title: "Blocker" })).id;
      const outsider = (
        await http.write("POST", "/profiles/foreign/tasks", {
          title: "Foreign",
        })
      ).id;
      const hidden = (await http.write("POST", tasks, { title: "Hidden" })).id;
      await http.write("DELETE", `${target(hidden)}?from_version=1`);
      const api = routes(http);
      for (const blocker of [missing, outsider, hidden]) {
        expect(
          (await api.add(a, blocker, Number.MAX_SAFE_INTEGER, 422)).body,
        ).toMatchObject({
          code: "dependency_profile_mismatch",
          details: {
            profile_id: "default",
            dependent_id: a,
            blocker_id: blocker,
          },
        });
      }
      expect(
        (await api.remove(a, b, Number.MAX_SAFE_INTEGER)).body,
      ).toMatchObject({
        outcome: "unchanged",
        from_version: 1,
        to_version: 1,
        seq: null,
      });
      const invalid = {
        _tag: "InvalidTask",
        exit_code: 2,
        exit_meaning: "validation or usage",
        message:
          "Dependency change rejected. Check the Task ids and current Version, then retry.",
      };
      expect((await api.add(a, b, Number.MAX_SAFE_INTEGER, 422)).body).toEqual(
        invalid,
      );
      await api.add(a, b, 1);
      expect(
        (await api.remove(a, b, Number.MAX_SAFE_INTEGER, 422)).body,
      ).toEqual(invalid);
      expect((await api.remove(a, b, 1, 409)).body).toMatchObject({
        latest: { id: a, version: 2 },
      });
      const bulk = await api.batch(
        {
          items: [
            item("undepend", a, b, Number.MAX_SAFE_INTEGER),
            item("depend", b, a, Number.MAX_SAFE_INTEGER),
          ],
        },
        owner,
      );
      expect(bulk.results).toMatchObject([
        {
          index: 0,
          exit_code: 2,
          error: { code: "invalid_args", generated_at: bulk.generated_at },
        },
        {
          index: 1,
          exit_code: 2,
          error: { code: "invalid_args", generated_at: bulk.generated_at },
        },
      ]);
      const closed = await http.write("POST", tasks, {
        title: "Resolved Task",
      });
      await http.write("POST", `${target(closed.id)}/transition`, {
        action: "complete",
        from_version: 1,
      });
      const singleBlocked = (await api.add(closed.id, b, 2, 422)).body;
      expect(singleBlocked).toMatchObject({
        code: "blocked",
        details: {
          task_id: closed.id,
          blockers: [{ id: b, version: 1, status: "open" }],
        },
      });
      expect(singleBlocked).not.toHaveProperty(
        "details.blockers.0.row_version",
      );
      const blocked = await api.batch(
        { items: [item("depend", closed.id, b, 2)] },
        owner,
      );
      expect(blocked.results).toMatchObject([
        {
          index: 0,
          exit_code: 2,
          error: {
            code: "blocked",
            details: { task_id: closed.id, blockers: [{ id: b, version: 1 }] },
          },
        },
      ]);
      expect(blocked.results[0]).not.toHaveProperty(
        "error.details.blockers.0.entity_version",
      );
      await api.add(a, b, 2, 403, reader);
      expect(
        (
          await http.call(
            "GET",
            `/profiles/foreign/tasks/${outsider}/graph`,
            403,
            { authorization: reader },
          )
        ).body,
      ).toMatchObject({
        _tag: "Forbidden",
        message: "profile_scope",
      });
      expect(
        (
          await http.call("GET", `${target(hidden)}/graph`, 404, {
            authorization: reader,
          })
        ).body,
      ).toMatchObject({
        _tag: "NotFound",
        details: { task_id: hidden },
      });
      const expected = {
        _tag: "InternalError",
        message: "Storage operation failed",
        exit_code: 1,
        exit_meaning: "runtime failure",
      };
      const absentTask = `/profiles/absent/tasks/${a}`;
      for (const suffix of ["/dependencies", "/dependencies/remove"]) {
        for (const from_version of [1, 0]) {
          expect(
            (
              await http.call("POST", absentTask + suffix, 500, {
                payload: { blocker_id: b, from_version },
              })
            ).body,
          ).toEqual(expected);
        }
      }
      for (const dry_run of [true, false]) {
        const { body } = await http.call(
          "POST",
          "/profiles/absent/dependencies/batch",
          200,
          {
            payload: {
              items: [item("depend", a, b, 1), item("undepend", a, b, 1)],
              dry_run,
            },
          },
        );
        const batch = batchReport(body);
        expect(batch).toEqual({
          dry_run,
          generated_at: batch.generated_at,
          results: [0, 1].map((index) => ({
            index,
            exit_code: 1,
            error: {
              exit_code: 1,
              exit_meaning: "runtime failure",
              generated_at: batch.generated_at,
              code: "runtime",
              message:
                "Storage failed. Check server status and retry this item.",
            },
          })),
        });
      }
      expect((await http.call("GET", `${absentTask}/graph`, 404)).body).toEqual(
        {
          _tag: "NotFound",
          message: "Task not found",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
        },
      );
      expect(
        (
          await http.call("POST", batchPath, 400, {
            payload: { items: [] },
            authorization: null,
          })
        ).body,
      ).toMatchObject({
        _tag: "BadRequest",
      });
      expect(
        (
          await http.call("POST", `${target(a)}/dependencies/remove`, 401, {
            payload: { from_version: 0 },
            authorization: null,
          })
        ).body,
      ).toMatchObject({
        _tag: "Unauthorized",
      });
    });
  });
});
