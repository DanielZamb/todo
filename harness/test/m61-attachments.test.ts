import { isAbsolute, join, resolve } from "node:path";
import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import { oracleRules } from "../src/oracle-rules.ts";
import {
  isCaptureEquality,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import {
  decodeScenario,
  loadScenario,
  type ScenarioStep,
} from "../src/scenario.ts";
import { taskBindings } from "../src/scenario-task-bindings.ts";

const data = await loadScenario(
  new URL("../scenarios/http-m61-attachments.json", import.meta.url),
);
function step(id: string) {
  const found = data.steps.find((s) => s.id === id);
  if (!found) throw new Error(id);
  return found;
}

it("compares the seven named batch clocks on their recorded request and response", () => {
  expect(data.steps).toHaveLength(68);
  expect(oracleRules(data).witnesses).toHaveLength(115);
  expect(data.steps.flatMap((s) => s.bindings ?? [])).toHaveLength(88);
  expect(data.steps.flatMap((s) => s.capture ?? [])).toHaveLength(38);
  expect(data.normalize.map((n) => n.step)).toEqual([
    "batch-dry",
    "batch",
    "batch-unchanged",
    "batch-empty",
    "missing-task-batch",
    "absent-empty",
    "absent-empty-dry",
  ]);
  for (const n of data.normalize) {
    const batch = step(n.step);
    const clock = registeredNormalization(batch, n.path, data.id);
    expect(n.path).toBe("/body/generated_at");
    expect(clock?.accepts("2026-11-21T22:33:44.123Z")).toBe(true);
    expect(clock?.accepts("2026-02-30T22:33:44Z")).toBe(false);
    expect(registeredNormalization(batch, "/body/id", data.id)).toBeUndefined();
    expect(
      registeredNormalization(
        { ...batch, id: "unregistered" },
        n.path,
        data.id,
      ),
    ).toBeUndefined();
  }
  const dry = step("batch-dry");
  const input = {
    kind: "request",
    method: "POST",
    segments: ["profiles", "m61", "attachments", "batch"],
  };
  for (const json of [
    { items: [], dry_run: true },
    { items: Array(7).fill(null), dry_run: false },
  ])
    expect(
      registeredNormalization(
        { ...dry, input: { ...input, json } },
        "/body/generated_at",
        data.id,
      ),
    ).toBeUndefined();
});

it("reconstructs the managed path from the configured database and resolved upload", () => {
  const upload = step("upload");
  const id = "06ff2914-ff63-449f-8cb4-0fd7ae2b00e4";
  const attachment = "584fe095-7208-4e5d-8fd8-1ac65daef283";
  const root = resolve("fixture", "configured");
  const database = join(root, "tasks.db");
  const path = join(
    root,
    "attachments",
    Buffer.from("m61").toString("hex"),
    Buffer.from(id).toString("hex"),
    Buffer.from(attachment).toString("hex") + ".png",
  );
  const segments = ["profiles", "m61", "tasks", id, "attachments", "upload"];
  const input = { segments, json: { mime_type: "image/png" } };
  const observed = {
    body: { attachments: [{ id }, { id }, { id: attachment }] },
  };
  const context = { session: { database }, input, observed };
  const accepts = (ctx: typeof context) =>
    registeredCapture(
      data.id,
      upload,
      "/body/attachments/2/path",
      "candidate",
      ctx,
    );
  expect(accepts(context)?.(path)).toBe(true);
  expect(accepts(context)?.(path + ".png")).toBe(false);
  expect(
    accepts({
      ...context,
      session: { database: join(root, "other", "tasks.db") },
    })?.(path),
  ).toBe(false);
  expect(
    accepts({
      ...context,
      input: {
        ...input,
        segments: segments.map((s) => (s === id ? attachment : s)),
      },
    })?.(path),
  ).toBe(false);
  expect(
    accepts({
      ...context,
      input: { ...input, json: { mime_type: "image/jpeg" } },
    })?.(path),
  ).toBe(false);
  expect(
    accepts({
      ...context,
      observed: { body: { attachments: [{ id }, { id }, { id }] } },
    })?.(path),
  ).toBe(false);
  expect(
    registeredCapture(data.id, upload, "/body/attachments/2/path")?.(path),
  ).toBe(false);
});

it("checks the first History actor against the writer's public Token metadata", () => {
  const history = step("history-after-dry-b");
  const id = "0123456789abcdef0123456789abcdef";
  const writer = {
    id,
    name: "writer",
    kind: "token",
    profile: "m61",
    scope: "read-write",
  };
  const accept = (record: typeof writer) =>
    registeredCapture(data.id, history, "/body/0/actor", "rewrite", {
      session: { attachmentWriter: record },
      input: history.input,
      observed: {},
    });
  expect(accept(writer)?.(id)).toBe(true);
  for (const record of [
    { ...writer, id: "f".repeat(32) },
    { ...writer, scope: "read-only" },
    { ...writer, name: "reader" },
    { ...writer, profile: "other" },
  ])
    expect(accept(record)?.(id)).toBe(false);
  expect(registeredCapture(data.id, history, "/body/0/actor")?.(id)).toBe(
    false,
  );
});

it("requires two independent upload Instants and preserves the reference-attach clock link", () => {
  const upload = step("upload"),
    attach = step("attach-link");
  for (const path of ["/body/attachments/2/added_at", "/body/updated_at"])
    expect(
      registeredCapture(data.id, upload, path)?.("2026-06-01T12:00:00Z"),
    ).toBe(true);
  expect(
    isCaptureEquality(
      data.id,
      upload,
      "/body/updated_at",
      "/body/attachments/2/added_at",
    ),
  ).toBe(false);
  expect(
    isCaptureEquality(
      data.id,
      attach,
      "/body/updated_at",
      "/body/attachments/0/added_at",
    ),
  ).toBe(true);
  for (const [target, path] of [
    [
      step("history-a"),
      "/body/16/event/violations/0/received/after/attachments/2/id",
    ],
    [step("history-c"), "/body/2/event/after/attachments/0/id"],
  ] as const) {
    expect(
      registeredCapture(
        data.id,
        target,
        path,
      )?.("8c89ea95-439e-49f8-affc-6be75b00446c"),
    ).toBe(true);
    expect(registeredNormalization(target, path, data.id)).toBeUndefined();
  }
});

it("binds the repeated 17-row History to previously observed scalars and preserves every other field", () => {
  const repeat = step("history-a-repeat");
  const body = repeat.expect.find((e) => e.path === "/body");
  if (
    !body ||
    !("value" in body) ||
    !Array.isArray(body.value) ||
    !body.bindings
  )
    throw new Error("Missing History template");
  expect(repeat.expect.map((e) => e.path)).toEqual([
    "/status",
    "/contentType",
    "/body",
  ]);
  expect(body.value).toHaveLength(17);
  expect(body.bindings).toHaveLength(164);
  for (const binding of body.bindings) {
    expect(binding.step).toBe("history-a");
    expect(binding.valuePath).not.toBe("");
    expect(binding.path).toBe("/body" + binding.valuePath);
  }
});

it("restricts each from_version to its public producer and Task, including batch items", () => {
  for (const role of ["candidate", "rewrite"] as const) {
    const matched = taskBindings(data, role);
    expect(matched.size).toBe(31);
    expect(
      [...matched.values()].every(
        (source) =>
          source.path ===
          (role === "candidate" ? "/body/row_version" : "/body/version"),
      ),
    ).toBe(true);
    const batch = step("batch");
    expect(() =>
      taskBindings(
        decodeScenario({
          ...data,
          steps: data.steps.map((s) =>
            s === batch
              ? {
                  ...s,
                  bindings: s.bindings?.map((b) =>
                    b.inputPath === "/json/items/0/task_id"
                      ? { ...b, step: "create-c" }
                      : b,
                  ),
                }
              : s,
          ),
        }),
        role,
      ),
    ).toThrow(/Version binding/);
  }
});

function hasAbsoluteValue(value: Schema.Json): boolean {
  if (typeof value === "string") return isAbsolute(value);
  return (
    typeof value === "object" &&
    value !== null &&
    Object.values(value).some(hasAbsoluteValue)
  );
}

it("refuses any stored expected value that starts with a slash", () => {
  const values = (s: ScenarioStep) =>
    s.expect.flatMap<Schema.Json>((e) =>
      "value" in e
        ? [e.value]
        : "bytes" in e
          ? e.bytes.filter((p): p is string => typeof p === "string")
          : [],
    );
  const stored = data.steps.flatMap(values);
  for (const difference of data.differences ?? [])
    for (const side of [difference.candidate, difference.rewrite])
      if (side.kind === "value") stored.push(side.value);
  expect(stored.filter(hasAbsoluteValue)).toEqual([]);
  expect(
    hasAbsoluteValue({
      attachments: [{ path: resolve("fixture", "copied.png") }],
    }),
  ).toBe(true);
});
