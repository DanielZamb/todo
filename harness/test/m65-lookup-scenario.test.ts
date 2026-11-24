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
  new URL("../scenarios/http-m65-lookup.json", import.meta.url),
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
const sum = (count: (s: ScenarioStep) => number) =>
  scenario.steps.reduce((n, each) => n + count(each), 0);
const range = (profile: string) =>
  Array.from(
    { length: 14 },
    (_, at) => `lk-create-${profile}-${String(at).padStart(2, "0")}`,
  );

it("plans the 80 steps exactly, and every rule it uses is registered", () => {
  expect(scenario.id).toBe("http-m65-lookup");
  expect(scenario.steps.map(({ id }) => id)).toEqual([
    ...range("a"),
    ...range("b"),
    "lk-complete-a-01",
    "lk-delete-a-02",
    "lk-complete-b-01",
    "lk-delete-b-02",
    "lk-full-a00-owner",
    "lk-full-a00-writer",
    "lk-full-a00-reader",
    "lk-full-a00-other",
    "lk-full-a00-unscoped",
    "lk-full-a00-unscoped-read",
    "lk-full-b00-owner",
    "lk-full-b00-writer",
    "lk-full-b00-other",
    "lk-full-b00-unscoped-read",
    "lk-full-a01-done",
    "lk-full-a02-deleted",
    "lk-full-b02-deleted",
    "lk-full-a03-no-project",
    "lk-no-match-absent-valid",
    "lk-no-match-hyphen",
    "lk-no-match-hyphens-36",
    "lk-no-match-leading-dash-hex",
    "lk-bad-empty",
    "lk-bad-non-hex",
    "lk-bad-hex-and-g",
    "lk-bad-space",
    "lk-bad-37-chars",
    "lk-bad-percent",
    "lk-bad-unicode-digits",
    "lk-bad-dots",
    "lk-bad-absent",
    "lk-bad-twice",
    "lk-bad-no-bearer",
    "lk-unknown-param",
    "lk-upper-param",
    "lk-method-post",
    "lk-method-put",
    "lk-method-patch",
    "lk-method-delete",
    "lk-model-shared-owner",
    "lk-model-shared-upper-owner",
    "lk-model-shared-unscoped",
    "lk-model-shared-unscoped-read",
    "lk-model-shared-writer",
    "lk-model-shared-other",
    "lk-model-nine-owner",
    "lk-cred-none",
    "lk-cred-malformed",
    "lk-cred-session-shaped",
    "lk-revoke-reader",
    "lk-cred-revoked",
    "lk-rows",
  ]);
  for (const each of scenario.steps) {
    expect(m63Plan(each.id)).toBeDefined();
    expect(matchesM63Step(each)).toBe(true);
    for (const path of each.capture ?? [])
      expect(registeredCapture(scenario.id, each, path)).toBeDefined();
    for (const { path, from } of each.equalsCapture ?? [])
      expect(isCaptureEquality(scenario.id, each, path, from)).toBe(true);
  }
  for (const { step: name, path } of scenario.normalize)
    expect(
      registeredNormalization(find(name), path, scenario.id),
    ).toBeDefined();
  expect(oracleRules(scenario).witnesses).toHaveLength(168);
});

it("states what each rule covers", () => {
  expect({
    captures: sum((s) => (s.capture ?? []).length),
    ties: sum((s) => (s.equalsCapture ?? []).length),
    normalizations: scenario.normalize.length,
    expectations: sum((s) => s.expect.length),
  }).toEqual({ captures: 60, ties: 32, normalizations: 8, expectations: 908 });
  // Only the two Projects' ids, which no later reply shows, and the instant of each 400 a probe arm reads.
  expect(scenario.normalize).toEqual([
    { step: "lk-create-a-00", path: "/body/project_id" },
    { step: "lk-create-b-00", path: "/body/project_id" },
    ...[
      "lk-unknown-param",
      "lk-upper-param",
      "lk-method-post",
      "lk-method-put",
      "lk-method-patch",
      "lk-method-delete",
    ].map((step) => ({ step, path: "/body/generated_at" })),
  ]);
  for (const { step: name, path } of scenario.normalize.slice(0, 2))
    expect(
      registeredNormalization(find(name), path, scenario.id)?.valueType,
    ).toBe("UUID");
  for (const { step: name, path } of scenario.normalize.slice(2))
    expect(
      registeredNormalization(find(name), path, scenario.id)?.valueType,
    ).toBe("RFC 3339 UTC instant");
  // The 28 creates capture their id and creation instant; each completion or deletion captures its own update.
  for (const name of [...range("a"), ...range("b")]) {
    expect(find(name).capture).toEqual(["/body/id", "/body/created_at"]);
    expect(find(name).equalsCapture).toEqual([
      { path: "/body/updated_at", from: "/body/created_at" },
    ]);
  }
  for (const name of [
    "lk-complete-a-01",
    "lk-delete-a-02",
    "lk-complete-b-01",
    "lk-delete-b-02",
  ])
    expect(find(name).capture).toEqual(["/body/updated_at"]);
  // No byte comparison and no raw text anywhere: the lookups show allocated ids by binding only.
  expect(sum((s) => s.expect.filter((e) => "bytes" in e).length)).toBe(0);
});

