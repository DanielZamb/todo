import { expect, it } from "@effect/vitest";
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

const rm = await loadScenario(
  new URL("../scenarios/cli-rm-force.json", import.meta.url),
);
const transfer = await loadScenario(
  new URL("../scenarios/cli-m63-transfer.json", import.meta.url),
);

const find = (steps: readonly ScenarioStep[], name: string) => {
  const found = steps.find(({ id }) => id === name);
  if (!found) throw new Error(name);
  return found;
};
const value = (steps: readonly ScenarioStep[], name: string, path: string) => {
  const found = find(steps, name).expect.find(
    (entry) => entry.path === path && "value" in entry,
  );
  return found && "value" in found ? found.value : undefined;
};
const sum = (
  steps: readonly ScenarioStep[],
  count: (s: ScenarioStep) => number,
) => steps.reduce((n, each) => n + count(each), 0);

it.each([
  [rm, 36],
  [transfer, 77],
] as const)(
  "%# plans every step exactly, and every rule it uses is registered",
  (scenario, steps) => {
    expect(scenario.steps).toHaveLength(steps);
    for (const each of scenario.steps) {
      // A CLI step is planned as a command, an HTTP step as a request: the plan is by surface.
      expect(
        each.surface === "cli"
          ? m63CliPlan(each.id) !== undefined
          : m63Plan(each.id) !== undefined,
      ).toBe(true);
      expect(matchesM63Step(each)).toBe(true);
      for (const path of each.capture ?? [])
        expect(registeredCapture(scenario.id, each, path)).toBeDefined();
      for (const { path, from } of each.equalsCapture ?? [])
        expect(isCaptureEquality(scenario.id, each, path, from)).toBe(true);
    }
    for (const { step: name, path } of scenario.normalize)
      expect(
        registeredNormalization(find(scenario.steps, name), path, scenario.id),
      ).toBeDefined();
    expect(oracleRules(scenario).witnesses).toHaveLength(
      scenario === rm ? 53 : 129,
    );
  },
);

it("states what each rule covers", () => {
  const counts = (scenario: typeof rm) => ({
    captures: sum(scenario.steps, (s) => (s.capture ?? []).length),
    ties: sum(scenario.steps, (s) => (s.equalsCapture ?? []).length),
    normalizations: scenario.normalize.length,
    expectations: sum(scenario.steps, (s) => s.expect.length),
  });
  expect(counts(rm)).toEqual({
    captures: 31,
    ties: 19,
    normalizations: 20,
    expectations: 1542,
  });
  expect(counts(transfer)).toEqual({
    captures: 56,
    ties: 25,
    normalizations: 69,
    expectations: 1529,
  });
  const texts = (scenario: typeof rm) =>
    scenario.steps.flatMap((each) =>
      each.surface === "cli"
        ? each.expect.flatMap((entry) =>
            "bytes" in entry ? [`${each.id}${entry.path}`] : [],
          )
        : [],
    );
  expect(texts(rm)).toEqual([
    "force-live-stale/output/value/details/latest/attachments/0/path",
    "force-live-stale-md/output/stderr/data",
    "force-live-current/output/value/details/latest/attachments/0/path",
    "force-live-dry-run/output/value/details/latest/attachments/0/path",
    "force-no-version/output/value/details/latest/attachments/0/path",
    "force-deleted-stale/output/value/details/latest/attachments/0/path",
    "force-already-purged/output/value/message",
    "force-already-purged/output/value/details/recovery",
  ]);
  expect(texts(transfer)).toEqual([
    "move-md/output/stdout/data",
    "copy-stale-md/output/stdout/data",
    "show-deleted/output/value/message",
    "show-deleted/output/value/details/recovery",
    "move-collision-md/output/stdout/data",
    "edit-att/output/value/task/attachments/0/path",
    "revert-att-stale/output/value/details/latest/attachments/0/path",
    "revert-att/output/value/task/attachments/0/path",
    "revert-att-again-md/output/stderr/data",
    "move-stale-att/output/value/details/latest/attachments/0/path",
  ]);
});

