import { describe, expect, it } from "@effect/vitest";
import {
  auditClean,
  auditFacts,
  type RewriteEvidence,
  readRows,
  withEvidence,
} from "../ledger/inventory.ts";
import { counts, queryLedger, readLedger } from "../ledger/query.ts";
import {
  cliTaskPaths,
  helpFlags,
  httpTaskPaths,
  serverCliFacts,
} from "../ledger/source-facts.ts";
import { serverTimingWitness } from "../ledger/witness-specs.ts";

it("checks raw Server-Timing against verified request authority on each build", () => {
  const response = (status: number, timing?: string) =>
    new Response(null, {
      status,
      headers: timing === undefined ? {} : { "Server-Timing": timing },
    });
  for (const status of [200, 404, 422]) {
    expect(
      serverTimingWitness.accepts("verified-owner-session", response(status)),
    ).toBe(true);
    expect(
      serverTimingWitness.accepts(
        "verified-owner-session",
        response(status, "todo-handler;dur=1.203, todo-auth;dur=0"),
      ),
    ).toBe(true);
    for (const role of ["token", "anonymous", "denied"] as const) {
      expect(serverTimingWitness.accepts(role, response(status))).toBe(true);
      expect(
        serverTimingWitness.accepts(
          role,
          response(status, "todo-handler;dur=0"),
        ),
      ).toBe(false);
    }
  }
  expect(
    serverTimingWitness.accepts("denied", response(401, "todo-handler;dur=1")),
  ).toBe(false);
  for (const invalid of [
    "",
    "todo-auth;dur=1",
    "todo-handler;dur=-1",
    "todo-handler;dur=0.0001",
    `todo-handler;dur=${"9".repeat(400)}`,
    "todo-handler;dur=1, todo-handler;dur=2",
    "todo-handler;dur=1, text;desc=secret",
  ]) {
    expect(
      serverTimingWitness.accepts(
        "verified-owner-session",
        response(200, invalid),
      ),
    ).toBe(false);
  }
});

const serverDispatch = `
  if (command === "--version" && process.argv.length === 3) {
    process.stdout.write(identification);
    return;
  }
  if (
    command !== undefined &&
    !["install", "uninstall", "status"].includes(command)
  )
    return yield* Effect.fail(
      new Error("Usage: todo-server [install|uninstall|status]"),
    );
  yield* Layer.launch(serverLayer(configuration));
`;

const tsv = (policy = "parity", ruling = "") =>
  [
    "http.operation.tasks.edit",
    "http",
    "packages/api/openapi.json:7212",
    "http-tasks-edit",
    policy,
    ruling,
    "PATCH the Task",
    "Assert the new title",
  ].join("\t");

const parsed = (policy?: string, ruling?: string) => {
  const row = readRows(tsv(policy, ruling), "sample.tsv")[0];
  if (!row) throw new Error("Missing fixture row");
  return row;
};
const candidate = {
  scenario: "http-tasks-edit",
  citation: "reports/c15-edit.json",
};
const rewrite: RewriteEvidence = {
  scenario: "http-tasks-edit",
  citation: "reports/rewrite-edit.json",
  result: "green",
  kind: "differential",
};
const mismatch =
  /rewrite evidence does not prove the intended Scenario and policy/;

