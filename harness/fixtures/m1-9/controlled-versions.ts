import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import type { Schema } from "effect";
import type { HttpSession } from "../../src/http/driver.ts";
import {
  type CliSession,
  cliDriver,
  httpDriver,
  type OracleBuild,
  runOracle,
} from "../../src/index.ts";
import { withScratch } from "../../src/scratch.ts";

const title = "Task core edited";
const ruling = "decisions.md#one Task Version on the wire";
const majorRow = "http.header.contract-major";
const majorRuling = "decisions.md#contract major-version names";
const path = "/profiles/task-core/tasks/fixture-task";
const missing = { kind: "missing" };
const value = (item: Schema.Json) => ({ kind: "value", value: item });
const httpEdit = "http.task-version.tasks-edit.200.body";
const httpConflict = "http.task-version.tasks-edit.409.latest";
const cliConflict = "cli.task-error-version.edit.latest";

export function versionWitnesses(
  row: string,
  step: string,
  task: string,
  version: number,
  rewriteVersion = version,
) {
  return [
    {
      row,
      ruling,
      step,
      path: `${task}/entity_version`,
      candidate: value(1),
      rewrite: missing,
    },
    {
      row,
      ruling,
      step,
      path: `${task}/row_version`,
      candidate: value(version),
      rewrite: missing,
    },
    {
      row,
      ruling,
      step,
      path: `${task}/version`,
      candidate: missing,
      rewrite: value(rewriteVersion),
    },
  ];
}

function majorWitness(step: string) {
  return {
    step,
    row: majorRow,
    ruling: majorRuling,
    path: "/headers/x-todo-contract-major",
    candidate: missing,
    rewrite: value("1"),
  };
}

const scenario = {
  id: "m1-9-controlled-task-versions",
  normalize: [],
  steps: [
    {
      id: "edit",
      surface: "http",
      input: {
        kind: "request",
        method: "PATCH",
        path,
        json: { from_version: 1, changes: { title } },
      },
      expect: [{ path: "/status", value: 200 }],
    },
    {
      id: "http-conflict",
      surface: "http",
      input: {
        kind: "request",
        method: "PATCH",
        path,
        json: { from_version: 1, changes: { title: "Stale title" } },
      },
      expect: [
        { path: "/status", value: 409 },
        { path: "/body/latest/title", value: title },
      ],
    },
    {
      id: "cli-conflict",
      surface: "cli",
      input: {
        argv: [
          "edit",
          "fixture-task",
          "--expected-version",
          "1",
          "--format",
          "json",
        ],
        output: "json",
      },
      expect: [
        { path: "/exitCode", value: 4 },
        { path: "/output/value/code", value: "occ_conflict" },
      ],
    },
    {
      id: "history",
      surface: "http",
      input: { kind: "request", method: "GET", path: `${path}/history` },
      expect: [{ path: "/status", value: 200 }],
    },
  ],
  differences: [
    ...versionWitnesses(httpEdit, "edit", "/body", 2),
    ...versionWitnesses(httpConflict, "http-conflict", "/body/latest", 2),
    ...versionWitnesses(
      cliConflict,
      "cli-conflict",
      "/output/value/details/latest",
      2,
    ),
    ...["edit", "http-conflict", "history"].map(majorWitness),
  ],
};

type Variant =
  | "normal"
  | "wrong-version"
  | "wrong-history"
  | "retained-aliases"
  | "wrong-status";
function build(
  side: "c15" | "rewrite",
  variant: Variant,
  roots: string[],
): OracleBuild<HttpSession & CliSession> {
  const rewrite = side === "rewrite";
  const task = {
    id: "fixture-task",
    title,
    ...(rewrite
      ? { version: variant === "wrong-version" ? 3 : 2 }
      : { row_version: 2, entity_version: 1 }),
    ...(rewrite && variant === "retained-aliases"
      ? { row_version: 2, entity_version: 1 }
      : {}),
  };
  const snapshot = (row_version: number) => ({
    id: "fixture-task",
    title: row_version === 1 ? "Task core fixture" : title,
    row_version,
    entity_version: 1,
  });
  const history = [
    {
      event: {
        kind: "TaskEdited",
        before: snapshot(1),
        after: snapshot(variant === "wrong-history" && rewrite ? 3 : 2),
      },
    },
  ];
  const headers = rewrite ? { "X-Todo-Contract-Major": "1" } : undefined;
  const reply = (status: number, body: unknown) =>
    Response.json(body, { status, ...(headers && { headers }) });
  const schema = {
    description: "Controlled Task",
    ...(rewrite && {
      headers: {
        "X-Todo-Contract-Major": { required: true, schema: { const: "1" } },
      },
    }),
    content: { "application/json": { schema: {} } },
  };
  const openapi = {
    openapi: "3.1.0",
    info: { title: "Controlled Task Versions", version: "1" },
    paths: {
      "/profiles/{profile}/tasks/{task}": {
        patch: { responses: { 200: schema, 409: schema, 422: schema } },
      },
      "/profiles/{profile}/tasks/{task}/history": {
        get: { responses: { 200: schema } },
      },
    },
  };
  return {
    identity: { kind: "fixture", source: `controlled ${side} Task Versions` },
    drivers: { http: httpDriver, cli: cliDriver() },
    withSession: (use) =>
      withScratch("m19-version-fixture", async (root) => {
        assert.ok(!roots.includes(root));
        roots.push(root);
        let edited = false;
        return use({
          async request(pathname, options) {
            const method = options?.method;
            if (pathname === "/openapi.json") return Response.json(openapi);
            if (`${path}/history` === pathname && method === "GET")
              return reply(200, history);
            assert.equal(pathname, path);
            assert.equal(method, "PATCH");
            const submitted: unknown = JSON.parse(options?.body ?? "");
            if (edited) {
              assert.deepEqual(submitted, {
                from_version: 1,
                changes: { title: "Stale title" },
              });
              return reply(409, { _tag: "Conflict", latest: task });
            }
            assert.deepEqual(submitted, {
              from_version: 1,
              changes: { title },
            });
            edited = true;
            return reply(variant === "wrong-status" ? 422 : 200, task);
          },
          async cliBytes(argv) {
            assert.deepEqual(argv, scenario.steps[2]?.input.argv);
            return {
              exitCode: 4,
              signal: null,
              stdoutBytes: Buffer.from(
                `${JSON.stringify({
                  code: "occ_conflict",
                  details: { current_version: 2, latest: task },
                })}\n`,
              ),
              stderrBytes: Buffer.from(""),
            };
          },
        });
      }),
  };
}

export async function compareTaskVersions(variant: Variant) {
  const roots: string[] = [];
  let document = scenario;
  if (variant === "wrong-version")
    document = {
      ...scenario,
      differences: scenario.differences.map((witness) =>
        witness.path.endsWith("/version")
          ? { ...witness, rewrite: value(3) }
          : witness,
      ),
    };
  if (variant === "retained-aliases" || variant === "wrong-status") {
    document = {
      ...scenario,
      steps: scenario.steps
        .slice(0, 1)
        .map((step) => ({ ...step, expect: [] })),
      differences: scenario.differences.filter(
        (witness) =>
          witness.step === "edit" &&
          (variant === "wrong-status" ||
            witness.row === majorRow ||
            witness.path === "/body/version"),
      ),
    };
  }
  try {
    return await runOracle(document, {
      candidate: build("c15", variant, roots),
      rewrite: build("rewrite", variant, roots),
    });
  } finally {
    assert.equal(roots.length, 2);
    for (const root of roots) assert.equal(existsSync(root), false);
  }
}
