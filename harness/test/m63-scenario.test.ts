import { expect, it } from "@effect/vitest";
import { m63Plans, matchesM63Step } from "../src/oracle-m63-steps.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import {
  isCaptureEquality,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import { loadScenario, type ScenarioStep } from "../src/scenario.ts";

const scenario = await loadScenario(
  new URL("../scenarios/http-m63-transfer.json", import.meta.url),
);
const byId = new Map(scenario.steps.map((step) => [step.id, step]));
function step(name: string) {
  const found = byId.get(name);
  if (!found) throw new Error(name);
  return found;
}
const literal = (name: string, path: string) =>
  step(name).expect.find((entry) => entry.path === path && "value" in entry);
const value = (name: string, path: string) => {
  const found = literal(name, path);
  return found && "value" in found ? found.value : undefined;
};

it("runs the planned steps in order, each exactly as planned, and every rule it uses is registered", () => {
  expect(scenario.id).toBe("http-m63-transfer");
  expect(scenario.steps.map(({ id }) => id)).toEqual(
    m63Plans.map(({ id }) => id),
  );
  expect(scenario.steps).toHaveLength(53);
  for (const each of scenario.steps) {
    expect(matchesM63Step(each)).toBe(true);
    for (const path of each.capture ?? [])
      expect(registeredCapture(scenario.id, each, path)).toBeDefined();
    for (const { path, from } of each.equalsCapture ?? [])
      expect(isCaptureEquality(scenario.id, each, path, from)).toBe(true);
  }
  for (const { step: name, path } of scenario.normalize)
    expect(
      registeredNormalization(step(name), path, scenario.id),
    ).toBeDefined();
  const rules = oracleRules(scenario);
  expect(rules.witnesses).toHaveLength(102);
});

it("states what each rule covers: 49 captures, 21 ties, 7 normalizations, 4 id-bearing texts and 4,659 expectations", () => {
  expect(
    scenario.steps.reduce((n, each) => n + (each.capture ?? []).length, 0),
  ).toBe(49);
  expect(
    scenario.steps.reduce(
      (n, each) => n + (each.equalsCapture ?? []).length,
      0,
    ),
  ).toBe(21);
  expect(scenario.normalize).toEqual([
    { step: "create-collision", path: "/body/id" },
    { step: "purge-preview-owner", path: "/reply/generated_at" },
    { step: "purge-preview-writer", path: "/reply/generated_at" },
    { step: "purge-preview-unscoped", path: "/reply/generated_at" },
    { step: "purge-apply", path: "/reply/generated_at" },
    { step: "history-purged", path: "/body/15/actor" },
    { step: "history-purged", path: "/body/15/event/occurred_at" },
  ]);
  expect(scenario.steps.reduce((n, each) => n + each.expect.length, 0)).toBe(
    4659,
  );
  const texts = scenario.steps.flatMap((each) =>
    each.expect.flatMap((entry) =>
      "bytes" in entry ? [`${each.id}${entry.path}`] : [],
    ),
  );
  expect(texts).toEqual([
    "show-deleted/body/message",
    "show-deleted/body/details/recovery",
    "reopen-purged/body/message",
    "reopen-purged/body/details/recovery",
  ]);
});

it("pins each Version witness to the operation it covers", () => {
  const witnesses = scenario.differences ?? [];
  const rows = new Map<string, Set<string>>();
  for (const { row, step: name } of witnesses)
    rows.set(row, (rows.get(row) ?? new Set()).add(name));
  const names = (row: string) => [...(rows.get(row) ?? [])];
  expect(names("http.task-version.tasks-move.200.body")).toEqual([
    "move-mover",
  ]);
  expect(names("http.task-version.tasks-move.409.latest")).toEqual([
    "move-wrong-version",
  ]);
  expect(names("http.task-version.tasks-copy.200.body")).toEqual([
    "copy-source",
  ]);
  expect(names("http.task-version.tasks-copy.409.latest")).toEqual([
    "copy-deleted-stale",
  ]);
  expect(names("http.task-version.tasks-revert.200.body")).toEqual([
    "revert-move",
    "revert-delete",
  ]);
  expect(names("http.task-version.tasks-revert.409.latest")).toEqual([
    "revert-delete-stale",
  ]);
  expect(names("http.tasks.purge")).toEqual(["purge-route-probe"]);
  for (const row of rows.keys())
    if (row.startsWith("http.task-version."))
      for (const name of rows.get(row) ?? [])
        expect(
          witnesses.filter((w) => w.row === row && w.step === name),
        ).toHaveLength(3);
});

