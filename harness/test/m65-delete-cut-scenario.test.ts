import { expect, it } from "@effect/vitest";
import { m63Plan, matchesM63Step } from "../src/oracle-m63-steps.ts";
import { refusalTracker } from "../src/oracle-refusal.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import {
  isCaptureEquality,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import { loadScenario, type ScenarioStep } from "../src/scenario.ts";

const scenario = await loadScenario(
  new URL("../scenarios/http-m65-delete-cut.json", import.meta.url),
);

const find = (name: string) => {
  const found = scenario.steps.find(({ id }) => id === name);
  if (!found) throw new Error(name);
  return found;
};
const value = (name: string, path: string) => {
  const found = find(name).expect.find(
    (entry) => entry.path === path && "value" in entry,
  );
  return found && "value" in found ? found.value : undefined;
};
const length = (name: string, path: string) => {
  const found = find(name).expect.find(
    (entry) => entry.path === path && "arrayLength" in entry,
  );
  return found && "arrayLength" in found ? found.arrayLength : undefined;
};
const boundTo = (name: string, path: string) => {
  const found = find(name).expect.find((entry) => entry.path === path);
  const source = found && "bindings" in found ? found.bindings?.[0] : undefined;
  return source ? [source.step, source.path] : null;
};
const values = (name: string, paths: readonly string[]) =>
  paths.map((path) => value(name, path));
const sum = (count: (s: ScenarioStep) => number) =>
  scenario.steps.reduce((n, each) => n + count(each), 0);
const order = scenario.steps.map(({ id }) => id);

it("plans the 24 steps exactly, and every rule it uses is registered", () => {
  expect(scenario.id).toBe("http-m65-delete-cut");
  expect(order).toEqual([
    "dc-create-b0",
    "dc-create-b1",
    "dc-delete-b1",
    "dc-open-other",
    "dc-ready-other",
    "dc-open-owner",
    "dc-ready-owner",
    "dc-back-other-1",
    "dc-back-other-2",
    "dc-back-other-3",
    "dc-back-other-4",
    "dc-back-owner-1",
    "dc-back-owner-2",
    "dc-back-owner-3",
    "dc-back-owner-4",
    "dc-apply",
    "dc-after-other-1",
    "dc-after-other-2",
    "dc-after-owner-1",
    "dc-after-owner-2",
    "dc-after-owner-3",
    "dc-after-owner-4",
    "dc-read-revoked",
    "dc-rows",
  ]);
  const surfaces: Record<string, number> = {};
  for (const each of scenario.steps) {
    surfaces[each.surface] = (surfaces[each.surface] ?? 0) + 1;
    expect(m63Plan(each.id)).toBeDefined();
    expect(matchesM63Step(each)).toBe(true);
    for (const path of each.capture ?? [])
      expect(registeredCapture(scenario.id, each, path)).toBeDefined();
    for (const { path, from } of each.equalsCapture ?? [])
      expect(isCaptureEquality(scenario.id, each, path, from)).toBe(true);
  }
  expect(surfaces).toEqual({ http: 6, sse: 18 });
  for (const { step: name, path } of scenario.normalize)
    expect(
      registeredNormalization(find(name), path, scenario.id),
    ).toBeDefined();
  expect(oracleRules(scenario).witnesses).toHaveLength(16);
});

