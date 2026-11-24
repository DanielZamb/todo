import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  loadScenario,
  type OracleBuild,
  runOracle,
  runScenario,
} from "../src/index.ts";

const file = new URL("../scenarios/m2-9-task-core.json", import.meta.url);
const scenario = await loadScenario(file);
const original = "Task core fixture";
const edited = "Task core edited";
const staleTitle = "Stale title must not land";

type Fault =
  | "actor"
  | "instant"
  | "sequence"
  | "order"
  | "non-UTC"
  | "version"
  | "history-field";
const readInput = Schema.decodeUnknownSync(
  Schema.Struct({
    method: Schema.String,
    bearer: Schema.String,
    path: Schema.optionalKey(Schema.String),
    segments: Schema.optionalKey(Schema.Array(Schema.String)),
    json: Schema.optionalKey(Schema.Json),
  }),
);

function fixture(rewrite: boolean, fault?: Fault) {
  const id = rewrite ? "rewrite-task" : "candidate-task";
  const actor = rewrite ? "rewrite-writer" : "candidate-writer";
  const at = (tick: number) =>
    new Date(((rewrite ? 86_400 : 0) + tick) * 1000).toISOString();
  const seq = rewrite ? 6 : 4;
  const headers = rewrite ? { "x-todo-contract-major": "1" } : {};
  const credential = {
    id: actor,
    kind: "token",
    name: "m29-task-writer",
    profile: "task-core",
    scope: "read-write",
    revoked_at: null,
    created_at: at(1),
    expires_at: at(720),
  };
  function task(version: number, raw = false) {
    return {
      id,
      title: version === 1 ? original : edited,
      profile_id: "task-core",
      status: "open",
      created_at: at(2),
      updated_at: version === 1 ? at(2) : at(3),
      ...(rewrite && !raw
        ? { version }
        : { entity_version: 1, row_version: version }),
    };
  }
  const received = {
    kind: "TaskEdited",
    task_id: id,
    from_version: 1,
    changes: { title: staleTitle },
    occurred_at: fault === "instant" ? at(5) : at(4),
  };
  const entries = [
    { kind: "TaskCreated", occurred_at: at(2), task: task(1, true) },
    {
      kind: "TaskEdited",
      occurred_at: at(3),
      before: task(1, true),
      after: task(2, true),
    },
    {
      kind: "TaskAttemptRejected",
      occurred_at: at(4),
      attempted_kind: "TaskEdited",
      task_id: id,
      violations: [{ field: "event", code: "conflict", received }],
    },
  ].map((event, i) => ({
    seq:
      seq +
      i +
      (fault === "sequence" && i === 2 ? 1 : 0) +
      (fault === "order" && i === 2 ? -3 : 0),
    actor: fault === "actor" && i === 1 ? "unrelated" : actor,
    profile: "task-core",
    from_version: i === 0 ? null : 1,
    to_version: i === 2 ? null : i + 1,
    outcome: i === 2 ? "rejected" : "committed",
    reason: i === 2 ? "conflict" : null,
    event: {
      entity_version: 1,
      ...event,
      ...(fault === "history-field" ? { unexpected: true } : {}),
    },
  }));
  const calls: string[] = [];
  return {
    calls,
    build: {
      identity: {
        kind: "fixture",
        source: rewrite ? "rewrite Task fixture" : "candidate Task fixture",
      },
      withSession: async (use) => use({}),
      drivers: {
        http: async ({ input }) => {
          const req = readInput(input);
          const path = req.path ?? req.segments?.join("/");
          calls.push(`${req.method} ${path}`);
          const reply = (status: number, body: Schema.Json) => ({
            status,
            contentType: "application/json",
            headers,
            body,
          });
          if (path === "/auth/tokens") {
            expect(req.bearer).toBe("m29-owner");
            return reply(200, [credential]);
          }
          expect(req.bearer).toBe("m29-task-writer");
          if (req.method === "POST")
            return reply(200, {
              ...task(1),
              operation_position: { generation: "initial", seq },
            });
          expect(req.segments?.[3]).toBe(id);
          if (req.segments?.[4] === "history") return reply(200, entries);
          if (req.method === "GET")
            return reply(200, {
              ...task(1),
              ...(fault === "version" && { version: 3 }),
            });
          const data = Schema.decodeUnknownSync(
            Schema.Struct({
              from_version: Schema.Int,
              changes: Schema.Struct({ title: Schema.String }),
            }),
          )(req.json);
          expect(data.from_version).toBe(1);
          if (data.changes.title === staleTitle)
            return reply(409, {
              _tag: "Conflict",
              latest: task(2),
              exit_code: 4,
              exit_meaning: "Conflict",
            });
          return reply(200, {
            ...task(2),
            updated_at: fault === "non-UTC" ? "yesterday" : at(3),
            operation_position: { generation: "initial", seq: seq + 1 },
          });
        },
      },
    } satisfies OracleBuild<object>,
  };
}

