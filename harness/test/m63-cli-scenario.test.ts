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
  [rm, 46],
  [transfer, 111],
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
      scenario === rm ? 78 : 212,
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
    captures: 37,
    ties: 21,
    normalizations: 26,
    expectations: 1766,
  });
  expect(counts(transfer)).toEqual({
    captures: 81,
    ties: 36,
    normalizations: 100,
    expectations: 2397,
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
    "show-moved-transfer/output/value/task/attachments/0/path",
    "show-deleted/output/value/message",
    "show-deleted/output/value/details/recovery",
    "revert-restore-md/output/stdout/data",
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
  expect(ids(rm).slice(-2)).toEqual(["force-foreign-token", "force-rows-auth"]);
  expect(ids(transfer).slice(-5)).toEqual([
    "move-read-only",
    "move-writer",
    "copy-other",
    "revert-reader",
    "cli-transfer-rows-auth",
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
      "create-small",
      "delete-small",
      "history-small",
      "show-small-purged",
    ],
    "http.task-version.tasks-create.200.body": [
      "create-anchor",
      "create-transfer",
      "create-related",
      "create-small",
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
      "force-small-stale",
      "force-small-no-version",
      "force-cli-live",
    ],
    "http.task-version.tasks-delete.200.body": [
      "delete-source",
      "delete-small",
    ],
    "cli.task-version.add.task": ["add-cli-rm"],
    "cli.json.empty-attachments-key": ["force-cli-live"],
    "cli.error.auth_required": ["force-no-credential", "force-read-only"],
  });
  const cli = rows(transfer);
  expect(cli["http.task-version.tasks-create.200.body"]).toEqual([
    "create-anchor",
    "create-transfer",
    "create-related",
    "create-mover",
    "create-sel-p1",
    "create-sel-p2",
    "create-sel-p3",
    "create-sel-p4",
    "create-sel-p5",
    "create-expl",
    "create-v2r",
    "create-x",
    "create-xm",
    "create-mixed",
    "create-ext",
    "create-dest-ext",
    "create-src-ext",
    "create-att",
    "create-utask",
    "create-http-made",
    "create-wtask",
  ]);
  expect(cli["http.task-version.tasks-attach.200.body"]).toEqual([
    "attach-reference",
    "attach-att",
  ]);
  expect(cli["http.task-version.tasks-uploadattachment.200.body"]).toEqual([
    "upload-image",
  ]);
  expect(cli["cli.task-version.revert.task"]).toEqual([
    "revert-move",
    "revert-v2",
    "revert-restore",
    "revert-att",
    "revert-v2c",
  ]);
  expect(cli["cli.task-version.move.details.latest"]).toEqual([
    "move-stale",
    "move-by-filter",
    "move-stale-att",
    "move-stale-cli",
  ]);
  expect(cli["cli.task-version.copy.details.latest"]).toEqual([
    "copy-stale",
    "copy-stale-cli",
  ]);
  expect(cli["cli.task-version.show.task"]).toEqual([
    "show-moved-transfer",
    "show-copy-project",
    "show-restored",
    "show-copy-ext",
  ]);
  expect(cli["cli.task-version.add.task"]).toEqual([
    "create-v2m",
    "create-v2c",
    "add-cli",
    "add-v2rc",
  ]);
  expect(cli["cli.task-version.edit.task"]).toEqual([
    "edit-v2m",
    "edit-v2c",
    "edit-att",
    "edit-http-made",
    "edit-v2rc",
  ]);
  expect(cli["http.task-version.tasks-edit.200.body"]).toEqual(["edit-v2r"]);
  expect(cli["http.task-version.tasks-delete.200.body"]).toEqual([
    "delete-x",
    "delete-xm",
  ]);
  expect(cli["cli.task-error-version.revert.latest"]).toEqual([
    "revert-stale",
    "revert-att-stale",
    "revert-stale-cli",
  ]);
  expect(cli["http.task-version.tasks-createseries.200.body"]).toEqual([
    "create-series",
    "create-series-2",
  ]);
  expect(cli["cli.json.empty-attachments-key"]).toEqual([
    "edit-http-made",
    "move-stale-cli",
    "copy-stale-cli",
    "revert-stale-cli",
    "revert-v2c",
  ]);
});

it("keeps the missing Profile lookup distinct from a Token scope refusal", () => {
  const absent = find(rm.steps, "force-missing-profile");
  expect(absent.refusal).toBe("absent");
  expect(absent.input).toMatchObject({
    argv: [
      "rm",
      null,
      "--force",
      "--profile",
      "missing-profile",
      "--credential-profile",
      "m63-owner",
      "--expected-version",
      "3",
      "--format",
      "json",
    ],
  });
  expect(find(rm.steps, "force-foreign-token").refusal).toBe("server");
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
    ["move-by-priority", 0, ["moved"]],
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
  expect(out("move-mixed", "/operation_position/seq")).toBe(74);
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
    ["move-read-only", "move-writer", "copy-other"].map((name) => [
      out(name, "/code"),
      out(name, "/message"),
    ]),
  ).toEqual([
    ["not_found", "target Profile not found; run todo init --profile <name>"],
    ["not_found", "target Profile not found; run todo init --profile <name>"],
    ["not_found", "Profile not found; run todo init --profile <name>"],
  ]);
  expect(out("revert-reader", "/code")).toBe("auth_required");
  expect(
    transfer.differences?.find(
      (w) => w.step === "revert-reader" && w.path === "/output/value/message",
    )?.candidate,
  ).toEqual({ kind: "value", value: "invalid or expired session" });
});