it("states what each rule covers", () => {
  expect({
    captures: sum((s) => (s.capture ?? []).length),
    ties: sum((s) => (s.equalsCapture ?? []).length),
    normalizations: scenario.normalize.length,
    expectations: sum((s) => s.expect.length),
    texts: sum((s) => s.expect.filter((entry) => "bytes" in entry).length),
  }).toEqual({
    captures: 10,
    ties: 6,
    normalizations: 2,
    expectations: 489,
    texts: 0,
  });
  // Each id, instant and Actor is captured where it first appears and tied or bound where it shows again.
  expect(
    scenario.steps
      .filter((each) => each.capture || each.equalsCapture)
      .map((each) => [each.id, each.capture ?? [], each.equalsCapture ?? []]),
  ).toEqual([
    [
      "dc-create-b0",
      ["/body/id", "/body/created_at"],
      [{ path: "/body/updated_at", from: "/body/created_at" }],
    ],
    [
      "dc-create-b1",
      ["/body/id", "/body/created_at"],
      [{ path: "/body/updated_at", from: "/body/created_at" }],
    ],
    [
      "dc-delete-b1",
      ["/body/updated_at"],
      [{ path: "/body/deleted_at", from: "/body/updated_at" }],
    ],
    [
      "dc-back-other-1",
      [
        "/frame/data/actor",
        "/frame/data/event/occurred_at",
        "/frame/data/event/credential_id",
      ],
      [],
    ],
    [
      "dc-apply",
      ["/body/profile/created_at"],
      [
        {
          path: "/body/profile/updated_at",
          from: "/body/profile/created_at",
        },
      ],
    ],
    [
      "dc-after-owner-1",
      ["/frame/data/event/occurred_at"],
      [
        {
          path: "/frame/data/event/after/updated_at",
          from: "/frame/data/event/occurred_at",
        },
        {
          path: "/frame/data/event/after/deleted_at",
          from: "/frame/data/event/occurred_at",
        },
      ],
    ],
  ]);
  // The only leaves a build samples on its own clock are the two `generated_at` of the report and of the failure frame.
  expect(scenario.normalize).toEqual([
    { step: "dc-apply", path: "/body/generated_at" },
    {
      step: "dc-after-owner-3",
      path: "/frame/data/0/error/generated_at",
    },
  ]);
});

it("witnesses the header on 7 steps and the Task version on 3, with fixed literals", () => {
  const rows = new Map<string, number>();
  const headerSteps: string[] = [];
  for (const { row, step, path, candidate, rewrite } of scenario.differences ??
    []) {
    rows.set(row, (rows.get(row) ?? 0) + 1);
    if (row === "http.header.contract-major") {
      headerSteps.push(step);
      expect(path).toBe("/headers/x-todo-contract-major");
      expect(candidate).toEqual({ kind: "missing" });
      expect(rewrite).toEqual({ kind: "value", value: "1" });
    }
    // No expectation stands on a witnessed path.
    expect(find(step).expect.some((entry) => entry.path === path)).toBe(false);
  }
  expect(Object.fromEntries(rows)).toEqual({
    "http.header.contract-major": 7,
    "http.task-version.tasks-create.200.body": 6,
    "http.task-version.tasks-delete.200.body": 3,
  });
  // The header of every HTTP reply and of both stream handshakes, and of no frame.
  expect(headerSteps).toEqual([
    "dc-create-b0",
    "dc-create-b1",
    "dc-delete-b1",
    "dc-open-other",
    "dc-open-owner",
    "dc-apply",
    "dc-read-revoked",
  ]);
  const triple = (name: string, row: string) =>
    (scenario.differences ?? [])
      .filter((each) => each.step === name && each.row.includes(row))
      .map(({ path, candidate, rewrite }) => [path, candidate, rewrite]);
  const version = (entity: number, row: number) => [
    [
      "/body/entity_version",
      { kind: "value", value: entity },
      { kind: "missing" },
    ],
    ["/body/row_version", { kind: "value", value: row }, { kind: "missing" }],
    ["/body/version", { kind: "missing" }, { kind: "value", value: row }],
  ];
  expect(triple("dc-create-b0", "tasks-create")).toEqual(version(1, 1));
  expect(triple("dc-create-b1", "tasks-create")).toEqual(version(1, 1));
  expect(triple("dc-delete-b1", "tasks-delete")).toEqual(version(1, 2));
});