it("witnesses the contract header on 72 steps and the Task version on 32, with fixed literals", () => {
  const rows = new Map<string, number>();
  const headerSteps = new Set<string>();
  for (const { row, step, path, candidate, rewrite } of scenario.differences ??
    []) {
    rows.set(row, (rows.get(row) ?? 0) + 1);
    if (row === "http.header.contract-major") {
      headerSteps.add(step);
      expect(path).toBe("/headers/x-todo-contract-major");
      expect(candidate).toEqual({ kind: "missing" });
      expect(rewrite).toEqual({ kind: "value", value: "1" });
    }
  }
  expect(Object.fromEntries(rows)).toEqual({
    "http.header.contract-major": 72,
    "http.task-version.tasks-create.200.body": 84,
    "http.task-version.tasks-transition.200.body": 6,
    "http.task-version.tasks-delete.200.body": 6,
  });
  // Every step that shows an HTTP reply, and no audit or model step.
  expect(headerSteps.size).toBe(72);
  for (const each of scenario.steps) {
    const input = each.input as { kind: string };
    expect(headerSteps.has(each.id)).toBe(
      input.kind === "request" || input.kind === "probe",
    );
  }
  const triple = (name: string) =>
    (scenario.differences ?? [])
      .filter(
        ({ step, row }) => step === name && row.startsWith("http.task-version"),
      )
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
  for (const name of [...range("a"), ...range("b")])
    expect(triple(name)).toEqual(version(1, 1));
  for (const name of [
    "lk-complete-a-01",
    "lk-delete-a-02",
    "lk-complete-b-01",
    "lk-delete-b-02",
  ])
    expect(triple(name)).toEqual(version(1, 2));
  // The two Profiles' completed and deleted Tasks are the second and third of each.
  expect(find("lk-complete-a-01").bindings).toEqual([
    { inputPath: "/segments/3", step: "lk-create-a-01", path: "/body/id" },
  ]);
  expect(find("lk-delete-a-02").bindings).toEqual([
    { inputPath: "/segments/3", step: "lk-create-a-02", path: "/body/id" },
  ]);
  expect(value("lk-complete-a-01", "/body/status")).toBe("done");
  // The deletion is a real one (not a dry run), over a Task with no Dependency: the fingerprint is that of an empty list.
  expect(value("lk-delete-a-02", "/body/dry_run")).toBe(false);
  expect(value("lk-delete-a-02", "/body/dependency_fingerprint")).toBe(
    "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
  );
  expect(length("lk-delete-a-02", "/body/removed_dependencies")).toBe(0);
  expect(value("lk-delete-a-02", "/status")).toBe(200);
});

it("stands the 32 writes at consecutive positions, which the credential rows follow", () => {
  const writes = [
    ...range("a"),
    ...range("b"),
    "lk-complete-a-01",
    "lk-delete-a-02",
    "lk-complete-b-01",
    "lk-delete-b-02",
  ];
  expect(
    writes.map((name) => value(name, "/body/operation_position/seq")),
  ).toEqual(Array.from({ length: 32 }, (_, at) => 8 + at));
  for (const name of writes)
    expect(value(name, "/body/operation_position/generation")).toBe("initial");
  // The first rejection row stands at the position after the last write; the revoke takes the next one.
  expect(value("lk-rows", "/rows/0/seq")).toBe(40);
});