it("puts the arms where a credential cannot reach a Profile after every step that reports a position", () => {
  const positioned = (each: ScenarioStep) =>
    each.expect.some(
      ({ path }) =>
        /\/operation_position(?:\/seq)?$/u.test(path) ||
        /^\/body\/\d+\/seq$/u.test(path),
    );
  const ids = (scenario: typeof rm) => scenario.steps.map(({ id }) => id);
  expect(ids(rm).slice(-1)).toEqual(["force-foreign-token"]);
  expect(ids(transfer).slice(-4)).toEqual([
    "move-read-only",
    "move-writer",
    "copy-other",
    "revert-reader",
  ]);
  for (const [scenario, first] of [
    [rm, "force-foreign-token"],
    [transfer, "move-read-only"],
  ] as const) {
    const at = ids(scenario).indexOf(first);
    expect(scenario.steps.slice(at).some(positioned)).toBe(false);
    expect(scenario.steps.slice(0, at).some(positioned)).toBe(true);
  }
});

it("pins each Version witness to the operation it covers", () => {
  const rows = (scenario: typeof rm) => {
    const found = new Map<string, string[]>();
    for (const { row, step: name } of scenario.differences ?? []) {
      const steps = found.get(row) ?? [];
      if (!steps.includes(name)) steps.push(name);
      found.set(row, steps);
    }
    return Object.fromEntries(found);
  };
  expect(rows(rm)).toEqual({
    "http.header.contract-major": [
      "create-anchor",
      "create-transfer",
      "create-related",
      "attach-reference",
      "upload-image",
      "depend-inbound",
      "show-copy",
      "delete-source",
      "history-deleted",
      "history-after-preview",
      "history-purged-cli",
      "show-source-purged-cli",
      "show-copy-after-purge",
      "delete-purged",
    ],
    "http.task-version.tasks-create.200.body": [
      "create-anchor",
      "create-transfer",
      "create-related",
    ],
    "http.task-version.tasks-attach.200.body": ["attach-reference"],
    "http.task-version.tasks-uploadattachment.200.body": ["upload-image"],
    "http.task-version.tasks-show.200.body": [
      "show-copy",
      "show-copy-after-purge",
    ],
    "cli.task-error-version.rm.latest": [
      "force-live-stale",
      "force-live-current",
      "force-live-dry-run",
      "force-no-version",
      "force-deleted-stale",
    ],
    "http.task-version.tasks-delete.200.body": ["delete-source"],
  });
  const cli = rows(transfer);
  expect(cli["cli.task-version.revert.task"]).toEqual([
    "revert-move",
    "revert-restore",
    "revert-att",
  ]);
  expect(cli["cli.task-version.move.details.latest"]).toEqual([
    "move-stale",
    "move-by-filter",
    "move-stale-att",
  ]);
  expect(cli["cli.task-version.copy.details.latest"]).toEqual(["copy-stale"]);
  expect(cli["cli.task-error-version.revert.latest"]).toEqual([
    "revert-stale",
    "revert-att-stale",
  ]);
  expect(cli["cli.task-version.show.task"]).toEqual(["show-restored"]);
  expect(cli["cli.task-version.edit.task"]).toEqual(["edit-att"]);
  expect(cli["http.task-version.tasks-createseries.200.body"]).toEqual([
    "create-series",
    "create-series-2",
  ]);
  expect(cli["http.task-version.tasks-delete.200.body"]).toEqual(["delete-x"]);
});

it("pins what candidate 15 printed for each Purge arm", () => {
  const exit = (name: string) => value(rm.steps, name, "/exitCode");
  const code = (name: string) => value(rm.steps, name, "/output/value/code");
  expect(
    [
      "force-no-credential",
      "force-missing-profile",
      "force-read-only",
      "force-missing-task",
      "force-live-stale",
      "force-live-current",
      "force-live-dry-run",
      "force-no-version",
      "force-deleted-stale",
      "force-owner-preview",
      "force-writer-apply",
      "force-already-purged",
      "revert-purged",
      "force-foreign-token",
    ].map((name) => [name, exit(name), code(name)]),
  ).toEqual([
    ["force-no-credential", 3, "auth_required"],
    ["force-missing-profile", 3, "not_found"],
    ["force-read-only", 3, "auth_required"],
    ["force-missing-task", 3, "not_found"],
    ["force-live-stale", 4, "occ_conflict"],
    ["force-live-current", 2, "update_failed"],
    ["force-live-dry-run", 2, "update_failed"],
    ["force-no-version", 2, "invalid_args"],
    ["force-deleted-stale", 4, "occ_conflict"],
    ["force-owner-preview", 0, undefined],
    ["force-writer-apply", 0, undefined],
    ["force-already-purged", 3, "not_found"],
    ["revert-purged", 3, "not_found"],
    ["force-foreign-token", 3, "not_found"],
  ]);
  expect(value(rm.steps, "force-live-stale", "/output/value/message")).toBe(
    "stale Version; retry with --expected-version 3",
  );
  expect(value(rm.steps, "force-no-version", "/output/value/message")).toBe(
    "--expected-version is required; pass --expected-version 4",
  );
  expect(value(rm.steps, "force-owner-preview", "/output/value/status")).toBe(
    "would_purge",
  );
  expect(value(rm.steps, "force-owner-preview", "/output/value/dry_run")).toBe(
    true,
  );
  expect(value(rm.steps, "force-writer-apply", "/output/value/status")).toBe(
    "deleted",
  );
  expect(
    ["files-before-purge", "files-after-purge"].map((name) => [
      value(rm.steps, name, "/exists/0"),
      value(rm.steps, name, "/exists/1"),
      value(rm.steps, name, "/exists/2"),
    ]),
  ).toEqual([
    [true, true, true],
    [false, true, true],
  ]);
});