it("deletes m65-1 before any stream opens, so one Task is alive at the deletion of the Profile", () => {
  // Candidate 15 and the rewrite delete a Profile's Tasks in ascending id order, which two live Tasks would make random:
  // the order of two or more live Tasks is not what this Scenario shows.
  expect(order.indexOf("dc-delete-b1")).toBeLessThan(
    order.indexOf("dc-open-other"),
  );
  expect(order.indexOf("dc-open-other")).toBeLessThan(
    order.indexOf("dc-apply"),
  );
  // What each HTTP step sends.
  expect(find("dc-create-b0").input).toEqual({
    kind: "request",
    method: "POST",
    segments: ["profiles", "m63-b", "tasks"],
    bearer: "owner",
    json: { title: "m65-0" },
  });
  expect(find("dc-create-b1").input).toEqual({
    kind: "request",
    method: "POST",
    segments: ["profiles", "m63-b", "tasks"],
    bearer: "owner",
    json: { title: "m65-1" },
  });
  expect(find("dc-delete-b1").input).toEqual({
    kind: "request",
    method: "DELETE",
    segments: ["profiles", "m63-b", "tasks", null],
    bearer: "owner",
    query: { from_version: "1" },
  });
  expect(find("dc-apply").input).toEqual({
    kind: "request",
    method: "DELETE",
    segments: ["profiles", "m63-b"],
    bearer: "owner",
    json: { with_tasks: true, dry_run: false },
  });
  expect(find("dc-read-revoked").input).toEqual({
    kind: "request",
    method: "GET",
    segments: ["profiles", "m63-b", "tasks"],
    bearer: "other",
  });
  expect(
    values("dc-create-b0", [
      "/status",
      "/body/title",
      "/body/operation_position/seq",
    ]),
  ).toEqual([200, "m65-0", 7]);
  expect(
    values("dc-create-b1", [
      "/status",
      "/body/title",
      "/body/operation_position/seq",
    ]),
  ).toEqual([200, "m65-1", 8]);
  expect(
    values("dc-delete-b1", [
      "/status",
      "/body/title",
      "/body/dry_run",
      "/body/operation_position/seq",
      "/body/dependency_fingerprint",
    ]),
  ).toEqual([
    200,
    "m65-1",
    false,
    9,
    "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
  ]);
  expect(
    ["/body/tags", "/body/removed_dependencies", "/body/affected_versions"].map(
      (path) => length("dc-delete-b1", path),
    ),
  ).toEqual([0, 0, 0]);
  // The deleted Task is the second Task, by the id of its creation.
  expect(find("dc-delete-b1").bindings).toEqual([
    { inputPath: "/segments/3", step: "dc-create-b1", path: "/body/id" },
  ]);
  expect(boundTo("dc-delete-b1", "/body/id")).toEqual([
    "dc-create-b1",
    "/body/id",
  ]);
  // The deletion of the Profile deletes exactly the one Task that is alive.
  expect(
    values("dc-apply", [
      "/status",
      "/body/dry_run",
      "/body/tasks_affected",
      "/body/access_tokens_revoked",
      "/body/sessions_revoked",
      "/body/operation_position/generation",
      "/body/operation_position/seq",
      "/body/profile/id",
      "/body/profile/name",
    ]),
  ).toEqual([200, false, 1, 1, 0, "initial", 11, "m63-b", "m63-b"]);
});

