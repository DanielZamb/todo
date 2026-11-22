import { expect, it } from "@effect/vitest";
import {
  m63ContractPlans,
  m63Plans,
  matchesM63Step,
} from "../src/oracle-m63-steps.ts";
import {
  isCaptureEquality,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import { loadScenario } from "../src/scenario.ts";

/**
 * Single-build regression of the 2026-11-21 21:42 Purge contract on the
 * rewrite alone. Candidate 15 has no such route; this is not parity evidence.
 */
const scenario = await loadScenario(
  new URL("../scenarios/http-m63-purge-contract.json", import.meta.url),
);
const byId = new Map(scenario.steps.map((step) => [step.id, step]));
const value = (name: string, path: string) => {
  const found = byId
    .get(name)
    ?.expect.find((entry) => entry.path === path && "value" in entry);
  return found && "value" in found ? found.value : undefined;
};

it("is a rewrite-only Scenario with no ledger witness, planned step by step", () => {
  expect(scenario.id).toBe("http-m63-purge-contract");
  expect(scenario.boundary).toContain("rewrite alone");
  expect(scenario.boundary).toContain("not parity evidence");
  expect(scenario.differences ?? []).toEqual([]);
  expect(scenario.steps.map(({ id }) => id)).toEqual(
    m63ContractPlans.map(({ id }) => id),
  );
  expect(scenario.steps).toHaveLength(30);
  const transfer = new Set(m63Plans.map(({ id }) => id));
  for (const { id } of m63ContractPlans) expect(transfer.has(id)).toBe(false);
  for (const each of scenario.steps) {
    expect(matchesM63Step(each)).toBe(true);
    for (const path of each.capture ?? [])
      expect(registeredCapture(scenario.id, each, path)).toBeDefined();
    for (const { path, from } of each.equalsCapture ?? [])
      expect(isCaptureEquality(scenario.id, each, path, from)).toBe(true);
  }
  for (const { step: name, path } of scenario.normalize)
    expect(
      registeredNormalization(byId.get(name) as never, path, scenario.id),
    ).toBeDefined();
  expect(scenario.normalize).toEqual([
    { step: "arm-missing-profile", path: "/body/generated_at" },
    { step: "preview-owner", path: "/body/generated_at" },
    { step: "preview-writer", path: "/body/generated_at" },
    { step: "preview-unscoped", path: "/body/generated_at" },
    { step: "history-redacted", path: "/body/8/actor" },
  ]);
  expect(scenario.steps.reduce((n, each) => n + each.expect.length, 0)).toBe(
    1475,
  );
});

it("checks authority first: no credential, read-only and another Profile's Token", () => {
  for (const [name, status, tag, message] of [
    ["arm-no-credential", 401, "Unauthorized", "invalid_credential"],
    ["arm-read-only", 403, "Forbidden", "write_scope"],
    ["arm-other-profile", 403, "Forbidden", "profile_scope"],
  ] as const) {
    expect(value(name, "/status")).toBe(status);
    expect(value(name, "/body/_tag")).toBe(tag);
    expect(value(name, "/body/message")).toBe(message);
    expect(value(name, "/body/exit_code")).toBe(3);
    expect(value(name, "/body/exit_meaning")).toBe("not found or auth missing");
  }
  expect(byId.get("arm-no-credential")?.input).toEqual({
    kind: "request",
    method: "POST",
    segments: ["profiles", "m63-a", "tasks", null, "purge"],
    json: { from_version: 3 },
  });
});

it("then the Profile, then the Task, neither with a latest Task", () => {
  expect(value("arm-missing-profile", "/status")).toBe(404);
  expect(value("arm-missing-profile", "/body/code")).toBe("not_found");
  expect(value("arm-missing-profile", "/body/message")).toBe(
    "Profile not found; choose a Profile from GET /profiles",
  );
  expect(value("arm-missing-task", "/status")).toBe(404);
  expect(value("arm-missing-task", "/body/_tag")).toBe("NotFound");
  expect(value("arm-purged-again", "/status")).toBe(404);
  expect(value("arm-purged-again", "/body/_tag")).toBe("NotFound");
  for (const name of [
    "arm-missing-profile",
    "arm-missing-task",
    "arm-purged-again",
  ])
    expect(
      byId
        .get(name)
        ?.expect.some(({ path }) => path.startsWith("/body/latest")),
    ).toBe(false);
});

it("then the Version, with the full current Task, before the live-Task refusal", () => {
  for (const name of ["arm-live-stale", "arm-deleted-stale"]) {
    expect(value(name, "/status")).toBe(409);
    expect(value(name, "/body/_tag")).toBe("Conflict");
    expect(value(name, "/body/exit_code")).toBe(4);
  }
  expect(value("arm-live-stale", "/body/latest/version")).toBe(3);
  expect(value("arm-live-stale", "/body/latest/deleted_at")).toBeNull();
  expect(value("arm-deleted-stale", "/body/latest/version")).toBe(4);
  // The deleted Task's own deletion time: the Delete's update time.
  const deleted = byId
    .get("arm-deleted-stale")
    ?.expect.find((entry) => entry.path === "/body/latest/deleted_at");
  expect(
    deleted && "bindings" in deleted ? deleted.bindings : undefined,
  ).toEqual([
    { valuePath: "", step: "source-delete", path: "/body/updated_at" },
  ]);
  for (const name of ["arm-live-current", "arm-live-current-dry-run"]) {
    expect(value(name, "/status")).toBe(422);
    expect(value(name, "/body/_tag")).toBe("InvalidTask");
    expect(value(name, "/body/message")).toBe("validation");
    expect(value(name, "/body/exit_code")).toBe(2);
    expect(value(name, "/body/exit_meaning")).toBe("validation or usage");
    expect(value(name, "/body/latest/version")).toBe(3);
    expect(value(name, "/body/latest/deleted_at")).toBeNull();
    expect(
      byId.get(name)?.expect.some(({ path }) => path.startsWith("/body/task")),
    ).toBe(false);
  }
  expect(byId.get("arm-live-current-dry-run")?.input).toMatchObject({
    json: { from_version: 3, dry_run: true },
  });
});

it("previews for the Owner, a matching writer and an unscoped writer, and writes nothing", () => {
  for (const who of ["owner", "writer", "unscoped"]) {
    const name = `preview-${who}`;
    expect(value(name, "/status")).toBe(200);
    expect(value(name, "/body/status")).toBe("would_purge");
    expect(value(name, "/body/dry_run")).toBe(true);
    expect(
      byId
        .get(name)
        ?.expect.map(({ path }) => path)
        .filter((path) => path !== "/body/generated_at")
        .sort(),
    ).toEqual(["/body/dry_run", "/body/status", "/contentType", "/status"]);
    expect(byId.get(name)?.input).toMatchObject({
      bearer: who,
      json: { from_version: null, dry_run: true },
    });
    expect(
      (byId.get(name)?.bindings ?? []).find(
        ({ inputPath }) => inputPath === "/json/from_version",
      ),
    ).toEqual({
      inputPath: "/json/from_version",
      step: "history-confirm",
      path: "/body/6/to_version",
    });
  }
  // The stale refusal wrote position 20, the apply is 21: the previews took none.
  expect(value("apply", "/body/operation_position/seq")).toBe(21);
  expect(
    byId
      .get("history-after-previews")
      ?.expect.find((entry) => entry.path === "/body/7/seq"),
  ).toMatchObject({ value: 20 });
});

it("applies once, with the position and no Task, and removes only the source's managed file", () => {
  expect(value("apply", "/status")).toBe(200);
  expect(value("apply", "/body/status")).toBe("deleted");
  expect(value("apply", "/body/operation_position/generation")).toBe("initial");
  expect(
    byId.get("apply")?.expect.some(({ path }) => path.startsWith("/body/task")),
  ).toBe(false);
  expect(byId.get("apply")?.input).toMatchObject({ bearer: "writer" });
  expect([0, 1, 2].map((i) => value("files-before", `/exists/${i}`))).toEqual([
    true,
    true,
    true,
  ]);
  expect([0, 1, 2].map((i) => value("files-after", `/exists/${i}`))).toEqual([
    false,
    true,
    true,
  ]);
});

it("confirms the Version through the scoped History, then redacts every row of the Task", () => {
  expect(value("history-confirm", "/body/6/event/kind")).toBe("TaskDeleted");
  expect(byId.get("history-confirm")?.input).toMatchObject({
    bearer: "reader",
  });
  const rows = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  expect(
    rows.map((row) => value("history-redacted", `/body/${row}/event/kind`)),
  ).toEqual(Array(9).fill("TaskHistoryRedacted"));
  expect(
    rows.map((row) =>
      value("history-redacted", `/body/${row}/event/original_kind`),
    ),
  ).toEqual([
    "TaskCreated",
    "AttachmentAdded",
    "AttachmentAdded",
    "DependencyAdded",
    "TaskAttemptRejected",
    "TaskAttemptRejected",
    "TaskDeleted",
    "TaskAttemptRejected",
    "TaskPurged",
  ]);
  expect(
    [4, 5, 7].map((row) => value("history-redacted", `/body/${row}/reason`)),
  ).toEqual(["conflict", "validation", "conflict"]);
  expect(value("show-source-purged", "/status")).toBe(404);
  expect(value("show-copy-after", "/status")).toBe(200);
  expect(value("history-retained-after", "/body/0/event/kind")).toBe(
    "TaskCreated",
  );
  expect(value("history-retained-after", "/body/1/event/kind")).toBe(
    "TaskHistoryRedacted",
  );
  expect(value("history-retained-after", "/body/2/event/original_kind")).toBe(
    "TaskDeleted",
  );
});

it("holds no Token, no machine path and no Task id in its data", () => {
  const text = JSON.stringify(scenario);
  expect(text).not.toMatch(/\/Users\/|\/var\/folders|\/private\/|Bearer /u);
  for (const each of scenario.steps) {
    expect(JSON.stringify(each.input)).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/u,
    );
  }
});
