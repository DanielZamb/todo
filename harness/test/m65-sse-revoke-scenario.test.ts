import { expect, it } from "@effect/vitest";
import { m63Plan, matchesM63Step } from "../src/oracle-m63-steps.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import {
  isCaptureEquality,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import { loadScenario, type ScenarioStep } from "../src/scenario.ts";

const scenario = await loadScenario(
  new URL("../scenarios/http-m65-sse-revoke.json", import.meta.url),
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
const values = (name: string, paths: readonly string[]) =>
  paths.map((path) => value(name, path));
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
const sum = (count: (s: ScenarioStep) => number) =>
  scenario.steps.reduce((n, each) => n + count(each), 0);
const order = scenario.steps.map(({ id }) => id);
const frame = [
  "/frame/id",
  "/frame/data/seq",
  "/lastEventId",
  "/frame/data/event/kind",
  "/frame/data/outcome",
  "/frame/data/profile",
];

it("plans the 34 steps exactly, and every rule it uses is registered", () => {
  expect(scenario.id).toBe("http-m65-sse-revoke");
  expect(order).toEqual([
    "sr-create-a0",
    "sr-window",
    "sr-open-reader",
    "sr-ready-reader",
    "sr-open-owner-a",
    "sr-ready-owner-a",
    "sr-back-reader-1",
    "sr-back-reader-2",
    "sr-back-reader-3",
    "sr-back-owner-a-1",
    "sr-back-owner-a-2",
    "sr-back-owner-a-3",
    "sr-fence-1",
    "sr-live-reader",
    "sr-live-owner-a",
    "sr-revoke-reader",
    "sr-after-reader-1",
    "sr-after-reader-2",
    "sr-fence-2",
    "sr-live-owner-a-2",
    "sr-open-revoked",
    "sr-open-none",
    "sr-open-other-profile",
    "sr-open-absent",
    "sr-ready-absent",
    "sr-open-bad-client",
    "sr-open-wrong-case",
    "sr-open-client-electron",
    "sr-ready-client-electron",
    "sr-open-client-swiftui",
    "sr-ready-client-swiftui",
    "sr-open-client-cli",
    "sr-ready-client-cli",
    "sr-rows",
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
  expect(surfaces).toEqual({ http: 6, sse: 28 });
  for (const { step: name, path } of scenario.normalize)
    expect(
      registeredNormalization(find(name), path, scenario.id),
    ).toBeDefined();
  expect(oracleRules(scenario).witnesses).toHaveLength(24);
});

it("states what each rule covers", () => {
  expect({
    captures: sum((s) => (s.capture ?? []).length),
    ties: sum((s) => (s.equalsCapture ?? []).length),
    normalizations: scenario.normalize.length,
    expectations: sum((s) => s.expect.length),
    texts: sum((s) => s.expect.filter((entry) => "bytes" in entry).length),
  }).toEqual({
    captures: 11,
    ties: 3,
    normalizations: 0,
    expectations: 411,
    texts: 0,
  });
  expect(
    scenario.steps
      .filter((each) => each.capture || each.equalsCapture)
      .map((each) => [each.id, each.capture ?? [], each.equalsCapture ?? []]),
  ).toEqual([
    [
      "sr-create-a0",
      ["/body/id", "/body/created_at"],
      [{ path: "/body/updated_at", from: "/body/created_at" }],
    ],
    [
      "sr-back-reader-1",
      [
        "/frame/data/actor",
        "/frame/data/event/occurred_at",
        "/frame/data/event/credential_id",
      ],
      [],
    ],
    [
      "sr-back-reader-2",
      ["/frame/data/event/occurred_at", "/frame/data/event/credential_id"],
      [],
    ],
    [
      "sr-fence-1",
      ["/body/id", "/body/created_at"],
      [{ path: "/body/updated_at", from: "/body/created_at" }],
    ],
    [
      "sr-fence-2",
      ["/body/id", "/body/created_at"],
      [{ path: "/body/updated_at", from: "/body/created_at" }],
    ],
  ]);
});

it("witnesses the header on 15 steps and the Task version on 3, with fixed literals", () => {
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
    expect(find(step).expect.some((entry) => entry.path === path)).toBe(false);
  }
  expect(Object.fromEntries(rows)).toEqual({
    "http.header.contract-major": 15,
    "http.task-version.tasks-create.200.body": 9,
  });
  // Every HTTP reply and every handshake, a stream or a refusal, and no frame.
  expect(headerSteps).toEqual([
    "sr-create-a0",
    "sr-open-reader",
    "sr-open-owner-a",
    "sr-fence-1",
    "sr-revoke-reader",
    "sr-fence-2",
    "sr-open-revoked",
    "sr-open-none",
    "sr-open-other-profile",
    "sr-open-absent",
    "sr-open-bad-client",
    "sr-open-wrong-case",
    "sr-open-client-electron",
    "sr-open-client-swiftui",
    "sr-open-client-cli",
  ]);
  const triple = (name: string) =>
    (scenario.differences ?? [])
      .filter((each) => each.step === name && each.row.includes("tasks-create"))
      .map(({ path, candidate, rewrite }) => [path, candidate, rewrite]);
  for (const name of ["sr-create-a0", "sr-fence-1", "sr-fence-2"])
    expect(triple(name)).toEqual([
      [
        "/body/entity_version",
        { kind: "value", value: 1 },
        { kind: "missing" },
      ],
      ["/body/row_version", { kind: "value", value: 1 }, { kind: "missing" }],
      ["/body/version", { kind: "missing" }, { kind: "value", value: 1 }],
    ]);
});

it("makes the Task of m63-a before any stream opens, at position 7", () => {
  expect(find("sr-create-a0").input).toEqual({
    kind: "request",
    method: "POST",
    segments: ["profiles", "m63-a", "tasks"],
    bearer: "owner",
    json: { title: "m65-sr-0" },
  });
  expect(
    values("sr-create-a0", [
      "/status",
      "/body/title",
      "/body/status",
      "/body/operation_position/generation",
      "/body/operation_position/seq",
    ]),
  ).toEqual([200, "m65-sr-0", "open", "initial", 7]);
});

it("opens the reader's and the Owner's streams of m63-a, and each backlog holds only the Profile's own entries", () => {
  expect(find("sr-open-reader").input).toEqual({
    kind: "open",
    stream: "reader",
    segments: ["profiles", "m63-a", "events"],
    timeoutMs: 12000,
    bearer: "reader",
  });
  expect(find("sr-open-owner-a").input).toEqual({
    kind: "open",
    stream: "owner-a",
    segments: ["profiles", "m63-a", "events"],
    timeoutMs: 12000,
    bearer: "owner",
  });
  for (const name of ["sr-open-reader", "sr-open-owner-a"])
    expect(
      values(name, [
        "/kind",
        "/status",
        "/headers/content-type",
        "/headers/cache-control",
      ]),
    ).toEqual(["stream", 200, "text/event-stream", "no-store"]);
  for (const name of ["sr-ready-reader", "sr-ready-owner-a"])
    expect(find(name).expect).toEqual([
      { path: "/kind", value: "frame" },
      { path: "/frame/event", value: "ready" },
      { path: "/frame/data", value: null },
      { path: "/lastEventId", value: "" },
    ]);
  // Ids 3 and 4 are the issue of the writer's and the reader's Tokens of m63-a, 7 the Task: the issue of the Token of m63-b
  // (5), the unscoped Token (6, no Profile) and the setup entries (1, 2) are in neither stream.
  for (const prefix of ["sr-back-reader", "sr-back-owner-a"]) {
    expect([1, 2, 3].map((n) => values(`${prefix}-${n}`, frame))).toEqual([
      ["3", 3, "3", "AuthChanged", "committed", "m63-a"],
      ["4", 4, "4", "AuthChanged", "committed", "m63-a"],
      ["7", 7, "7", "TaskCreated", "committed", "m63-a"],
    ]);
    for (const n of [1, 2])
      expect(value(`${prefix}-${n}`, "/frame/data/event/action")).toBe(
        "issueToken",
      );
    expect(boundTo(`${prefix}-3`, "/frame/data/event/task/id")).toEqual([
      "sr-create-a0",
      "/body/id",
    ]);
  }
  // Every frame of the Owner's stream has the Actor the reader's first frame captured.
  for (const name of [
    "sr-back-reader-2",
    "sr-back-reader-3",
    "sr-back-owner-a-1",
    "sr-back-owner-a-2",
    "sr-back-owner-a-3",
    "sr-live-reader",
    "sr-live-owner-a",
    "sr-live-owner-a-2",
  ])
    expect(boundTo(name, "/frame/data/actor")).toEqual([
      "sr-back-reader-1",
      "/frame/data/actor",
    ]);
  // The Owner's stream shows the same two Tokens as the reader's: the credential ids are the reader's captures.
  expect(
    boundTo("sr-back-owner-a-1", "/frame/data/event/credential_id"),
  ).toEqual(["sr-back-reader-1", "/frame/data/event/credential_id"]);
  expect(
    boundTo("sr-back-owner-a-2", "/frame/data/event/credential_id"),
  ).toEqual(["sr-back-reader-2", "/frame/data/event/credential_id"]);
  // A write after the opens is the very next frame of each stream, at position 8.
  expect(value("sr-fence-1", "/body/operation_position/seq")).toBe(8);
  for (const name of ["sr-live-reader", "sr-live-owner-a"]) {
    expect(values(name, frame)).toEqual([
      "8",
      8,
      "8",
      "TaskCreated",
      "committed",
      "m63-a",
    ]);
    expect(boundTo(name, "/frame/data/event/task/id")).toEqual([
      "sr-fence-1",
      "/body/id",
    ]);
  }
});

it("wakes the reader's stream by a direct revoke alone, and leaves the Owner's stream no frame for it", () => {
  expect(find("sr-revoke-reader").input).toEqual({
    kind: "request",
    method: "DELETE",
    segments: ["auth", "tokens", "m63-reader"],
    bearer: "owner",
  });
  expect(
    values("sr-revoke-reader", ["/status", "/contentType", "/body"]),
  ).toEqual([204, null, null]);
  // The reader's stream: the typed failure, then the end, with no write between the revoke and them.
  expect(
    values("sr-after-reader-1", [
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
    "8",
  ]);
  expect(length("sr-after-reader-1", "/frame/data")).toBe(1);
  expect(find("sr-after-reader-2").expect).toEqual([
    { path: "/kind", value: "end" },
  ]);
  // The revoke (position 9) and the reader's cut (10) leave no frame on the Owner's stream: the next one is the next write, 11.
  expect(value("sr-fence-2", "/body/operation_position/seq")).toBe(11);
  expect(values("sr-live-owner-a-2", frame)).toEqual([
    "11",
    11,
    "11",
    "TaskCreated",
    "committed",
    "m63-a",
  ]);
  expect(boundTo("sr-live-owner-a-2", "/frame/data/event/task/id")).toEqual([
    "sr-fence-2",
    "/body/id",
  ]);
  expect(order.indexOf("sr-revoke-reader") + 1).toBe(
    order.indexOf("sr-after-reader-1"),
  );
});

it("observes the handshake errors apart from the stream, each with its own status and body", () => {
  const refusal = [
    "/kind",
    "/status",
    "/headers/content-type",
    "/body/_tag",
    "/body/message",
    "/body/exit_code",
    "/body/exit_meaning",
  ];
  const json = "application/json";
  const text = "not found or auth missing";
  const invalid =
    "Invalid request headers; check the endpoint schema and retry.";
  expect(values("sr-open-revoked", refusal)).toEqual([
    "response",
    401,
    json,
    "Unauthorized",
    "revoked",
    3,
    text,
  ]);
  expect(values("sr-open-none", refusal)).toEqual([
    "response",
    401,
    json,
    "Unauthorized",
    "invalid_credential",
    3,
    text,
  ]);
  expect(values("sr-open-other-profile", refusal)).toEqual([
    "response",
    403,
    json,
    "Forbidden",
    "profile_scope",
    3,
    text,
  ]);
  expect(values("sr-open-bad-client", refusal)).toEqual([
    "response",
    400,
    json,
    "BadRequest",
    invalid,
    2,
    "validation or usage",
  ]);
  expect(values("sr-open-wrong-case", refusal)).toEqual([
    "response",
    400,
    json,
    "BadRequest",
    invalid,
    2,
    "validation or usage",
  ]);
  // Who asks, on which stream, with which header.
  expect(find("sr-open-revoked").input).toMatchObject({
    bearer: "reader",
    segments: ["profiles", "m63-a", "events"],
  });
  expect(find("sr-open-none").input).not.toHaveProperty("bearer");
  expect(find("sr-open-other-profile").input).toMatchObject({
    bearer: "writer",
    segments: ["profiles", "m63-b", "events"],
  });
  expect(find("sr-open-bad-client").input).toMatchObject({
    bearer: "owner",
    headers: { "x-todo-client": "bogus" },
  });
  expect(find("sr-open-wrong-case").input).toMatchObject({
    bearer: "owner",
    headers: { "x-todo-client": "Electron" },
  });
  // An absent Profile's stream opens: a stream, not a refusal.
  expect(
    values("sr-open-absent", [
      "/kind",
      "/status",
      "/headers/content-type",
      "/headers/cache-control",
    ]),
  ).toEqual(["stream", 200, "text/event-stream", "no-store"]);
  expect(find("sr-open-absent").input).toMatchObject({
    stream: "absent",
    bearer: "owner",
    segments: ["profiles", "never-present", "events"],
  });
  // The authorized stream of that absent Profile is ready: its first frame is `ready`, with null data and no id.
  expect(find("sr-ready-absent").input).toEqual({
    kind: "read",
    stream: "absent",
  });
  expect(find("sr-ready-absent").expect).toEqual([
    { path: "/kind", value: "frame" },
    { path: "/frame/event", value: "ready" },
    { path: "/frame/data", value: null },
    { path: "/lastEventId", value: "" },
  ]);
});

it("opens a ready stream for each accepted client value, and the rows leave one cut and one refusal", () => {
  for (const client of ["electron", "swiftui", "cli"]) {
    expect(find(`sr-open-client-${client}`).input).toMatchObject({
      bearer: "owner",
      segments: ["profiles", "m63-a", "events"],
      headers: { "x-todo-client": client },
    });
    expect(
      values(`sr-open-client-${client}`, [
        "/kind",
        "/status",
        "/headers/content-type",
        "/headers/cache-control",
      ]),
    ).toEqual(["stream", 200, "text/event-stream", "no-store"]);
    expect(find(`sr-ready-client-${client}`).expect).toEqual([
      { path: "/kind", value: "frame" },
      { path: "/frame/event", value: "ready" },
      { path: "/frame/data", value: null },
      { path: "/lastEventId", value: "" },
    ]);
  }
  expect(find("sr-rows").input).toEqual({
    kind: "auth-rejections",
    profile: "m63-a",
  });
  const rows = [0, 1].map((n) =>
    values(
      "sr-rows",
      ["seq", "action", "detail", "outcome", "reason", "actor"].map(
        (key) => `/rows/${n}/${key}`,
      ),
    ),
  );
  expect(rows).toEqual([
    [10, "authenticate", "revoked", "rejected", "auth", "credential-1"],
    [12, "authenticate", "invalid_credential", "rejected", "auth", "anonymous"],
  ]);
  expect(length("sr-rows", "/rows")).toBe(2);
});