it("opens the stream of m63-b for the Token and for the Owner and reads each to the end of its backlog", () => {
  for (const [name, bearer, stream] of [
    ["dc-open-other", "other", "other"],
    ["dc-open-owner", "owner", "owner"],
  ] as const) {
    const open = find(name);
    expect(open.surface).toBe("sse");
    expect(open.input).toEqual({
      kind: "open",
      stream,
      segments: ["profiles", "m63-b", "events"],
      bearer,
      timeoutMs: 12000,
    });
    expect(
      values(name, [
        "/kind",
        "/status",
        "/headers/content-type",
        "/headers/cache-control",
      ]),
    ).toEqual(["stream", 200, "text/event-stream", "no-store"]);
    expect(open.expect).toHaveLength(4);
  }
  for (const name of ["dc-ready-other", "dc-ready-owner"])
    expect(find(name).expect).toEqual([
      { path: "/kind", value: "frame" },
      { path: "/frame/event", value: "ready" },
      { path: "/frame/data", value: null },
      { path: "/lastEventId", value: "" },
    ]);
  // The backlog of each stream: the issue of the Token, the two creations, the deletion of m65-1; seq 6 is on neither.
  for (const prefix of ["dc-back-other", "dc-back-owner"]) {
    const frames = [1, 2, 3, 4].map((n) => `${prefix}-${n}`);
    expect(
      frames.map((name) =>
        values(name, [
          "/frame/id",
          "/frame/data/seq",
          "/lastEventId",
          "/frame/data/event/kind",
          "/frame/data/outcome",
          "/frame/data/profile",
          "/frame/data/from_version",
          "/frame/data/to_version",
        ]),
      ),
    ).toEqual([
      ["5", 5, "5", "AuthChanged", "committed", "m63-b", null, null],
      ["7", 7, "7", "TaskCreated", "committed", "m63-b", null, 1],
      ["8", 8, "8", "TaskCreated", "committed", "m63-b", null, 1],
      ["9", 9, "9", "TaskDeleted", "committed", "m63-b", 1, 2],
    ]);
    expect(value(frames[0] ?? "", "/frame/data/event/action")).toBe(
      "issueToken",
    );
    expect(frames.map((name) => value(name, "/frame/event"))).toEqual([
      "operation",
      "operation",
      "operation",
      "operation",
    ]);
    // Each Task of a frame is the Task a create step made; the deletion shows m65-1 at Version 1 then 2.
    expect(boundTo(frames[1] ?? "", "/frame/data/event/task/id")).toEqual([
      "dc-create-b0",
      "/body/id",
    ]);
    expect(boundTo(frames[2] ?? "", "/frame/data/event/task/id")).toEqual([
      "dc-create-b1",
      "/body/id",
    ]);
    for (const side of ["before", "after"])
      expect(boundTo(frames[3] ?? "", `/frame/data/event/${side}/id`)).toEqual([
        "dc-create-b1",
        "/body/id",
      ]);
    expect(
      values(frames[3] ?? "", [
        "/frame/data/event/before/title",
        "/frame/data/event/before/row_version",
        "/frame/data/event/after/row_version",
        "/frame/data/event/after/title",
      ]),
    ).toEqual(["m65-1", 1, 2, "m65-1"]);
    expect(
      boundTo(frames[3] ?? "", "/frame/data/event/after/deleted_at"),
    ).toEqual(["dc-delete-b1", "/body/updated_at"]);
  }
  // The Owner's stream shows the same events: every Actor is the one the Token's first frame captured, and so is
  // the credential id and the instant of the issue.
  expect(boundTo("dc-back-owner-1", "/frame/data/event/credential_id")).toEqual(
    ["dc-back-other-1", "/frame/data/event/credential_id"],
  );
  for (const name of [
    "dc-back-other-2",
    "dc-back-owner-1",
    "dc-after-owner-1",
    "dc-after-owner-2",
  ])
    expect(boundTo(name, "/frame/data/actor")).toEqual([
      "dc-back-other-1",
      "/frame/data/actor",
    ]);
});