it("shows each caller the Tasks it may see, by full id, bound to the reply that made the Task", () => {
  const found = (
    name: string,
    profile: string,
    title: string,
    project: string | null,
  ) => {
    expect(value(name, "/status")).toBe(200);
    expect(length(name, "/body")).toBe(1);
    expect(value(name, "/body/0/profile/id")).toBe(profile);
    expect(value(name, "/body/0/profile/name")).toBe(profile);
    expect(value(name, "/body/0/title")).toBe(title);
    expect(value(name, "/body/0/project")).toBe(project);
  };
  const none = (name: string) => {
    expect(value(name, "/status")).toBe(200);
    expect(length(name, "/body")).toBe(0);
  };
  // Task a-00 (in m63-a, with a Project): the Owner, the writer, the reader and both unscoped Tokens see it, the other Profile's Token does not.
  for (const who of ["owner", "writer", "reader", "unscoped", "unscoped-read"])
    found(`lk-full-a00-${who}`, "m63-a", "lk-a-00", "m65-project");
  none("lk-full-a00-other");
  // Task b-00 (in m63-b): the Owner, its own Token and the unscoped read-only Token do; the writer of m63-a does not.
  for (const who of ["owner", "other", "unscoped-read"])
    found(`lk-full-b00-${who}`, "m63-b", "lk-b-00", "m65-project-b");
  none("lk-full-b00-writer");
  // A completed Task is found; a deleted one, in either Profile, is not; a Task without a Project has a null one.
  found("lk-full-a01-done", "m63-a", "lk-a-01", null);
  none("lk-full-a02-deleted");
  none("lk-full-b02-deleted");
  found("lk-full-a03-no-project", "m63-a", "lk-a-03", null);
  // Each found Task's id is the one the same build returned when it made it, and each lookup's prefix is that id.
  const made = new Map([
    ["lk-full-a00", "lk-create-a-00"],
    ["lk-full-b00", "lk-create-b-00"],
    ["lk-full-a01", "lk-create-a-01"],
    ["lk-full-a02", "lk-create-a-02"],
    ["lk-full-b02", "lk-create-b-02"],
    ["lk-full-a03", "lk-create-a-03"],
  ]);
  for (const each of scenario.steps.filter(({ id }) =>
    id.startsWith("lk-full-"),
  )) {
    const maker = made.get(each.id.slice(0, 11));
    expect(each.bindings).toEqual([
      { inputPath: "/query/prefix", step: maker, path: "/body/id" },
    ]);
    if (length(each.id, "/body") === 1)
      expect(boundTo(each.id, "/body/0/task_id")).toEqual([maker, "/body/id"]);
  }
  // A prefix that matches nothing.
  for (const name of [
    "lk-no-match-absent-valid",
    "lk-no-match-hyphen",
    "lk-no-match-hyphens-36",
    "lk-no-match-leading-dash-hex",
  ])
    none(name);
});

it("refuses a prefix the grammar does not allow, and a query or method the route does not take, as candidate 15 does", () => {
  const invalid = "Invalid request query; check the endpoint schema and retry.";
  for (const name of [
    "lk-bad-empty",
    "lk-bad-non-hex",
    "lk-bad-hex-and-g",
    "lk-bad-space",
    "lk-bad-37-chars",
    "lk-bad-percent",
    "lk-bad-unicode-digits",
    "lk-bad-dots",
    "lk-bad-absent",
    "lk-bad-twice",
    "lk-bad-no-bearer",
  ]) {
    expect(value(name, "/status")).toBe(400);
    expect(value(name, "/body/_tag")).toBe("BadRequest");
    expect(value(name, "/body/message")).toBe(invalid);
    expect(value(name, "/body/exit_code")).toBe(2);
    expect(value(name, "/body/exit_meaning")).toBe("validation or usage");
  }
  // The probe arms: the statuses a probe may see are named, and the message is each build's own.
  const arms = {
    "lk-unknown-param": ["GET", "limit"],
    "lk-upper-param": ["GET", "PREFIX"],
    "lk-method-post": ["POST", "prefix"],
    "lk-method-put": ["PUT", "prefix"],
    "lk-method-patch": ["PATCH", "prefix"],
    "lk-method-delete": ["DELETE", "prefix"],
  } as const;
  for (const [name, [method, key]] of Object.entries(arms)) {
    const input = find(name).input as Record<string, unknown>;
    expect(input.kind).toBe("probe");
    expect(input.method).toBe(method);
    expect(input.statuses).toEqual([400]);
    expect(value(name, "/status")).toBe(400);
    expect(value(name, "/body/code")).toBe("invalid_query");
    expect(value(name, "/body/message")).toBe(
      `Unknown query parameter: ${key}`,
    );
    expect(value(name, "/body/exit_code")).toBe(2);
    expect(value(name, "/body/generated_at")).toBeUndefined();
  }
});

