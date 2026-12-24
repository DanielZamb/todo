import { expect, it } from "@effect/vitest";
import { runOracle } from "../src/oracle.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import {
  isCaptureEquality,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import { loadScenario, type Scenario } from "../src/scenario.ts";
import { importOrderRule } from "../src/scenario-import-order.ts";
import { taskBindings } from "../src/scenario-task-bindings.ts";

const batch = await loadScenario(
  new URL("../scenarios/http-m62-batch-edit.json", import.meta.url),
);
const imports = await loadScenario(
  new URL("../scenarios/http-m62-import.json", import.meta.url),
);
function step(scenario: Scenario, id: string) {
  const match = scenario.steps.find((s) => s.id === id);
  if (!match) throw new Error(id);
  return match;
}

it("compares both complete public request sequences with their own Version witnesses", () => {
  for (const [data, count, witnesses] of [
    [batch, 22, 52],
    [imports, 90, 277],
  ] as const) {
    expect(data.steps).toHaveLength(count);
    expect(oracleRules(data).witnesses).toHaveLength(witnesses);
    for (const role of ["candidate", "rewrite"] as const)
      expect(taskBindings(data, role).size).toBeGreaterThan(0);
  }
});

it("restricts the independent report clocks to their receipts and checks both nested clocks", () => {
  expect(batch.normalize.map((n) => n.step)).toEqual(["make-stale"]);
  expect(imports.normalize.slice(0, 8).map((n) => n.step)).toEqual([
    "absent-preview",
    "adopt-without-version",
    "mixed-preview",
    "mixed-apply",
    "close-preview-closing",
    "close-preview-stale-close",
    "intervening-edit",
    "close-reviewed-apply",
  ]);
  expect(imports.normalize).toHaveLength(21);
  for (const data of [batch, imports])
    for (const n of data.normalize) {
      const report = step(data, n.step);
      expect(
        registeredNormalization(report, n.path, data.id)?.accepts(
          "2026-11-22T01:02:03.456Z",
        ),
      ).toBe(true);
      expect(
        registeredNormalization(
          {
            ...report,
            input: {
              kind: "request",
              method: "GET",
              segments: ["profiles", "default", "tasks"],
            },
          },
          n.path,
          data.id,
        ),
      ).toBeUndefined();
    }
  const prefix = "/body/items/6/error/details/dependency_error";
  for (const id of ["mixed-preview", "mixed-apply"]) {
    const report = step(imports, id);
    expect(
      isCaptureEquality(
        imports.id,
        report,
        `${prefix}/details/blockers/0/updated_at`,
        `${prefix}/generated_at`,
      ),
    ).toBe(true);
    expect(
      isCaptureEquality(
        imports.id,
        report,
        `${prefix}/details/blockers/0/updated_at`,
        "/body/generated_at",
      ),
    ).toBe(false);
  }
  for (const id of ["preview", "apply"]) {
    const report = step(batch, id);
    for (const i of [1, 2])
      expect(
        isCaptureEquality(
          batch.id,
          report,
          `/body/items/${i}/error/generated_at`,
          "/body/generated_at",
        ),
      ).toBe(true);
    expect(
      registeredNormalization(report, "/body/generated_at", batch.id),
    ).toBeUndefined();
  }
});

it("reads the two distinct blockers in public Task id order and preserves their complete Task fields", () => {
  const report = step(imports, "distinct-preview");
  const field =
    "/body/items/2/error/details/dependency_error/details/blockers/0/priority";
  const rule = importOrderRule(imports.id, report, field);
  const first = {
    id: "bbbb",
    title: "First",
    priority: "P1",
    created_at: "2026-01-01T00:00:00.000Z",
  };
  const second = { ...first, id: "aaaa", title: "Second", priority: "P3" };
  const observed = new Map([
    ["distinct-first", { body: first }],
    ["distinct-second", { body: second }],
  ]);
  expect(rule?.read(observed)).toBe("P3");
  observed.set("distinct-second", { body: first });
  expect(rule?.read(observed)).toBeUndefined();
  expect(
    importOrderRule(imports.id, step(imports, "collision-preview"), field),
  ).toBeUndefined();
  expect(importOrderRule(batch.id, report, field)).toBeUndefined();
});