describe("Capability Ledger", () => {
  it("rejects duplicate capability ids, orphan evidence and a nongreen result at the read boundary", () => {
    const row = parsed();
    expect(() => readLedger([row, row], "{}")).toThrow(
      '{"duplicateIds":["http.operation.tasks.edit"],"unknownEvidenceIds":[]}',
    );
    expect(() => readLedger([row], '{"http.missing":{}}')).toThrow(
      '{"duplicateIds":[],"unknownEvidenceIds":["http.missing"]}',
    );
    expect(() =>
      readLedger(
        [row],
        JSON.stringify({
          [row.id]: { candidate, rewrite: { ...rewrite, result: "red" } },
        }),
      ),
    ).toThrow();
  });
  it("accepts a portable source anchor and rejects a malformed row", () => {
    expect(parsed().source).toBe("packages/api/openapi.json:7212");
    expect(() =>
      readRows(tsv().replace("packages/api", "../api"), "sample.tsv"),
    ).toThrow(/sample.tsv: malformed capability row 1/);
  });

  it("requires a ruling for approved differences and drops", () => {
    expect(() => parsed("dropped")).toThrow(/policy dropped requires a ruling/);
    expect(() => parsed("approved-difference")).toThrow(
      /policy approved-difference requires a ruling/,
    );
  });

  it("keeps a policy drop open until an absence Scenario gives a cited green result", () => {
    const row = parsed("dropped", "0003-httpapi-openapi-single-contract.md");
    expect(withEvidence(row)).toMatchObject({
      policy: "dropped",
      disposition: "open",
      proof: "planned",
    });
    expect(
      withEvidence(row, { rewrite: { ...rewrite, kind: "absence" } }),
    ).toMatchObject({
      policy: "dropped",
      disposition: "dropped",
      proof: "green-rewrite",
    });
    expect(() => withEvidence(row, { candidate, rewrite })).toThrow(mismatch);
  });

  it("keeps discovery one-sided, even when its candidate result is cited", () => {
    expect(
      withEvidence(parsed(), {
        candidate: { ...candidate, scenario: "discovery" },
      }),
    ).toMatchObject({ disposition: "open", proof: "c15-exercised" });
    expect(() =>
      withEvidence(parsed(), { candidate: { ...candidate, citation: "" } }),
    ).toThrow(/candidate evidence requires a Scenario and citation/);
  });

  it("credits parity only when both builds cover the intended Scenario and a result is cited", () => {
    const row = parsed();
    expect(() => withEvidence(row, { rewrite })).toThrow(mismatch);
    expect(() =>
      withEvidence(row, {
        candidate,
        rewrite: { ...rewrite, scenario: "other" },
      }),
    ).toThrow(mismatch);
    expect(() =>
      withEvidence(row, { candidate, rewrite: { ...rewrite, citation: "" } }),
    ).toThrow(mismatch);
    expect(withEvidence(row, { candidate, rewrite })).toMatchObject({
      disposition: "parity",
      proof: "green-rewrite",
    });
  });

  it("credits approved behavior only with its own rewrite result", () => {
    const row = parsed(
      "approved-difference",
      "decisions.md#one Task Version on the wire",
    );
    expect(() => withEvidence(row, { candidate, rewrite })).toThrow(mismatch);
    expect(
      withEvidence(row, {
        rewrite: { ...rewrite, kind: "approved-difference" },
      }),
    ).toMatchObject({
      disposition: "approved-difference",
      proof: "green-rewrite",
    });
  });

  it("reports all three local policy drops independently from proof", () => {
    const rows = queryLedger().filter(({ id }) =>
      id.startsWith("http.operation.local."),
    );
    expect(rows.map(({ id }) => id)).toEqual([
      "http.operation.local.databaseproof",
      "http.operation.local.nudge",
      "http.operation.local.runcommand",
    ]);
    const rawDropRows = rows.map(
      ({
        id,
        surface,
        source,
        scenario,
        policy,
        ruling,
        candidate: c,
        expect: ex,
      }) => ({
        id,
        surface,
        source,
        scenario,
        policy,
        ruling,
        candidate: c,
        expect: ex,
      }),
    );
    expect(counts(readLedger(rawDropRows, "{}"))).toMatchObject({
      total: 3,
      policy: { parity: 0, "approved-difference": 0, dropped: 3, open: 0 },
      disposition: { parity: 0, "approved-difference": 0, dropped: 0, open: 3 },
      proof: { planned: 3, "c15-exercised": 0, "green-rewrite": 0 },
    });
    expect(counts(rows)).toMatchObject({
      total: 3,
      policy: { parity: 0, "approved-difference": 0, dropped: 3, open: 0 },
      disposition: { parity: 0, "approved-difference": 0, dropped: 3, open: 0 },
      proof: { planned: 0, "c15-exercised": 0, "green-rewrite": 3 },
    });
  });
});