it("pins what candidate 15 printed for the arms that close the Ledger sentences", () => {
  const rmOut = (name: string, path: string) =>
    value(rm.steps, name, `/output/value${path}`);
  expect(rmOut("force-small-stale", "/message")).toBe(
    "stale Version; retry with --expected-version 2",
  );
  expect(rmOut("force-small-no-version", "/message")).toBe(
    "--expected-version is required; pass --expected-version 2",
  );
  expect(value(rm.steps, "force-small-apply", "/exitCode")).toBe(0);
  expect(rmOut("force-small-apply", "/status")).toBe("deleted");
  expect(value(rm.steps, "show-small-purged", "/status")).toBe(404);
  expect(rmOut("force-cli-live", "/code")).toBe("update_failed");
  const out = (name: string, path: string) =>
    value(transfer.steps, name, `/output/value${path}`);
  // A moved Task keeps its external id and shows its Project and Tags by name.
  expect(out("show-moved-transfer", "/task/external_id")).toBe("m63-ext");
  expect(out("show-moved-transfer", "/task/project")).toBe("m63-shared");
  expect(
    [0, 1].map((i) => out("show-moved-transfer", `/task/tags/${i}`)),
  ).toEqual(["m63-shared", "m63-unique"]);
  // A copy clears it, records where it came from, and resolves Project and Tags by name.
  expect(out("show-copy-ext", "/task/external_id")).toBeUndefined();
  expect(
    value(
      transfer.steps,
      "history-copy-ext",
      "/body/0/event/copied_from/profile_id",
    ),
  ).toBe("m63-a");
  expect(out("show-copy-project", "/task/project")).toBe("m63-proj-a");
  expect(out("show-copy-project", "/task/tags/0")).toBe("m63-tag-a");
  // Tags match without regard to case or padding, and one Task of each fixture moves once.
  for (const name of ["copy-by-tag", "copy-by-tag-case"])
    expect([0, 1].map((i) => out(name, `/results/${i}/outcome`))).toEqual([
      "copied",
      "copied",
    ]);
  expect(out("move-by-tag-case", "/results/0/outcome")).toBe("moved");
  expect(out("move-by-tag-case", "/results/1/outcome")).toBeUndefined();
  expect(out("move-by-priority", "/results/0/outcome")).toBe("moved");
  expect(out("move-by-priority", "/results/1/outcome")).toBeUndefined();
  // A Task edited to Version 2 writes with --expected-version 2.
  for (const [name, outcome] of [
    ["move-v2", "moved"],
    ["copy-v2", "copied"],
  ] as const)
    expect(out(name, "/results/0/outcome")).toBe(outcome);
  expect(value(transfer.steps, "revert-v2", "/exitCode")).toBe(0);
  expect(value(transfer.steps, "revert-restore-md", "/exitCode")).toBe(0);
  expect(out("revert-no-version", "/message")).toBe(
    "revert requires seq and --expected-version to be positive integers. Read todo history <task-id>, then retry with its operation seq and the Task's current Version.",
  );
  // The stamped Markdown Revert reports its own updated_at beside the text.
  expect(find(transfer.steps, "revert-restore-md").input).toMatchObject({
    m63: { stamp: "updated_at" },
  });
  expect(
    find(transfer.steps, "revert-restore-md").expect.some(
      (entry) =>
        "bytes" in entry &&
        entry.path === "/output/stdout/data" &&
        entry.bytes.some(
          (part) => typeof part === "string" && part.includes("<updated_at>"),
        ),
    ),
  ).toBe(true);
  expect(transfer.normalize).toContainEqual({
    step: "revert-restore-md",
    path: "/m63/stamp",
  });
});

it("stands a Project's instants on their own, tied only to the same Project's, and never to a Task's or to a clock", () => {
  const ownEntity =
    /\/(?:project|projects\/\d+|tags\/\d+|series\/\d+)\/(?:created_at|updated_at|deleted_at)$/u;
  for (const scenario of [rm, transfer]) {
    for (const each of scenario.steps) {
      for (const entry of each.expect) {
        if (!("bindings" in entry) || !entry.bindings) continue;
        for (const binding of entry.bindings) {
          const mine = ownEntity.test(entry.path);
          const theirs = ownEntity.test(binding.path);
          // A Project's instant binds to a Project's, and nothing else binds to one.
          expect([each.id, entry.path, mine]).toEqual([
            each.id,
            entry.path,
            theirs,
          ]);
          // No instant binds to a response clock.
          expect(/(?:^|\/)generated_at$/u.test(binding.path)).toBe(false);
        }
      }
    }
  }
  // The first observation of the Project's two instants is the capture; the later rows bind to it.
  const captured = (name: string) => find(rm.steps, name).capture ?? [];
  expect(captured("history-deleted")).toEqual(
    expect.arrayContaining([
      "/body/0/event/project/created_at",
      "/body/0/event/project/updated_at",
    ]),
  );
  for (const [name, path] of [
    ["history-after-preview", "/body/0/event/project/created_at"],
    ["history-after-preview", "/body/0/event/project/updated_at"],
    ["history-purged-cli", "/body/0/event/replay/projects/0/created_at"],
    ["history-purged-cli", "/body/0/event/replay/projects/0/updated_at"],
  ] as const) {
    const entry = find(rm.steps, name).expect.find((e) => e.path === path);
    expect(entry && "bindings" in entry ? entry.bindings : undefined).toEqual([
      {
        valuePath: "",
        step: "history-deleted",
        path: path.includes("replay")
          ? path.replace("replay/projects/0/", "project/")
          : path,
      },
    ]);
  }
  // A response's own clock is normalized, not captured, and read by no one.
  expect(rm.normalize).toContainEqual({
    step: "depend-inbound",
    path: "/body/generated_at",
  });
  expect(captured("depend-inbound")).not.toContain("/body/generated_at");
});
