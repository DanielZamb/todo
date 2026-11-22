import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import { readHttpInput } from "../src/http/request.ts";
import { loadScenario, type OracleBuild, runOracle } from "../src/index.ts";

const scenario = await loadScenario(
  new URL("../scenarios/m7-9-missing-targets.json", import.meta.url),
);
const profile = "missing-target";
const missing = "08020321-1e05-4dcb-be8c-9b69eb14f051";
const recovery = `Run todo list --profile ${profile} --prefix ${missing} for this Profile, or todo lookup --prefix ${missing} across Profiles this credential can access. HTTP: GET /profiles/${profile}/tasks?prefix=${missing} or GET /tasks/lookup?prefix=${missing}. Mutations need the full Task id and an explicit Profile.`;
const kinds = [
  "TaskEdited",
  "TaskDeleted",
  "TaskCompleted",
  "TaskCancelled",
  "TaskReopened",
];
type Fault =
  | "nested-instant"
  | "invalid-UTC"
  | "extra-key"
  | "extra-row"
  | "early-seq";

function build(rewrite: boolean, fault?: Fault): OracleBuild<object> {
  const side = rewrite ? "rewrite" : "candidate";
  const seq = rewrite ? 31 : 8;
  const at = (tick: number) => new Date((seq + tick) * 1000).toISOString();
  const actor = `${side}-writer`;
  let historyReads = 0;
  const task = {
    id: `${side}-anchor`,
    profile_id: profile,
    title: "Missing target sequence anchor",
    status: "open",
    created_at: at(1),
    updated_at: at(1),
    ...(rewrite ? { version: 1 } : { entity_version: 1, row_version: 1 }),
  };
  const reply = (status: number, body: Schema.Json) => ({
    status,
    body,
    contentType: "application/json",
    headers: rewrite ? { "x-todo-contract-major": "1" } : {},
  });
  return {
    identity: { kind: "fixture", source: side },
    withSession: async (use) => use({}),
    drivers: {
      http: async ({ input }) => {
        const request = readHttpInput(input);
        if (request.kind !== "request")
          throw new Error("Expected a buffered HTTP request");
        if (request.path === "/auth/tokens")
          return reply(200, [
            {
              id: actor,
              kind: "token",
              name: "m79-task-writer",
              scope: "read-write",
              profile,
              created_at: at(0),
              expires_at: at(900),
              revoked_at: null,
            },
          ]);
        if (request.path.endsWith("/history")) {
          historyReads++;
          const rows = kinds.map((kind, i) => {
            const instant =
              fault === "invalid-UTC" && i === 3
                ? "2025-02-30T12:00:00Z"
                : at(i + 2);
            return {
              seq:
                seq +
                i +
                1 +
                (fault === "early-seq" && historyReads === 1 && i === 0
                  ? 1
                  : 0),
              actor,
              profile,
              from_version: 1,
              to_version: null,
              outcome: "rejected",
              reason: "profile_mismatch",
              event: {
                kind: "TaskAttemptRejected",
                entity_version: 1,
                task_id: missing,
                attempted_kind: kind,
                occurred_at: instant,
                violations: [
                  {
                    code: "profile_mismatch",
                    field: "event",
                    received: {
                      kind,
                      task_id: missing,
                      occurred_at:
                        fault === "nested-instant" && i === 4 ? at(2) : instant,
                      ...(fault === "extra-key" && i === 1
                        ? { from_version: 1 }
                        : {}),
                    },
                  },
                ],
              },
            };
          });
          return reply(
            200,
            fault === "extra-row" ? rows.concat(rows.slice(0, 1)) : rows,
          );
        }
        if (request.path.includes(missing))
          return reply(404, {
            _tag: "NotFound",
            message: `Task not found in Profile ${profile} (${profile}). ${recovery}`,
            details: {
              profile: { id: profile, name: profile },
              task_id: missing,
              recovery,
            },
            exit_code: 3,
            exit_meaning: "not found or auth missing",
          });
        if (request.method === "POST")
          return reply(200, {
            ...task,
            operation_position: { generation: "initial", seq },
          });
        return reply(200, task);
      },
    },
  };
}

it("matches all five public refusal records across different actors, UTC instants and starting sequences", async () => {
  const result = await runOracle(scenario, {
    candidate: build(false),
    rewrite: build(true),
  });
  expect(result.kind).toBe("matched");
  expect(result.unwitnessed).toHaveLength(0);
  expect(result.differences.filter((x) => x.kind === "ledger")).toHaveLength(
    17,
  );
  expect(
    result.differences
      .filter((x) => x.kind === "capture" && x.step === "history")
      .map((x) => x.path),
  ).toEqual(kinds.map((_, i) => `/body/${i}/event/occurred_at`));
});