it("ends the Token's stream with a revoked failure and no frame of the deletion, and the Owner's with the deletion, a not-found failure and its end", () => {
  // The Token's stream: the failure is the first frame after the deletion.
  expect(
    values("dc-after-other-1", [
      "/kind",
      "/frame/event",
      "/frame/data/0/_tag",
      "/frame/data/0/error/_tag",
      "/frame/data/0/error/message",
      "/frame/data/0/error/exit_code",
      "/frame/data/0/error/exit_meaning",
      "/lastEventId",
    ]),
  ).toEqual([
    "frame",
    "effect/http-api/stream/failure",
    "Fail",
    "Unauthorized",
    "revoked",
    3,
    "not found or auth missing",
    "9",
  ]);
  expect(length("dc-after-other-1", "/frame/data")).toBe(1);
  expect(find("dc-after-other-2").expect).toEqual([
    { path: "/kind", value: "end" },
  ]);
  // The Owner's stream: the deletion of m65-0 (id 10), the ProfileDeleted event (id 11), the failure and the end.
  expect(
    values("dc-after-owner-1", [
      "/frame/id",
      "/frame/data/seq",
      "/frame/data/event/kind",
      "/frame/data/event/before/title",
      "/frame/data/event/after/title",
      "/frame/data/event/before/row_version",
      "/frame/data/event/after/row_version",
      "/frame/data/from_version",
      "/frame/data/to_version",
      "/lastEventId",
    ]),
  ).toEqual(["10", 10, "TaskDeleted", "m65-0", "m65-0", 1, 2, 1, 2, "10"]);
  for (const side of ["before", "after"])
    expect(boundTo("dc-after-owner-1", `/frame/data/event/${side}/id`)).toEqual(
      ["dc-create-b0", "/body/id"],
    );
  expect(
    values("dc-after-owner-2", [
      "/frame/id",
      "/frame/data/seq",
      "/frame/data/event/kind",
      "/frame/data/event/profile/id",
      "/frame/data/event/profile/name",
      "/lastEventId",
    ]),
  ).toEqual(["11", 11, "ProfileDeleted", "m63-b", "m63-b", "11"]);
  expect(length("dc-after-owner-2", "/frame/data/event/access_token_ids")).toBe(
    1,
  );
  expect(
    boundTo("dc-after-owner-2", "/frame/data/event/access_token_ids/0"),
  ).toEqual(["dc-back-other-1", "/frame/data/event/credential_id"]);
  expect(
    boundTo("dc-after-owner-2", "/frame/data/event/profile/created_at"),
  ).toEqual(["dc-apply", "/body/profile/created_at"]);
  expect(
    values("dc-after-owner-3", [
      "/frame/event",
      "/frame/data/0/_tag",
      "/frame/data/0/error/code",
      "/frame/data/0/error/message",
      "/frame/data/0/error/exit_code",
      "/frame/data/0/error/exit_meaning",
      "/lastEventId",
    ]),
  ).toEqual([
    "effect/http-api/stream/failure",
    "Fail",
    "not_found",
    "Profile not found; choose a Profile from GET /profiles",
    3,
    "not found or auth missing",
    "11",
  ]);
  expect(find("dc-after-owner-4").expect).toEqual([
    { path: "/kind", value: "end" },
  ]);
  // Exactly one Task is deleted by the Profile's deletion: the frames between the apply and the ProfileDeleted are that one.
  const after = order.slice(order.indexOf("dc-apply") + 1);
  expect(
    after
      .map((name) => value(name, "/frame/data/event/kind"))
      .filter((kind) => kind === "TaskDeleted"),
  ).toEqual(["TaskDeleted"]);
});

it("shows the two cuts and the read as the revoked Token in the Operation log, and the Owner's row as a plain expectation", () => {
  expect(
    values("dc-read-revoked", [
      "/status",
      "/body/_tag",
      "/body/message",
      "/body/exit_code",
    ]),
  ).toEqual([401, "Unauthorized", "revoked", 3]);
  expect(find("dc-rows").input).toEqual({
    kind: "auth-rejections",
    profile: "m63-b",
  });
  const rows = [0, 1, 2].map((n) =>
    values(
      "dc-rows",
      ["seq", "action", "detail", "outcome", "reason", "actor"].map(
        (key) => `/rows/${n}/${key}`,
      ),
    ),
  );
  expect(rows).toEqual([
    [12, "authenticate", "revoked", "rejected", "auth", "credential-1"],
    [13, "authenticate", "profile_deleted", "rejected", "auth", "credential-2"],
    [14, "read", "revoked", "rejected", "auth", "credential-1"],
  ]);
  expect(length("dc-rows", "/rows")).toBe(3);
  // The Owner's cut is a plain expectation: no Ledger witness stands on the rows.
  expect(
    (scenario.differences ?? []).filter(({ step }) => step === "dc-rows"),
  ).toEqual([]);
});