it("needs no window: its four authorization refusals are four distinct keys, so a minute that rolls over adds no row on either build", () => {
  // `tr-window` once held the arm inside one UTC minute, because both builds suppress a repeated refusal of one actor, Profile, action and detail
  // inside a UTC minute, and an arm that straddled a minute would write one more row on the build that crossed it. The Scenario states the outcome now
  // (P1 79f92716, D2: a build's rows and positions are its own), and it repeats no key, so there is nothing a minute could add.
  const ids = scenario.steps.map(({ id }) => id);
  expect(ids).not.toContain("tr-window");
  expect(m63Plans.map(({ id }) => id)).not.toContain("tr-window");
  for (const each of scenario.steps)
    expect((each.input as { kind?: string }).kind).not.toBe("auth-window");
  expect(scenario.parity).toBe("outcome");
  const keys = new Map<string, string[]>();
  for (const each of scenario.steps) {
    const status = value(each.id, "/status");
    if (status !== 401 && status !== 403) continue;
    const input = each.input as {
      method?: string;
      bearer?: string;
      segments?: string[];
    };
    const key = [
      input.bearer,
      input.segments?.[0] === "profiles" ? input.segments[1] : undefined,
      input.method === "GET" ? "read" : "mutate",
      status,
      value(each.id, "/body/message"),
    ].join("|");
    keys.set(key, [...(keys.get(key) ?? []), each.id]);
  }
  expect([...keys.values()].flat()).toEqual([
    "move-source-scoped",
    "copy-destination-scoped",
    "revert-move-denied",
    "history-deleted-foreign",
  ]);
  for (const names of keys.values()) expect(names).toHaveLength(1);
});

it("pins the status and error of every refusal arm and the Version it leaves", () => {
  const arms: [string, number, string | undefined, string | undefined][] = [
    ["move-source-scoped", 403, "Forbidden", "profile_scope"],
    ["copy-destination-scoped", 403, "Forbidden", "profile_scope"],
    [
      "copy-same-profile",
      422,
      "InvalidTask",
      "Copy needs a different Profile.",
    ],
    ["move-absent-destination", 422, "InvalidTask", "validation"],
    ["move-absent-source", 500, "InternalError", "Storage operation failed"],
    ["copy-missing-task", 404, "NotFound", undefined],
    ["move-wrong-version", 409, "Conflict", undefined],
    ["move-collision", 422, "InvalidTask", undefined],
    ["revert-move-denied", 403, "Forbidden", "profile_scope"],
    ["history-deleted-foreign", 403, "Forbidden", "profile_scope"],
    ["show-deleted", 404, "NotFound", undefined],
    ["copy-deleted-stale", 409, "Conflict", undefined],
    ["copy-deleted-current", 422, "InvalidTask", "validation"],
    ["move-deleted-current", 422, "InvalidTask", "validation"],
    ["revert-delete-stale", 409, "Conflict", undefined],
    ["revert-redaction", 422, "InvalidTask", "task_purged"],
    ["reopen-purged", 404, "NotFound", undefined],
  ];
  for (const [name, status, tag, message] of arms) {
    expect(value(name, "/status")).toBe(status);
    expect(value(name, "/body/_tag")).toBe(tag);
    if (message !== undefined)
      expect(value(name, "/body/message")).toBe(message);
  }
  expect(value("move-collision", "/body/details/external_id")).toBe("m63-ext");
  expect(value("move-collision", "/body/details/profile_id")).toBe("m63-b");
  expect(value("move-collision", "/body/message")).toBe(
    '"M63-b" already has a Task with external id "m63-ext". Choose another Profile.',
  );
  expect(value("move-wrong-version", "/body/exit_code")).toBe(4);
  expect(value("revert-delete-stale", "/body/latest/status")).toBe("open");
});