it("compares each build's own public actor, Version, clock and sequence with both raw observations retained", async () => {
  const a = fixture(false),
    b = fixture(true);
  const result = await runOracle(scenario, {
    candidate: a.build,
    rewrite: b.build,
  });
  expect(result.kind).toBe("matched");
  expect(result.unwitnessed).toHaveLength(0);
  expect(result.differences.filter((x) => x.kind === "ledger")).toHaveLength(
    19,
  );
  expect(
    result.differences.filter((x) => x.kind === "normalization"),
  ).toHaveLength(0);
  expect(
    result.differences.find(
      (x) => x.step === "create" && x.path === "/body/operation_position/seq",
    ),
  ).toMatchObject({
    candidate: { value: 4 },
    rewrite: { value: 6 },
    kind: "method",
    class: "position-order",
  });
  // The Scenario states the outcome (P1 79f92716, D3): the rewrite is not held to the candidate's numbering, and each position that moved is a record.
  expect(result.methodCounts["position-order"]).toBeGreaterThan(0);
  expect(a.calls).toHaveLength(7);
  expect(b.calls).toHaveLength(7);
});

// "sequence" is not here any more: under the header a gap in the numbering is the build's own (see the two tests at the end).
it.each(["actor", "instant", "non-UTC", "version", "history-field"] as const)(
  "catches a changed %s through the public Oracle",
  async (fault) => {
    const result = await runOracle(scenario, {
      candidate: fixture(false).build,
      rewrite: fixture(true, fault).build,
    });
    expect(result.kind).toBe(
      fault === "history-field" ? "different" : "incomplete",
    );
    if (fault === "version")
      expect(result.rewrite.result).toMatchObject({
        failure: {
          kind: "binding",
          step: "edit",
          fromStep: "show",
          path: "/body/version",
        },
      });
    if (fault === "non-UTC")
      expect(result.rewrite.result).toMatchObject({
        failure: { kind: "binding", step: "edit", path: "/body/updated_at" },
      });
    if (fault === "instant" || fault === "actor") {
      const path =
        fault === "instant"
          ? "/body/2/event/violations/0/received/occurred_at"
          : "/body/1/actor";
      expect(result.rewrite.result).toMatchObject({
        failure: {
          kind: "assertion",
          step: "history",
          differences: expect.arrayContaining([
            expect.objectContaining({ path }),
          ]),
        },
      });
    }
    if (fault === "history-field")
      expect(result.differences).toContainEqual(
        expect.objectContaining({
          kind: "unexpected",
          path: "/body/2/event/unexpected",
        }),
      );
  },
);

it("refuses an unspecified build role, a borrowed Version row and a missing source witness", async () => {
  await expect(runScenario(scenario, fixture(true).build)).rejects.toThrow(
    "requires a buildRole",
  );
  for (const absent of [false, true]) {
    const change = structuredClone(scenario);
    const altered = absent
      ? {
          ...change,
          differences: change.differences?.filter(
            (w) => w.step !== "show" || w.path !== "/body/version",
          ),
        }
      : {
          ...change,
          steps: change.steps.map((s) =>
            s.id !== "edit"
              ? s
              : {
                  ...s,
                  bindings: s.bindings?.map((b) =>
                    b.versionRow
                      ? {
                          ...b,
                          versionRow: "http.task-version.tasks-create.200.body",
                        }
                      : b,
                  ),
                },
          ),
        };
    await expect(
      runOracle(altered, {
        candidate: fixture(false).build,
        rewrite: fixture(true).build,
      }),
    ).rejects.toThrow(
      absent
        ? "complete literal Version witnesses"
        : "outside the Ledger source",
    );
  }
});

it("refuses a sequence offset on a title and same-response equality on an unrelated field", async () => {
  for (const field of ["offset", "equality"]) {
    const altered = {
      ...scenario,
      steps: scenario.steps.map((s) =>
        s.id !== "edit"
          ? s
          : field === "offset"
            ? {
                ...s,
                expect: [
                  ...s.expect,
                  {
                    path: "/body/title",
                    value: null,
                    bindings: [
                      {
                        valuePath: "",
                        step: "create",
                        path: "/body/operation_position/seq",
                        seqOffset: 1,
                      },
                    ],
                  },
                ],
              }
            : {
                ...s,
                equalsCapture: [
                  { path: "/body/title", from: "/body/updated_at" },
                ],
              },
      ),
    };
    await expect(
      runOracle(altered, {
        candidate: fixture(false).build,
        rewrite: fixture(true).build,
      }),
    ).rejects.toThrow(
      field === "offset" ? "sequence destination" : "unregistered equality",
    );
  }
});

// Under `parity: "outcome"` (P1 79f92716, D0b; the header was added to the file in D3): a Task's History is output a client reads, its refused attempts included, so the order
// of its rows binds. The rewrite is not held to the candidate's numbering (4 against 6 here), but a History refusal row placed BEFORE its predecessors is an order break: it was
// `matched` before D0b, because the row was outside the rank domain and a binding rule absorbed its raw difference.

it("under the header, a History refusal row at another number is a position-order record and a gap before it is allowed", async () => {
  for (const fault of [undefined, "sequence"] as const) {
    const result = await runOracle(scenario, {
      candidate: fixture(false).build,
      rewrite: fixture(true, fault).build,
    });
    expect(result.kind, String(fault)).toBe("matched");
    expect(
      result.methodCounts["position-order"],
      String(fault),
    ).toBeGreaterThan(0);
  }
});

it("under the header, a History refusal row placed before its predecessors is `unexpected`, not `matched`", async () => {
  const result = await runOracle(scenario, {
    candidate: fixture(false).build,
    rewrite: fixture(true, "order").build,
  });
  expect(result.kind).toBe("different");
  expect(result.differences).toContainEqual(
    expect.objectContaining({ kind: "unexpected", step: "history" }),
  );
});