describe("Capability source audit", () => {
  it("extracts the three lifecycle verbs and the standalone server metadata flag", () => {
    const facts = serverCliFacts(serverDispatch);
    expect(facts).toEqual([
      { id: "cli.server.serve", value: "todo-server" },
      { id: "cli.server.version", value: "todo-server --version" },
      { id: "cli.server.install", value: "todo-server install" },
      { id: "cli.server.uninstall", value: "todo-server uninstall" },
      { id: "cli.server.status", value: "todo-server status" },
      {
        id: "cli.server.usage",
        value: "Usage: todo-server [install|uninstall|status]",
      },
    ]);
    const tracked = queryLedger()
      .filter(({ id }) => id.startsWith("cli.server."))
      .map(({ id, candidate }) => ({
        id,
        value: candidate.split(" | ")[0] ?? "",
      }));
    expect(auditClean(auditFacts(facts, tracked))).toBe(true);
    expect(
      auditFacts(
        serverCliFacts(
          serverDispatch
            .replace('"uninstall", "status"', '"uninstall", "repair"')
            .replace('"--version"', '"--build"'),
        ),
        tracked,
      ),
    ).toEqual({
      missing: ["cli.server.repair"],
      extra: ["cli.server.status"],
      altered: [
        {
          id: "cli.server.version",
          expected: "todo-server --build",
          actual: "todo-server --version",
        },
      ],
      duplicates: { expected: [], actual: [] },
    });
  });

  it("refuses to infer a server interface when its dispatch evidence is absent", () => {
    for (const marker of [
      "command !== undefined &&",
      " && process.argv.length === 3",
      "return;",
      "Usage: todo-server",
      "Layer.launch(",
    ])
      expect(() => serverCliFacts(serverDispatch.replace(marker, ""))).toThrow(
        "Unrecognized candidate 15 todo-server argv dispatch",
      );
  });
  it("reports missing, extra, duplicate and altered capabilities including an error code and SSE kind", () => {
    const exit = {
      id: "cli.error.occ_conflict",
      value: "occ_conflict | exit 4",
    };
    const event = { id: "sse.event.taskcreated", value: "TaskCreated" };
    const missing = { id: "cli.command.show", value: "show" };
    const extra = { id: "cli.command.invalid", value: "invalid" };
    const audit = auditFacts(
      [exit, event, missing, missing],
      [
        { ...exit, value: "occ_conflict | exit 3" },
        { ...event, value: "TaskEdited" },
        extra,
        extra,
      ],
    );
    expect(audit).toEqual({
      missing: ["cli.command.show"],
      extra: ["cli.command.invalid"],
      altered: [
        {
          id: "cli.error.occ_conflict",
          expected: "occ_conflict | exit 4",
          actual: "occ_conflict | exit 3",
        },
        {
          id: "sse.event.taskcreated",
          expected: "TaskCreated",
          actual: "TaskEdited",
        },
      ],
      duplicates: {
        expected: ["cli.command.show"],
        actual: ["cli.command.invalid"],
      },
    });
    expect(auditClean(audit)).toBe(false);
    expect(auditClean(auditFacts([exit, event], [event, exit]))).toBe(true);
    expect(auditClean(auditFacts([exit], [exit, exit]))).toBe(false);
    expect(auditClean(auditFacts([exit, exit], [exit]))).toBe(false);
    expect(auditClean(auditFacts([exit], [event]))).toBe(false);
    expect(auditClean(auditFacts([exit], []))).toBe(false);
    expect(auditClean(auditFacts([], [exit]))).toBe(false);
    expect(
      auditClean(
        auditFacts([exit], [{ ...exit, value: "occ_conflict | exit 3" }]),
      ),
    ).toBe(false);
  });

  it("reads local and global help flag sections, including short aliases", () => {
    expect(
      helpFlags(
        "USAGE\n  todo show\n\nFLAGS\n  --test <word>\n\nGLOBAL FLAGS\n  --help, -h\n  --version, -v\n\nEXAMPLES\n  --other\n",
      ),
    ).toEqual(["--help", "--test", "--version", "-h", "-v"]);
  });

  it("follows registered HTTP Task references through arrays and deduplicates union paths", () => {
    const task = {
      properties: {
        title: {},
        status: {},
        entity_version: {},
        row_version: {},
      },
    };
    const series = {
      properties: { id: {}, entity_version: {}, row_version: {} },
    };
    const ref = { $ref: "#/components/schemas/Task" };
    const schema = {
      properties: {
        tasks: { items: { anyOf: [ref, ref, { type: "null" }] } },
        latest: { oneOf: [ref, { type: "null" }] },
        series,
      },
    };
    expect(
      httpTaskPaths({
        paths: {
          "/tasks": {
            get: {
              operationId: "tasks.list",
              responses: {
                "200": { content: { "application/json": { schema } } },
              },
            },
          },
        },
        components: { schemas: { Task: task } },
      }),
    ).toEqual([
      {
        name: "tasks.list",
        status: "200",
        path: "/latest",
        value: "tasks.list 200 /latest",
      },
      {
        name: "tasks.list",
        status: "200",
        path: "/tasks/[]",
        value: "tasks.list 200 /tasks/[]",
      },
    ]);
    expect(
      cliTaskPaths({ show: { properties: { task: { allOf: [task] } } } }),
    ).toEqual([{ name: "show", path: "/task", value: "show /task" }]);
  });
});