it.each([
  [
    "nested-instant",
    "history",
    "/body/4/event/violations/0/received/occurred_at",
  ],
  ["invalid-UTC", "history", "/body/3/event/occurred_at"],
  ["extra-key", "history-literals", "/body"],
  ["extra-row", "history-literals", "/body"],
] as const)(
  "rejects %s even if both builds exhibit it",
  async (fault, step, path) => {
    const r = await runOracle(scenario, {
      candidate: build(false, fault),
      rewrite: build(true, fault),
    });
    expect(r.kind).toBe("incomplete");
    const failure =
      fault === "invalid-UTC"
        ? { kind: "binding", step, path }
        : {
            kind: "assertion",
            step,
            differences: expect.arrayContaining([
              expect.objectContaining({ path }),
            ]),
          };
    expect(r.candidate.result).toMatchObject({ failure });
    expect(r.rewrite.result).toMatchObject({ failure });
  },
);

// The Scenario states the outcome (`parity: "outcome"`, P1 79f92716 D3). The candidate is the reference, so its own numbering is still held to the literal: a candidate whose
// first History row is early fails its run. The rewrite is not held to the candidate's numbers, so an early row on the rewrite alone is caught by the Oracle's order check instead.
it("holds the candidate to its own numbering, and catches an early row on the rewrite as an order break", async () => {
  const candidate = await runOracle(scenario, {
    candidate: build(false, "early-seq"),
    rewrite: build(true),
  });
  expect(candidate.kind).toBe("incomplete");
  expect(candidate.candidate.result).toMatchObject({
    failure: {
      kind: "assertion",
      step: "history",
      differences: expect.arrayContaining([
        expect.objectContaining({ path: "/body/0/seq" }),
      ]),
    },
  });
  const rewrite = await runOracle(scenario, {
    candidate: build(false),
    rewrite: build(true, "early-seq"),
  });
  expect(rewrite.kind).toBe("different");
  expect(rewrite.differences).toContainEqual(
    expect.objectContaining({
      kind: "unexpected",
      step: "history",
      path: "/body/0/seq",
    }),
  );
});

it("records the starting sequences as position-order records and nothing else", async () => {
  const result = await runOracle(scenario, {
    candidate: build(false),
    rewrite: build(true),
  });
  expect(result.methodCounts["position-order"]).toBeGreaterThan(0);
  expect(result.differences.filter((x) => x.kind === "unexpected")).toEqual([]);
});

it.each([
  "scenario",
  "step",
  "status",
  "operation",
  "row five",
  "other row",
] as const)("refuses a capture borrowed by %s", async (change) => {
  const data =
    change === "step"
      ? JSON.parse(
          JSON.stringify(scenario, (key, value: unknown) =>
            (key === "step" || key === "id") && value === "history"
              ? "unrelated-step"
              : value,
          ),
        )
      : {
          ...scenario,
          id: change === "scenario" ? "unrelated-history" : scenario.id,
          steps: scenario.steps.map((s) => {
            if (s.id !== "history") return s;
            const from = "/body/0/event/occurred_at",
              destination = "/body/0/event/violations/0/received/occurred_at";
            return {
              ...s,
              ...(change === "operation" && {
                input: { kind: "request", method: "GET", path: "/health" },
              }),
              ...(change === "status" && {
                expect: s.expect.map((e) =>
                  e.path === "/status" ? { path: "/status", value: 404 } : e,
                ),
              }),
              ...(change === "row five" && {
                capture: [...(s.capture ?? []), "/body/5/event/occurred_at"],
                equalsCapture: [
                  ...(s.equalsCapture ?? []),
                  {
                    from: "/body/5/event/occurred_at",
                    path: "/body/5/event/violations/0/received/occurred_at",
                  },
                ],
              }),
              ...(change === "other row" && {
                equalsCapture: s.equalsCapture?.map((e) =>
                  e.path === destination
                    ? { ...e, from: from.replace("/0/", "/1/") }
                    : e,
                ),
              }),
            };
          }),
        };
  await expect(
    runOracle(data, { candidate: build(false), rewrite: build(true) }),
  ).rejects.toThrow(/no capture registered|unregistered equality/u);
});