it("pins what candidate 15 printed for each Move, Copy and Revert arm", () => {
  const out = (name: string, path: string) =>
    value(transfer.steps, name, `/output/value${path}`);
  const outcomes = (name: string) =>
    [0, 1, 2].flatMap((i) => {
      const outcome = out(name, `/results/${i}/outcome`);
      return outcome === undefined ? [] : [outcome];
    });
  expect(
    [
      "move-mover",
      "copy-related",
      "move-same-profile",
      "copy-same-profile",
      "move-missing-task",
      "move-stale",
      "copy-stale",
      "move-by-filter",
      "copy-by-project",
      "move-by-priority",
      "move-mixed",
      "move-collision",
      "copy-collision",
      "move-series",
    ].map((name) => [
      name,
      value(transfer.steps, name, "/exitCode"),
      outcomes(name),
    ]),
  ).toEqual([
    ["move-mover", 0, ["moved"]],
    ["copy-related", 0, ["copied"]],
    ["move-same-profile", 2, []],
    ["copy-same-profile", 2, ["validation"]],
    ["move-missing-task", 3, ["not-found"]],
    ["move-stale", 4, ["conflict"]],
    ["copy-stale", 4, ["conflict"]],
    ["move-by-filter", 4, ["moved", "conflict"]],
    ["copy-by-project", 0, ["copied", "copied"]],
    ["move-by-priority", 0, ["moved", "moved"]],
    ["move-mixed", 3, ["moved", "not-found"]],
    ["move-collision", 2, ["external_id_conflict"]],
    ["copy-collision", 0, ["copied"]],
    ["move-series", 0, ["moved"]],
  ]);
  // A Series Occurrence becomes a plain Task on Copy and on Move.
  expect(out("copy-series", "/results/0/occurrence_as_plain_task")).toBe(true);
  expect(out("move-series", "/results/0/occurrence_as_plain_task")).toBe(true);
  expect(out("copy-related", "/results/0/occurrence_as_plain_task")).toBe(
    false,
  );
  // A refused row carries the Version the command sent.
  expect(out("copy-same-profile", "/results/0/current_version")).toBe(2);
  // A failed batch still names the position of what it committed.
  expect(out("move-mixed", "/operation_position/seq")).toBe(56);
  expect(out("move-stale", "/operation_position/seq")).toBeUndefined();
  // Revert.
  expect(out("revert-bad-version", "/message")).toBe(
    "revert requires seq and --expected-version to be positive integers. Read todo history <task-id>, then retry with its operation seq and the Task's current Version.",
  );
  expect(out("revert-unknown-seq", "/message")).toBe(
    "Operation not found for a Task in this Profile. Read todo history <task-id>.",
  );
  expect(out("revert-stale", "/message")).toBe(
    "Revert refused. Read the current Task and its History before retrying.",
  );
  expect(value(transfer.steps, "show-deleted", "/exitCode")).toBe(3);
  expect(value(transfer.steps, "show-restored", "/exitCode")).toBe(0);
  expect(out("show-restored", "/task/title")).toBe("m63-restore");
  expect(value(transfer.steps, "files-after-move", "/exists/0")).toBe(true);
  // The credential arms.
  expect(
    ["move-read-only", "move-writer", "copy-other", "revert-reader"].map(
      (name) => [out(name, "/code"), out(name, "/message")],
    ),
  ).toEqual([
    ["not_found", "target Profile not found; run todo init --profile <name>"],
    ["not_found", "target Profile not found; run todo init --profile <name>"],
    ["not_found", "Profile not found; run todo init --profile <name>"],
    ["auth_required", "invalid or expired session"],
  ]);
});