it("shows each success: one Version per write, the Copy as a distinct V1 Task, and the redacted History after Purge", () => {
  for (const name of ["copy-source"]) {
    expect(value(name, "/body/external_id")).toBeNull();
    expect(value(name, "/body/occurrence")).toBeNull();
    expect(value(name, "/body/profile_id")).toBe("m63-b");
    expect(value(name, "/body/legacy_series_detached")).toBe(true);
  }
  expect(value("move-mover", "/body/profile_id")).toBe("m63-b");
  expect(value("revert-move", "/body/profile_id")).toBe("m63-a");
  expect(value("revert-delete", "/body/deleted_at")).toBeNull();
  expect(value("revert-delete", "/body/status")).toBe("open");
  expect(value("history-purged", "/body/0/event/kind")).toBe(
    "TaskHistoryRedacted",
  );
  expect(value("history-purged", "/body/0/event/original_kind")).toBe(
    "TaskCreated",
  );
  expect(value("history-purged", "/body/15/event/original_kind")).toBe(
    "TaskPurged",
  );
  expect(value("show-copy-after-purge", "/status")).toBe(200);
  expect(value("history-retained", "/status")).toBe(200);
});

it("treats Purge as setup, checks its effect on files and keeps its replies literal", () => {
  expect(scenario.boundary).toContain("Purge is fixture setup");
  expect(scenario.boundary).toContain("cli-rm-force");
  for (const who of ["owner", "writer", "unscoped"]) {
    expect(value(`purge-preview-${who}`, "/reply/status")).toBe("would_purge");
    expect(value(`purge-preview-${who}`, "/reply/dry_run")).toBe(true);
  }
  expect(value("purge-apply", "/reply/status")).toBe("deleted");
  expect(literal("purge-apply", "/reply/dry_run")).toBeUndefined();
  expect(
    [0, 1, 2].map((i) => value("files-before-purge", `/exists/${i}`)),
  ).toEqual([true, true, true]);
  expect(
    [0, 1, 2].map((i) => value("files-after-purge", `/exists/${i}`)),
  ).toEqual([false, true, true]);
  expect(step("purge-apply").input).toEqual({
    kind: "m63-purge",
    mode: "apply",
    bearer: "writer",
    profile: "m63-a",
    task: null,
    version: null,
  });
  expect(
    (step("purge-apply").bindings ?? []).map(
      ({ inputPath, step: from, path }) => [inputPath, from, path],
    ),
  ).toEqual([
    ["/task", "create-transfer", "/body/id"],
    ["/version", "history-before-preview", "/body/14/to_version"],
  ]);
});

it("recomputes the Delete fingerprint on the Delete, ties the second to the first, and asserts no other order", () => {
  const first = step("delete-source");
  expect(first.capture).toContain("/body/dependency_fingerprint");
  const again = step("delete-again");
  expect(again.capture ?? []).not.toContain("/body/dependency_fingerprint");
  const bound = again.expect.find(
    (entry) =>
      entry.path === "/body/dependency_fingerprint" &&
      "bindings" in entry &&
      entry.bindings?.length === 1,
  );
  expect(bound && "bindings" in bound ? bound.bindings : undefined).toEqual([
    {
      valuePath: "",
      step: "delete-source",
      path: "/body/dependency_fingerprint",
    },
  ]);
  // One Dependency edge on the source keeps every edge list a single element.
  for (const name of ["delete-source", "delete-again"]) {
    const lengths = step(name).expect.flatMap((entry) =>
      "arrayLength" in entry && /removed_dependencies$/u.test(entry.path)
        ? [entry.arrayLength]
        : [],
    );
    expect(lengths).toEqual([1]);
  }
  const edges = (each: ScenarioStep) =>
    each.expect.filter(
      (entry) =>
        "arrayLength" in entry &&
        /dependencies\/(added|removed)$/u.test(entry.path),
    );
  for (const each of scenario.steps)
    for (const entry of edges(each))
      expect(
        "arrayLength" in entry ? entry.arrayLength : 0,
      ).toBeLessThanOrEqual(1);
});

it("addresses Tasks, versions and History rows only by bindings from earlier steps", () => {
  for (const [index, each] of scenario.steps.entries()) {
    const earlier = new Set(scenario.steps.slice(0, index).map(({ id }) => id));
    for (const binding of each.bindings ?? [])
      expect(earlier.has(binding.step)).toBe(true);
    const input = JSON.stringify(each.input);
    expect(input).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/u);
    expect(input).not.toMatch(/Bearer |\/(private\/)?var\/folders/u);
    const bearer = (each.input as { bearer?: string }).bearer;
    if (bearer !== undefined)
      expect(["owner", "writer", "reader", "other", "unscoped"]).toContain(
        bearer,
      );
  }
  expect(JSON.stringify(scenario)).not.toMatch(
    /\/Users\/|\/var\/folders|\/private\//u,
  );
});