it("opts in to parity of outcome: the rows are the build's own, each of the three refusals needs one, and no window step starts the arm early in a minute", () => {
  expect(scenario.parity).toBe("outcome");
  // A refusal row is one per (actor, Profile, action, detail, minute), so a minute boundary changes a count the Oracle no longer compares: the arm needs no window.
  expect(
    scenario.steps.filter(
      (each) => (each.input as { kind?: unknown }).kind === "auth-window",
    ),
  ).toEqual([]);
  // The candidate is still held to its literal rows, and the Oracle to a row for each of the three refusals the server answered:
  // the Token's request (dc-read-revoked), the Token's stream cut (dc-after-other-1) and the Owner's stream after the deletion (dc-after-owner-3).
  expect(
    scenario.steps
      .filter(({ expect: expected }) =>
        expected.some(
          (entry) =>
            entry.path === "/body/message" &&
            "value" in entry &&
            entry.value === "revoked",
        ),
      )
      .map(({ id }) => id),
  ).toEqual(["dc-read-revoked"]);
  expect(value("dc-after-other-1", "/frame/data/0/error/message")).toBe(
    "revoked",
  );
  expect(value("dc-after-owner-3", "/frame/data/0/error/message")).toBe(
    "Profile not found; choose a Profile from GET /profiles",
  );
});

// The candidate's own literal expectations are a recording of what it showed: replayed as observations, they say which refusals the tracker stamps and what
// the rows of `dc-rows` cover.
function observedFrom(step: ScenarioStep) {
  const root: Record<string, unknown> = {};
  for (const entry of step.expect) {
    if (!("value" in entry)) continue;
    const segments = entry.path
      .split("/")
      .slice(1)
      .map((each) => each.replaceAll("~1", "/").replaceAll("~0", "~"));
    let at: Record<string, unknown> = root;
    segments.forEach((name, index) => {
      if (index === segments.length - 1) {
        at[name] = entry.value;
        return;
      }
      const next = segments[index + 1] ?? "";
      at[name] ??= /^\d+$/u.test(next) ? [] : {};
      at = at[name] as Record<string, unknown>;
    });
  }
  return root as never;
}

function replay(rows: (observed: ReturnType<typeof observedFrom>) => unknown) {
  const run = refusalTracker();
  for (const each of scenario.steps) {
    const observed = observedFrom(each);
    run.observe(
      each,
      each.input,
      each.id === "dc-rows" ? (rows(observed) as never) : observed,
    );
  }
  return run;
}

it("stamps the three refusals the cut shows, under m63-b, and the candidate's three rows cover them", () => {
  const run = replay((observed) => observed);
  expect(run.reads()).toEqual([{ step: "dc-rows", missing: [] }]);
  expect(run.unjudged()).toEqual([]);
  // No row at all: all three server-reached refusals are missing, each named by its step.
  const none = replay(() => ({ rows: [] }));
  expect(none.reads()).toEqual([
    {
      step: "dc-rows",
      missing: [
        { step: "dc-after-other-1", actor: "unknown", profile: "m63-b" },
        { step: "dc-after-owner-3", actor: "credential", profile: "m63-b" },
        { step: "dc-read-revoked", actor: "unknown", profile: "m63-b" },
      ],
    },
  ]);
});

it("says what a row covers: one credential row under m63-b covers all three, so the check is existence per (actor class, Profile) and no more", () => {
  const one = replay((observed) => ({
    rows: [(observed as { rows: unknown[] }).rows[0]],
  }));
  expect(one.reads()).toEqual([{ step: "dc-rows", missing: [] }]);
});
