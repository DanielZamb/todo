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
  new URL("../scenarios/http-m65-delete.json", import.meta.url),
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
const order = scenario.steps.map(({ id }) => id);

it("plans the 47 steps exactly, and every rule it uses is registered", () => {
  expect(scenario.id).toBe("http-m65-delete");
  expect(order).toEqual([
    "dl-create-b0",
    "dl-create-b1",
    "dl-create-b2",
    "dl-create-a0",
    "dl-delete-b2",
    "dl-files-before",
    "dl-dry",
    "dl-files-dry",
    "dl-other-profiles-before",
    "dl-window",
    "dl-apply",
    "dl-files-after",
    "dl-other-after",
    "dl-writer-profiles",
    "dl-unscoped-profiles",
    "dl-owner-profiles",
    "dl-again-apply",
    "dl-again-dry",
    "dl-restore-dry",
    "dl-restore-apply",
    "dl-owner-profiles-restored",
    "dl-other-restored",
    "dl-owner-b0-restored",
    "dl-files-restored",
    "dl-delete-second",
    "dl-files-second",
    "dl-last-with-tasks-dry",
    "dl-last-with-tasks-apply",
    "dl-last-without-tasks-dry",
    "dl-last-without-tasks-apply",
    "dl-files-end",
    "dl-gone-tasks",
    "dl-gone-show",
    "dl-gone-history",
    "dl-gone-catalog",
    "dl-gone-projects",
    "dl-gone-create",
    "dl-gone-unscoped-tasks",
    "dl-matrix-batch-dry",
    "dl-matrix-batch-apply",
    "dl-matrix-import-empty-dry",
    "dl-matrix-import-empty-apply",
    "dl-matrix-import-new-dry",
    "dl-matrix-import-new-apply",
    "dl-files-matrix",
    "dl-init-b-again",
    "dl-profiles-end",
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
  expect(oracleRules(scenario).witnesses).toHaveLength(63);
});

it("states what each rule covers", () => {
  expect({
    captures: sum((s) => (s.capture ?? []).length),
    ties: sum((s) => (s.equalsCapture ?? []).length),
    normalizations: scenario.normalize.length,
    expectations: sum((s) => s.expect.length),
  }).toEqual({ captures: 19, ties: 9, normalizations: 50, expectations: 554 });
  // The one byte expectation: the second deletion's report carries the generation the Restore started.
  const texts = scenario.steps.flatMap((each) =>
    each.expect.flatMap((entry) =>
      "bytes" in entry ? [`${each.id}${entry.path}`] : [],
    ),
  );
  expect(texts).toEqual([
    "dl-delete-second/body/operation_position/generation",
  ]);
  expect(
    find("dl-delete-second").expect.find(
      (entry) => entry.path === "/body/operation_position/generation",
    ),
  ).toEqual({
    path: "/body/operation_position/generation",
    bytes: [
      { step: "dl-restore-apply", path: "/body/operation_position/generation" },
    ],
  });
  // The Restore states its generation twice, one captured and the other tied to it.
  expect(find("dl-restore-apply").capture).toContain(
    "/body/operation_position/generation",
  );
  expect(find("dl-restore-apply").equalsCapture).toContainEqual({
    path: "/body/generation",
    from: "/body/operation_position/generation",
  });
  // The safety Snapshot's own digest, size and copy are normalized, not compared.
  const restored = scenario.normalize
    .filter(({ step }) => step === "dl-restore-apply")
    .map(({ path }) => path)
    .filter((path) => path.startsWith("/body/safety_snapshot/"));
  expect([...restored].sort()).toEqual(
    [
      "/body/safety_snapshot/size",
      "/body/safety_snapshot/sha256",
      "/body/safety_snapshot/path",
      "/body/safety_snapshot/created_at",
      "/body/safety_snapshot/schema_version",
    ].sort(),
  );
});

it("witnesses the header on 38 steps, the Task version on 6 and the daily Snapshot's position at its seven listings, with fixed literals", () => {
  const rows = new Map<string, number>();
  const daily: [string, string][] = [];
  for (const { row, step, path, candidate, rewrite } of scenario.differences ??
    []) {
    rows.set(row, (rows.get(row) ?? 0) + 1);
    if (row === "http.header.contract-major") {
      expect(path).toBe("/headers/x-todo-contract-major");
      expect(candidate).toEqual({ kind: "missing" });
      expect(rewrite).toEqual({ kind: "value", value: "1" });
    }
    if (row === "http.snapshots.daily-after-init") {
      daily.push([step, path]);
      expect(candidate).toEqual({ kind: "value", value: 0 });
      expect(rewrite).toEqual({ kind: "value", value: 1 });
      expect(value(step, path)).toBeUndefined();
    }
  }
  expect(Object.fromEntries(rows)).toEqual({
    "http.header.contract-major": 38,
    "http.task-version.tasks-create.200.body": 12,
    "http.task-version.tasks-delete.200.body": 3,
    "http.task-version.tasks-show.200.body": 3,
    "http.snapshots.daily-after-init": 7,
  });
  // Each Task a step shows has candidate 15's two fields at the one Version, and the rewrite's `version` at it.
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
  for (const name of [
    "dl-create-b0",
    "dl-create-b1",
    "dl-create-b2",
    "dl-create-a0",
  ])
    expect(triple(name, "tasks-create")).toEqual(version(1, 1));
  expect(triple("dl-delete-b2", "tasks-delete")).toEqual(version(1, 2));
  expect(triple("dl-owner-b0-restored", "tasks-show")).toEqual(version(1, 1));
  // The daily Snapshot stands at the index each listing gives it: 0, 0, 1, 2, 3, 3, 3.
  expect(daily).toEqual([
    ["dl-files-before", "/snapshots/0/seq"],
    ["dl-files-dry", "/snapshots/0/seq"],
    ["dl-files-after", "/snapshots/1/seq"],
    ["dl-files-restored", "/snapshots/2/seq"],
    ["dl-files-second", "/snapshots/3/seq"],
    ["dl-files-end", "/snapshots/3/seq"],
    ["dl-files-matrix", "/snapshots/3/seq"],
  ]);
  for (const [step, path] of daily)
    expect(dailySeqPaths.some(([at, p]) => at === step && p === path)).toBe(
      true,
    );
  // Every step that shows an HTTP reply, and none that is a listing, an audit window or the CLI step.
  const headerSteps = new Set(
    (scenario.differences ?? [])
      .filter(({ row }) => row === "http.header.contract-major")
      .map(({ step }) => step),
  );
  for (const each of scenario.steps) {
    const input = each.input as { kind?: string };
    expect(headerSteps.has(each.id)).toBe(
      input.kind === "request" || input.kind === "probe",
    );
  }
});

it("takes the Snapshot at the cut, lists each copy by its reason, rows and position, and binds each to the reply that made it", () => {
  // The dry run touches nothing; the apply deletes two Tasks, revokes the one Token and sits at position 14.
  expect(
    [
      "/status",
      "/body/dry_run",
      "/body/tasks_affected",
      "/body/access_tokens_revoked",
    ].map((path) => value("dl-dry", path)),
  ).toEqual([200, true, 2, 1]);
  expect(
    find("dl-dry").expect.some(({ path }) =>
      path.includes("operation_position"),
    ),
  ).toBe(false);
  expect(
    [
      "/body/operation_position/generation",
      "/body/operation_position/seq",
      "/body/dry_run",
      "/body/tasks_affected",
      "/body/sessions_revoked",
      "/body/access_tokens_revoked",
    ].map((path) => value("dl-apply", path)),
  ).toEqual(["initial", 14, false, 2, 0, 1]);
  const listing = (name: string, count: number) =>
    Array.from({ length: count }, (_, at) => [
      value(name, `/snapshots/${at}/reason`),
      value(name, `/snapshots/${at}/rows`),
      value(name, `/snapshots/${at}/seq`),
    ]);
  expect(value("dl-files-before", "/files")).toBe(2);
  expect(listing("dl-files-before", 1)).toEqual([["daily", 0, undefined]]);
  expect(listing("dl-files-dry", 1)).toEqual([["daily", 0, undefined]]);
  expect(value("dl-files-after", "/files")).toBe(4);
  expect(listing("dl-files-after", 2)).toEqual([
    ["before Profile delete m63-b", 1, 11],
    ["daily", 0, undefined],
  ]);
  expect(value("dl-files-restored", "/files")).toBe(7);
  expect(listing("dl-files-restored", 3)).toEqual([
    ["pre-restore", 1, 15],
    ["before Profile delete m63-b", 1, 11],
    ["daily", 0, undefined],
  ]);
  for (const name of ["dl-files-second", "dl-files-end", "dl-files-matrix"]) {
    expect(value(name, "/files")).toBe(9);
    expect(listing(name, 4)).toEqual([
      ["before Profile delete m63-b", 1, 13],
      ["pre-restore", 1, 15],
      ["before Profile delete m63-b", 1, 11],
      ["daily", 0, undefined],
    ]);
  }
  // Every listed copy is whole: its checksum, size and path are the manifest's own, in every listing.
  for (const [name, count] of [
    ["dl-files-before", 1],
    ["dl-files-dry", 1],
    ["dl-files-after", 2],
    ["dl-files-restored", 3],
    ["dl-files-second", 4],
    ["dl-files-end", 4],
    ["dl-files-matrix", 4],
  ] as const) {
    expect(length(name, "/snapshots")).toBe(count);
    for (let at = 0; at < count; at++)
      for (const field of ["checksumMatches", "sizeMatches", "pathMatches"])
        expect(value(name, `/snapshots/${at}/${field}`)).toBe(true);
  }
  // The newest copy of the first listing after the apply is the one the Restore uses, and the safety copy is the Restore's own.
  expect(boundTo("dl-restore-dry", "/body/id")).toEqual([
    "dl-files-after",
    "/snapshots/0/id",
  ]);
  expect(boundTo("dl-restore-apply", "/body/id")).toEqual([
    "dl-files-after",
    "/snapshots/0/id",
  ]);
  expect(boundTo("dl-files-restored", "/snapshots/0/id")).toEqual([
    "dl-restore-apply",
    "/body/safety_snapshot/id",
  ]);
  expect(find("dl-restore-apply").bindings).toEqual([
    {
      inputPath: "/segments/1",
      step: "dl-files-after",
      path: "/snapshots/0/id",
    },
  ]);
  for (const name of [
    "dl-files-before",
    "dl-files-after",
    "dl-files-restored",
    "dl-files-second",
    "dl-files-end",
    "dl-files-matrix",
  ])
    expect(find(name).bindings).toEqual([
      { inputPath: "/task", step: "dl-create-b0", path: "/body/id" },
    ]);
});

it("refuses the revoked Token, keeps the others, and says a deleted Profile is not there", () => {
  for (const name of ["dl-other-after", "dl-other-restored"]) {
    expect(value(name, "/status")).toBe(401);
    expect(value(name, "/body/_tag")).toBe("Unauthorized");
    expect(value(name, "/body/message")).toBe("revoked");
  }
  // The Token of m63-b saw its own Profile before; after, the writer, unscoped and Owner lists show m63-a alone.
  expect(value("dl-other-profiles-before", "/body/0/id")).toBe("m63-b");
  expect(value("dl-other-profiles-before", "/body/0/visible_task_count")).toBe(
    2,
  );
  for (const name of [
    "dl-writer-profiles",
    "dl-unscoped-profiles",
    "dl-owner-profiles",
  ]) {
    expect(length(name, "/body")).toBe(1);
    expect(value(name, "/body/0/id")).toBe("m63-a");
    expect(value(name, "/body/0/visible_task_count")).toBe(1);
  }
  for (const name of ["dl-again-apply", "dl-again-dry"]) {
    expect(value(name, "/status")).toBe(404);
    expect(value(name, "/body/code")).toBe("not_found");
    expect(value(name, "/body/message")).toBe(
      "Profile not found; run todo profile list",
    );
  }
  // The Restore brings m63-b back with its two visible Tasks and the first Task by the id it had.
  expect(length("dl-owner-profiles-restored", "/body")).toBe(2);
  expect(value("dl-owner-profiles-restored", "/body/1/id")).toBe("m63-b");
  expect(
    value("dl-owner-profiles-restored", "/body/1/visible_task_count"),
  ).toBe(2);
  expect(value("dl-owner-b0-restored", "/body/title")).toBe("m65-0");
  expect(boundTo("dl-owner-b0-restored", "/body/id")).toEqual([
    "dl-create-b0",
    "/body/id",
  ]);
});

it("reports the Restore's positions and counts, and the second deletion's", () => {
  for (const name of ["dl-restore-dry", "dl-restore-apply"]) {
    expect(
      ["/status", "/body/seq_before", "/body/seq_after", "/body/seq_delta"].map(
        (path) => value(name, path),
      ),
    ).toEqual([200, 15, 11, -4]);
    expect(
      [0, 1].map((at) => [
        value(name, `/body/task_counts/${at}/name`),
        value(name, `/body/task_counts/${at}/before`),
        value(name, `/body/task_counts/${at}/after`),
      ]),
    ).toEqual([
      ["m63-a", 1, 1],
      ["m63-b", 3, 3],
    ]);
  }
  expect(value("dl-restore-dry", "/body/generation")).toBe("initial");
  expect(value("dl-restore-dry", "/body/safety_snapshot")).toBeNull();
  expect(value("dl-restore-apply", "/body/operation_position/seq")).toBe(12);
  expect(value("dl-restore-apply", "/body/safety_snapshot/reason")).toBe(
    "pre-restore",
  );
  expect(value("dl-restore-apply", "/body/safety_snapshot/seq")).toBe(15);
  expect(
    [
      "/body/operation_position/seq",
      "/body/tasks_affected",
      "/body/access_tokens_revoked",
    ].map((path) => value("dl-delete-second", path)),
  ).toEqual([16, 2, 0]);
});

it("makes the last Profile win over a Profile with Tasks, in all four arms", () => {
  for (const name of [
    "dl-last-with-tasks-dry",
    "dl-last-with-tasks-apply",
    "dl-last-without-tasks-dry",
    "dl-last-without-tasks-apply",
  ]) {
    expect(value(name, "/status")).toBe(422);
    expect(value(name, "/body/code")).toBe("last_profile");
    expect(value(name, "/body/message")).toBe(
      "The last remaining Profile cannot be deleted; create another Profile first",
    );
    expect(value(name, "/body/details/visible_task_count")).toBe(1);
    expect(find(name).input).toMatchObject({ kind: "probe", statuses: [422] });
  }
});

it("puts the deleted Profile's reads and the matrix after every step that shows a position, and takes the name again as a new Profile", () => {
  const notThere = "Profile not found; choose a Profile from GET /profiles";
  const gone = order.filter(
    (name) => name.startsWith("dl-gone-") || name.startsWith("dl-matrix-"),
  );
  expect(gone).toHaveLength(13);
  for (const name of gone) {
    expect(value(name, "/status")).toBe(404);
    expect(value(name, "/body/code")).toBe("not_found");
    expect(value(name, "/body/message")).toBe(notThere);
  }
  // Candidate 15 writes three AuthAttemptRejected rows for the reads (P1 dc37e014 part 4), the rewrite none: nothing after them shows a position.
  const first = order.indexOf("dl-gone-tasks");
  for (const name of order
    .slice(0, first)
    .filter((id) => id.startsWith("dl-files-")))
    expect(find(name).expect.length).toBeGreaterThan(0);
  expect(order.indexOf("dl-files-end")).toBeLessThan(first);
  for (const name of order.slice(first)) {
    for (const entry of find(name).expect)
      expect(
        /operation_position|\/seq_(before|after|delta)$/u.test(entry.path),
      ).toBe(false);
  }
  // The name taken again gives a new Profile with no Task; the Profile m63-a is unchanged.
  expect(find("dl-init-b-again").input).toEqual({
    argv: ["init", "--profile", "m63-b", "--format", "json"],
    output: "json",
  });
  expect(order.indexOf("dl-init-b-again")).toBeGreaterThan(
    order.indexOf("dl-matrix-import-new-apply"),
  );
  expect(
    [
      "/body/1/name",
      "/body/1/visible_task_count",
      "/body/0/visible_task_count",
    ].map((path) => value("dl-profiles-end", path)),
  ).toEqual(["m63-b", 0, 1]);
  expect(length("dl-profiles-end", "/body")).toBe(2);
});