it("binds every cap History event to its own public reread and keeps the advice to six original witnesses", () => {
  const history = step(imports, "cap-apply-history");
  const repeat = step(imports, "cap-apply-history-repeat");
  expect(repeat).toBe(imports.steps.at(-2));
  expect(imports.steps.at(-1)?.id).toBe("import-rows-auth");
  expect(repeat.input).toEqual(history.input);
  expect(repeat.bindings).toEqual(history.bindings);
  const body = repeat.expect.find((e) => e.path === "/body");
  if (!body || !("value" in body))
    throw new Error("Missing cap History template");
  expect(body.value).toHaveLength(16);
  for (let i = 0; i < 16; i++) {
    const event = `/${i}/event/occurred_at`;
    expect(body.bindings).toContainEqual({
      valuePath: event,
      step: history.id,
      path: `/body${event}`,
    });
    if (i >= 3 && i <= 14) expect(history.capture).toContain(`/body${event}`);
  }
  expect(history.expect).toContainEqual({
    path: "/body/15/event/occurred_at",
    value: null,
    bindings: [
      { valuePath: "", step: "cap-apply-show", path: "/body/updated_at" },
    ],
  });
  expect(
    imports.differences
      ?.filter((d) => d.row === "http.import.dependency-advice-wording")
      .map((d) => d.step),
  ).toEqual([
    "cap-preview",
    "cap-preview",
    "cap-apply",
    "cap-apply",
    history.id,
    history.id,
  ]);
});

it("checks the writer against issuance and reconstructs the stamp for the actual Store version", () => {
  const before = step(batch, "before-cut"),
    history = step(batch, "preview-accepted-history");
  const writer = {
    id: "0123456789abcdef0123456789abcdef",
    kind: "token",
    profile: "default",
    scope: "read-write",
    name: "batch-read-write",
  };
  const observed = {
    status: 200,
    body: {
      unchanged: false,
      profiles: [
        {
          id: "work",
          name: "Work",
          created_at: "2026-06-01T00:00:00.000Z",
          updated_at: "2026-06-01T00:00:00.000Z",
        },
      ],
    },
  };
  const ctx = {
    input: before.input,
    observed,
    session: { bulkWriter: writer, storeUserVersion: 7 },
  };
  const actor = (name: string) =>
    registeredCapture(batch.id, history, "/body/0/actor", "candidate", {
      ...ctx,
      input: history.input,
      session: { ...ctx.session, bulkWriter: { ...writer, name } },
    });
  expect(actor("batch-read-write")?.(writer.id)).toBe(true);
  expect(actor("batch-read-only")?.(writer.id)).toBe(false);
  const v7 = "94056933a3097ac8a47d295c0b7f3a60d0e38d74a25d201640793ef5558c5b78";
  const v8 = "3a7164a15e9a41655f53de23e3bf93605d39b73f162e67ecdd00ca3985543266";
  expect(
    registeredCapture(batch.id, before, "/body/stamp", "candidate", ctx)?.(v7),
  ).toBe(true);
  expect(
    registeredCapture(batch.id, before, "/body/stamp", "candidate", ctx)?.(v8),
  ).toBe(false);
  expect(
    registeredCapture(batch.id, before, "/body/stamp", "rewrite", ctx)?.(v7),
  ).toBe(true);
  const migrated = { ...ctx, session: { ...ctx.session, storeUserVersion: 8 } };
  expect(
    registeredCapture(
      batch.id,
      before,
      "/body/stamp",
      "rewrite",
      migrated,
    )?.(v8),
  ).toBe(true);
  expect(
    registeredCapture(batch.id, before, "/body/stamp", "rewrite", {
      ...migrated,
      session: { ...migrated.session, storeUserVersion: 9 },
    })?.(v8),
  ).toBe(false);
  expect(
    registeredCapture(batch.id, history, "/body/0/actor", "rewrite", {
      ...ctx,
      input: history.input,
      session: { ...ctx.session, storeUserVersion: 9 },
    })?.(writer.id),
  ).toBe(true);
});