it("answers the seven model arms with the same booleans, and says when two Profiles share the answer", () => {
  const arms = {
    "lk-model-shared-owner": true,
    "lk-model-shared-upper-owner": true,
    "lk-model-shared-unscoped": true,
    "lk-model-shared-unscoped-read": true,
    "lk-model-shared-writer": false,
    "lk-model-shared-other": false,
    "lk-model-nine-owner": false,
  } as const;
  for (const [name, twoProfiles] of Object.entries(arms)) {
    expect(find(name).expect.map(({ path }) => path)).toEqual([
      "/status",
      "/array",
      "/shapeKeys",
      "/orderedByNameIdTask",
      "/equalsModel",
      "/atLeastTwoProfiles",
    ]);
    expect(value(name, "/status")).toBe(200);
    for (const path of [
      "/array",
      "/shapeKeys",
      "/orderedByNameIdTask",
      "/equalsModel",
    ])
      expect(value(name, path)).toBe(true);
    expect(value(name, "/atLeastTwoProfiles")).toBe(twoProfiles);
    // Each model carries the 28 Tasks of the world, every id bound to the reply that made it, in order.
    const slots = (find(name).bindings ?? []).filter(({ inputPath }) =>
      inputPath.startsWith("/world/"),
    );
    expect(slots.map(({ inputPath }) => inputPath)).toEqual(
      Array.from({ length: 28 }, (_, at) => `/world/${at}/id`),
    );
    expect(slots.map(({ step }) => step)).toEqual([
      ...range("a"),
      ...range("b"),
    ]);
    expect(slots.every(({ path }) => path === "/body/id")).toBe(true);
  }
  // The derived prefix: nine characters of the id of Task a-03.
  expect(find("lk-model-nine-owner").bindings?.at(-1)).toEqual({
    inputPath: "/prefix/from",
    step: "lk-create-a-03",
    path: "/body/id",
  });
  expect(find("lk-model-nine-owner").bindings).toHaveLength(29);
});

it("writes two rejection rows for the credential arms, at the positions both builds give them", () => {
  const order = scenario.steps.map(({ id }) => id);
  // `lk-window` once opened the arm early in a UTC minute, so the three anonymous refusals (one repeated key) filed one row on each build. The Scenario states the outcome now
  // (P1 79f92716, D2): the rewrite's rows are its own, and the candidate's literal rows below describe the candidate.
  expect(order).not.toContain("lk-window");
  expect(order.indexOf("lk-cred-none")).toBeGreaterThan(0);
  expect(order.at(-1)).toBe("lk-rows");
  for (const [name, message] of [
    ["lk-cred-none", "invalid_credential"],
    ["lk-cred-malformed", "invalid_credential"],
    ["lk-cred-session-shaped", "invalid_credential"],
    ["lk-cred-revoked", "revoked"],
  ] as const) {
    expect(value(name, "/status")).toBe(401);
    expect(value(name, "/body/_tag")).toBe("Unauthorized");
    expect(value(name, "/body/message")).toBe(message);
    expect(value(name, "/body/exit_code")).toBe(3);
  }
  // The Token of the reader is revoked by the Owner between them.
  expect(find("lk-revoke-reader").input).toMatchObject({
    method: "DELETE",
    segments: ["auth", "tokens", "m63-reader"],
    bearer: "owner",
  });
  expect(value("lk-revoke-reader", "/status")).toBe(204);
  // The three arms with no valid credential leave one row between them, the revoked Token one, and a refused query none.
  expect(length("lk-rows", "/rows")).toBe(2);
  expect(
    ["seq", "profile", "action", "detail", "outcome", "reason", "actor"].map(
      (key) => [0, 1].map((at) => value("lk-rows", `/rows/${at}/${key}`)),
    ),
  ).toEqual([
    [40, 42],
    [null, null],
    ["read", "read"],
    ["invalid_credential", "revoked"],
    ["rejected", "rejected"],
    ["auth", "auth"],
    ["anonymous", "credential-1"],
  ]);
});
