import { expect, it } from "@effect/vitest";
import { dailySeqPaths } from "../ledger/witness-specs-snapshots.ts";
import {
  m63CliPlan,
  m63Plan,
  matchesM63Step,
} from "../src/oracle-m63-steps.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import {
  isCaptureEquality,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import { loadScenario, type ScenarioStep } from "../src/scenario.ts";

const scenario = await loadScenario(
  new URL("../scenarios/http-m65-delete-rules.json", import.meta.url),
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
const sum = (count: (s: ScenarioStep) => number) =>
  scenario.steps.reduce((n, each) => n + count(each), 0);

it("plans the 49 steps exactly, and every rule it uses is registered", () => {
  expect(scenario.id).toBe("http-m65-delete-rules");
  expect(scenario.steps.map(({ id }) => id)).toEqual([
    "dr-create-a0",
    "dr-create-b0",
    "dr-create-b1",
    "dr-create-b2",
    "dr-delete-b2",
    "dr-init-d",
    "dr-window",
    "dr-auth-none",
    "dr-auth-malformed",
    "dr-auth-session-shaped",
    "dr-auth-owner",
    "dr-auth-writer",
    "dr-auth-reader",
    "dr-auth-other",
    "dr-auth-unscoped",
    "dr-auth-unscoped-read",
    "dr-revoke-reader",
    "dr-auth-revoked",
    "dr-rows-auth",
    "dr-body-missing",
    "dr-body-empty-object",
    "dr-body-only-with-tasks",
    "dr-body-only-dry-run",
    "dr-body-string-booleans",
    "dr-body-numbers",
    "dr-body-null-fields",
    "dr-body-null-body",
    "dr-body-array-body",
    "dr-body-extra-field",
    "dr-body-invalid-json",
    "dr-body-bad-no-bearer",
    "dr-body-text-plain",
    "dr-query-unknown",
    "dr-path-none",
    "dr-path-space",
    "dr-path-encoded-slash",
    "dr-path-long",
    "dr-method-get",
    "dr-method-post",
    "dr-method-put",
    "dr-method-patch",
    "dr-missing-dry",
    "dr-missing-apply",
    "dr-notempty-b-dry",
    "dr-notempty-b-apply",
    "dr-notempty-a-dry",
    "dr-notempty-a-apply",
    "dr-empty-d-dry",
    "dr-files",
  ]);
  for (const each of scenario.steps) {
    expect(
      each.surface === "cli" ? m63CliPlan(each.id) : m63Plan(each.id),
    ).toBeDefined();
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
  expect(oracleRules(scenario).witnesses).toHaveLength(61);
});

it("states what each rule covers", () => {
  expect({
    captures: sum((s) => (s.capture ?? []).length),
    ties: sum((s) => (s.equalsCapture ?? []).length),
    normalizations: scenario.normalize.length,
    expectations: sum((s) => s.expect.length),
  }).toEqual({ captures: 9, ties: 7, normalizations: 19, expectations: 395 });
  const kinds: Record<string, number> = {};
  for (const { step: name, path } of scenario.normalize) {
    const type = registeredNormalization(
      find(name),
      path,
      scenario.id,
    )?.valueType;
    kinds[type ?? "none"] = (kinds[type ?? "none"] ?? 0) + 1;
  }
  expect(kinds).toEqual({
    UUID: 3,
    "RFC 3339 UTC instant": 15,
    "positive integer schema version": 1,
  });
  // The Scenario deletes nothing: no step applies a deletion, and every request is a dry run or a refusal.
  for (const each of scenario.steps) {
    const input = each.input as {
      method?: string;
      json?: { dry_run?: unknown };
    };
    if (input.method === "DELETE" && input.json && "dry_run" in input.json)
      expect(
        input.json.dry_run === true || value(each.id, "/status") !== 200,
      ).toBe(true);
  }
  expect(find("dr-init-d").input).toEqual({
    argv: ["init", "--profile", "m63-d", "--format", "json"],
    output: "json",
  });
});

it("witnesses the contract header on 45 steps, the Task version on 5 and the daily Snapshot's position on one, with fixed literals", () => {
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
    if (row === "http.snapshots.daily-after-init") {
      expect(dailySeqPaths.some(([at, p]) => at === step && p === path)).toBe(
        true,
      );
      expect([step, path]).toEqual(["dr-files", "/snapshots/0/seq"]);
      expect(candidate).toEqual({ kind: "value", value: 0 });
      expect(rewrite).toEqual({ kind: "value", value: 1 });
    }
  }
  expect(Object.fromEntries(rows)).toEqual({
    "http.header.contract-major": 45,
    "http.task-version.tasks-create.200.body": 12,
    "http.task-version.tasks-delete.200.body": 3,
    "http.snapshots.daily-after-init": 1,
  });
  // Every step that shows an HTTP reply, and neither the CLI step, the audit steps nor the listing.
  for (const each of scenario.steps) {
    const input = each.input as { kind?: string };
    expect(headerSteps.has(each.id)).toBe(
      input.kind === "request" || input.kind === "probe",
    );
  }
  // The daily Snapshot's position stands without an expectation where its witness is; its other fields are literal.
  expect(find("dr-files").expect.map(({ path }) => path)).toEqual([
    "/files",
    "/snapshots/0/reason",
    "/snapshots/0/rows",
    "/snapshots/0/checksumMatches",
    "/snapshots/0/sizeMatches",
    "/snapshots/0/pathMatches",
    "/snapshots",
  ]);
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
  for (const name of [
    "dr-create-a0",
    "dr-create-b0",
    "dr-create-b1",
    "dr-create-b2",
  ])
    expect(triple(name)).toEqual(version(1, 1));
  expect(triple("dr-delete-b2")).toEqual(version(1, 2));
});

it("refuses every caller but the Owner, and the Owner's dry run asks nothing of the Profile", () => {
  for (const name of [
    "dr-auth-none",
    "dr-auth-malformed",
    "dr-auth-session-shaped",
  ]) {
    expect(value(name, "/status")).toBe(401);
    expect(value(name, "/body/_tag")).toBe("Unauthorized");
    expect(value(name, "/body/message")).toBe("invalid_credential");
    expect(value(name, "/body/exit_code")).toBe(3);
  }
  for (const who of [
    "writer",
    "reader",
    "other",
    "unscoped",
    "unscoped-read",
  ]) {
    const name = `dr-auth-${who}`;
    expect(value(name, "/status")).toBe(403);
    expect(value(name, "/body/_tag")).toBe("Forbidden");
    expect(value(name, "/body/message")).toBe("owner_required");
  }
  expect(value("dr-auth-revoked", "/status")).toBe(401);
  expect(value("dr-auth-revoked", "/body/message")).toBe("revoked");
  expect(value("dr-revoke-reader", "/status")).toBe(204);
  // The Owner's dry run of m63-b: two visible Tasks and one Token of its own, no Session.
  expect(value("dr-auth-owner", "/status")).toBe(200);
  expect(
    [
      "/body/profile/id",
      "/body/dry_run",
      "/body/tasks_affected",
      "/body/sessions_revoked",
      "/body/access_tokens_revoked",
    ].map((path) => value("dr-auth-owner", path)),
  ).toEqual(["m63-b", true, 2, 0, 1]);
  // A window comes before the first credential arm, so no row can straddle a minute.
  const order = scenario.steps.map(({ id }) => id);
  expect(order.indexOf("dr-window")).toBeLessThan(
    order.indexOf("dr-auth-none"),
  );
  expect(value("dr-window", "/ready")).toBe(true);
});

it("writes one rejection row for each caller and reason, at the positions both builds give them", () => {
  const fields = [
    "seq",
    "profile",
    "action",
    "detail",
    "outcome",
    "reason",
    "actor",
  ];
  expect(length("dr-rows-auth", "/rows")).toBe(7);
  expect(
    Array.from({ length: 7 }, (_, at) =>
      fields.map((key) => value("dr-rows-auth", `/rows/${at}/${key}`)),
    ),
  ).toEqual([
    // The three arms with no valid credential leave one row between them.
    [
      13,
      "m63-b",
      "deleteProfile",
      "invalid_credential",
      "rejected",
      "auth",
      "anonymous",
    ],
    [
      14,
      "m63-b",
      "deleteProfile",
      "owner_required",
      "rejected",
      "auth",
      "credential-1",
    ],
    [
      15,
      "m63-b",
      "deleteProfile",
      "owner_required",
      "rejected",
      "auth",
      "credential-2",
    ],
    [
      16,
      "m63-b",
      "deleteProfile",
      "owner_required",
      "rejected",
      "auth",
      "credential-3",
    ],
    [
      17,
      "m63-b",
      "deleteProfile",
      "owner_required",
      "rejected",
      "auth",
      "credential-4",
    ],
    [
      18,
      "m63-b",
      "deleteProfile",
      "owner_required",
      "rejected",
      "auth",
      "credential-5",
    ],
    // The revoke is position 19; the revoked reader is the second credential of the list.
    [
      20,
      "m63-b",
      "deleteProfile",
      "revoked",
      "rejected",
      "auth",
      "credential-2",
    ],
  ]);
});

it("refuses a body that is not exactly the two booleans, before the credential is read", () => {
  const invalid =
    "Invalid request payload; check the endpoint schema and retry.";
  for (const name of [
    "dr-body-missing",
    "dr-body-empty-object",
    "dr-body-only-with-tasks",
    "dr-body-only-dry-run",
    "dr-body-string-booleans",
    "dr-body-numbers",
    "dr-body-null-fields",
    "dr-body-null-body",
    "dr-body-array-body",
    "dr-body-invalid-json",
    "dr-body-bad-no-bearer",
  ]) {
    expect(value(name, "/status")).toBe(400);
    expect(value(name, "/body/_tag")).toBe("BadRequest");
    expect(value(name, "/body/message")).toBe(invalid);
    expect(value(name, "/body/exit_code")).toBe(2);
  }
  // The body with no bearer is refused as a body, so no row is written for it: the list above ends at the rows read.
  expect(find("dr-body-bad-no-bearer").input).not.toHaveProperty("bearer");
  // An extra field is ignored.
  expect(value("dr-body-extra-field", "/status")).toBe(200);
  expect(value("dr-body-extra-field", "/body/dry_run")).toBe(true);
  expect(value("dr-body-extra-field", "/body/tasks_affected")).toBe(2);
  // Another media type is a 415, an unknown query parameter a 400 of its own; both name their statuses.
  expect(find("dr-body-text-plain").input).toMatchObject({
    kind: "probe",
    statuses: [415],
  });
  expect(value("dr-body-text-plain", "/status")).toBe(415);
  expect(value("dr-body-text-plain", "/body/code")).toBe(
    "unsupported_media_type",
  );
  expect(value("dr-body-text-plain", "/body/message")).toBe(
    "Request bodies must be application/json",
  );
  expect(find("dr-query-unknown").input).toMatchObject({
    kind: "probe",
    statuses: [400],
    query: { force: "1" },
  });
  expect(value("dr-query-unknown", "/body/code")).toBe("invalid_query");
  expect(value("dr-query-unknown", "/body/message")).toBe(
    "Unknown query parameter: force",
  );
});

it("answers the odd paths and the four other methods with a 404, and the three rules in their order", () => {
  for (const name of ["dr-path-none", "dr-path-long"]) {
    expect(value(name, "/status")).toBe(404);
    expect(value(name, "/contentType")).toBeNull();
  }
  for (const name of [
    "dr-method-get",
    "dr-method-post",
    "dr-method-put",
    "dr-method-patch",
  ]) {
    expect(value(name, "/status")).toBe(404);
    expect(value(name, "/contentType")).toBeNull();
  }
  const notFound = "Profile not found; run todo profile list";
  for (const name of [
    "dr-path-space",
    "dr-path-encoded-slash",
    "dr-missing-dry",
    "dr-missing-apply",
  ]) {
    expect(value(name, "/status")).toBe(404);
    expect(value(name, "/body/code")).toBe("not_found");
    expect(value(name, "/body/message")).toBe(notFound);
    expect(value(name, "/body/exit_code")).toBe(3);
  }
  // A Profile with Tasks is refused with the count and the plural, dry and apply alike; m63-a has one, m63-b two.
  for (const [name, count, text] of [
    [
      "dr-notempty-b-dry",
      2,
      "Profile has 2 visible Tasks; use --with-tasks to delete them recoverably first",
    ],
    [
      "dr-notempty-b-apply",
      2,
      "Profile has 2 visible Tasks; use --with-tasks to delete them recoverably first",
    ],
    [
      "dr-notempty-a-dry",
      1,
      "Profile has 1 visible Task; use --with-tasks to delete it recoverably first",
    ],
    [
      "dr-notempty-a-apply",
      1,
      "Profile has 1 visible Task; use --with-tasks to delete it recoverably first",
    ],
  ] as const) {
    expect(value(name, "/status")).toBe(422);
    expect(value(name, "/body/code")).toBe("profile_not_empty");
    expect(value(name, "/body/message")).toBe(text);
    expect(value(name, "/body/details/visible_task_count")).toBe(count);
    expect(value(name, "/body/exit_code")).toBe(2);
  }
  // The deleted Task of m63-b does not count; the empty Profile m63-d is a 200 dry run with nothing to affect.
  expect(
    [
      "/status",
      "/body/profile/id",
      "/body/dry_run",
      "/body/tasks_affected",
      "/body/access_tokens_revoked",
    ].map((path) => value("dr-empty-d-dry", path)),
  ).toEqual([200, "m63-d", true, 0, 0]);
  // After all of them, the Snapshot folder holds the daily Snapshot alone: no refusal and no dry run took one.
  expect(value("dr-files", "/files")).toBe(2);
  expect(length("dr-files", "/snapshots")).toBe(1);
  expect(value("dr-files", "/snapshots/0/reason")).toBe("daily");
  expect(value("dr-files", "/snapshots/0/rows")).toBe(0);
});

it("binds the one deletion of its setup to the Task it made, and the listing to a Task of its own", () => {
  expect(find("dr-delete-b2").bindings).toEqual([
    { inputPath: "/segments/3", step: "dr-create-b2", path: "/body/id" },
  ]);
  expect(find("dr-files").bindings).toEqual([
    { inputPath: "/task", step: "dr-create-a0", path: "/body/id" },
  ]);
  for (const name of ["dr-create-a0", "dr-create-b2"])
    expect(find(name).capture).toEqual(["/body/id", "/body/created_at"]);
  for (const name of ["dr-create-b0", "dr-create-b1"])
    expect(find(name).capture).toEqual(["/body/created_at"]);
});