it("takes each reviewed close candidate from its singleton preview and rechecks the full raw refusal History", () => {
  const apply = step(imports, "close-reviewed-apply");
  for (const [index, id] of [
    "close-preview-closing",
    "close-preview-stale-close",
  ].entries()) {
    for (const k of ["external_id", "task_id", "from_version"])
      expect(apply.bindings).toContainEqual({
        inputPath: `/json/close_missing_candidates/${index}/${k}`,
        step: id,
        path: `/body/items/6/${k}`,
      });
  }
  for (const [id, src, leaf] of [
    ["preview-rejected-show", "mixed-preview", "task_id"],
    ["preview-blocker-show", "mixed-preview", "blockers/0/id"],
    ["apply-rejected-show", "mixed-apply", "task_id"],
  ] as const) {
    const show = step(imports, id);
    expect(show.bindings).toContainEqual({
      inputPath: "/segments/3",
      step: src,
      path: `/body/items/6/error/details/dependency_error/details/${leaf}`,
    });
    expect(
      show.expect
        .filter((e) => "bytes" in e)
        .map((e) => e.path)
        .sort(),
    ).toEqual(["/body/details/recovery", "/body/message"]);
  }
  const body = step(imports, "close-conflict-history-repeat").expect.find(
    (e) => e.path === "/body",
  );
  expect(
    body && "value" in body && Array.isArray(body.value) && body.value.length,
  ).toBe(3);
  if (!body || !("value" in body))
    throw new Error("Missing raw History template");
  expect(
    body.bindings?.every(
      (b) =>
        b.step === "close-conflict-history" && b.path === `/body${b.valuePath}`,
    ),
  ).toBe(true);
});

it("accepts a fresh rewrite Snapshot id only on the five Import applies", async () => {
  const claims =
    imports.differences?.filter(
      (w) => w.row === "http.operation.tasks.importtasks",
    ) ?? [];
  expect(claims.map((w) => w.step)).toEqual([
    "mixed-apply",
    "close-reviewed-apply",
    "collision-apply",
    "distinct-apply",
    "cap-apply",
  ]);
  const witness = claims[0];
  if (!witness) throw new Error("Missing Import witness");
  const report = step(imports, witness.step);
  const minimal = {
    id: imports.id,
    normalize: [],
    differences: [witness],
    steps: [
      {
        id: report.id,
        surface: report.surface,
        input: report.input,
        expect: [
          { path: "/status", value: 200 },
          { path: "/body/dry_run", value: false },
        ],
      },
    ],
  };
  const build = (source: string, snapshot?: string) => ({
    identity: { kind: "fixture" as const, source },
    withSession: async <T>(use: (session: object) => Promise<T>) => use({}),
    drivers: {
      http: async () => ({
        status: 200,
        body: {
          dry_run: false,
          ...(snapshot === undefined ? {} : { snapshot_id: snapshot }),
        },
      }),
    },
  });
  const candidate = build("candidate");
  for (const [id, kind] of [
    ["ee963db7-ea69-4221-b256-4f6996f6f205", "matched"],
    ["bad", "different"],
    [undefined, "different"],
  ] as const)
    expect(
      (await runOracle(minimal, { candidate, rewrite: build("rewrite", id) }))
        .kind,
    ).toBe(kind);
  expect(() =>
    oracleRules({
      ...imports,
      differences: [{ ...witness, step: "mixed-preview" }],
    }),
  ).toThrow("outside");
});
