import { realpathSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import {
  deleteFingerprint,
  m63Accepts,
  m63Capture,
  m63Equality,
  m63Normalization,
} from "../src/oracle-m63.ts";
import { m63Plan, m63Plans, matchesM63Step } from "../src/oracle-m63-steps.ts";
import {
  isCaptureEquality,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import type { ScenarioStep } from "../src/scenario.ts";
import { withScratch } from "../src/scratch.ts";

const id = "http-m63-transfer";
function step(name: string, change: Partial<ScenarioStep> = {}): ScenarioStep {
  const plan = m63Plan(name);
  if (!plan) throw new Error(name);
  const input =
    plan.kind === "m63-fixture"
      ? { kind: plan.kind }
      : plan.kind === "m63-files"
        ? { kind: plan.kind, paths: [null, null, null] }
        : plan.kind === "m63-purge"
          ? {
              kind: plan.kind,
              mode: plan.mode,
              bearer: plan.bearer,
              profile: "m63-a",
              task: null,
              version: null,
            }
          : {
              kind: plan.kind,
              method: plan.method,
              segments: plan.segments,
              ...(plan.bearer !== undefined && { bearer: plan.bearer }),
            };
  return { id: name, surface: "http", input, expect: [], ...change } as never;
}
const instant = "2026-11-22T01:02:03.456Z";
const uuid = "6f1d0b1e-4c29-4b6e-8a53-0d5f2c9c7e11";

it("plans every step once, by kind, as the caller it runs as", () => {
  expect(m63Plans).toHaveLength(54);
  expect(new Set(m63Plans.map((entry) => entry.id)).size).toBe(54);
  for (const entry of m63Plans)
    expect(matchesM63Step(step(entry.id))).toBe(true);
  expect(m63Plan("delete-source")).toEqual({
    id: "delete-source",
    kind: "request",
    method: "DELETE",
    segments: ["profiles", "m63-a", "tasks", null],
    bearer: "owner",
  });
  expect(m63Plan("purge-apply")).toEqual({
    id: "purge-apply",
    kind: "m63-purge",
    bearer: "writer",
    mode: "apply",
  });
});

it("refuses a step that is not exactly its plan", () => {
  const base = step("copy-source");
  const input = base.input as {
    kind: string;
    method: string;
    segments: (string | null)[];
    bearer: string;
  };
  const changes: ScenarioStep[] = [
    { ...base, input: { ...input, method: "PATCH" } },
    { ...base, input: { ...input, bearer: "writer" } },
    { ...base, input: { ...input, kind: "probe" } },
    {
      ...base,
      input: {
        ...input,
        segments: ["profiles", "m63-b", "tasks", null, "copy"],
      },
    },
    { ...base, input: { ...input, segments: input.segments.slice(0, 4) } },
    { ...base, surface: "cli" },
    { ...base, id: "copy-elsewhere" },
    {
      ...base,
      bindings: [
        { inputPath: "/segments/4" as never, step: "x", path: "/y" as never },
      ],
    },
    {
      ...base,
      bindings: [
        { inputPath: "/bearer" as never, step: "x", path: "/y" as never },
      ],
    },
  ];
  for (const other of changes) {
    expect(matchesM63Step(other)).toBe(false);
    expect(m63Normalization(other, "/body/updated_at")).toBeUndefined();
    expect(m63Capture(other, "/body/id")).toBeUndefined();
    expect(m63Equality(other, "/body/updated_at", "/body/created_at")).toBe(
      false,
    );
  }
  expect(matchesM63Step(base)).toBe(true);
  // Binding the Task id slot is how the Scenario addresses a Task, and is allowed.
  expect(
    matchesM63Step({
      ...base,
      bindings: [
        { inputPath: "/segments/3" as never, step: "x", path: "/y" as never },
      ],
    }),
  ).toBe(true);
});

it("normalizes only an id, an instant or an actor, and never a position, Version, status or text", () => {
  const apply = step("purge-apply");
  const rule = m63Normalization(apply, "/reply/generated_at");
  expect(rule?.kind).toBe("instant");
  expect(rule?.valueType).toBe("RFC 3339 UTC instant");
  expect(m63Accepts("instant", instant)).toBe(true);
  for (const bad of [
    "2025-02-29T01:02:03Z",
    "yesterday",
    "2026-11-22T24:00:00Z",
    "2026-11-22 01:02:03Z",
    1,
    null,
  ])
    expect(m63Accepts("instant", bad)).toBe(false);
  const collision = step("create-collision");
  expect(m63Normalization(collision, "/body/id")?.kind).toBe("uuid");
  expect(m63Accepts("uuid", uuid)).toBe(true);
  expect(m63Accepts("uuid", "not-a-uuid")).toBe(false);
  const purged = step("history-purged");
  expect(m63Normalization(purged, "/body/16/actor")?.kind).toBe("actor");
  expect(m63Accepts("actor", "0123456789abcdef0123456789abcdef")).toBe(true);
  for (const bad of [
    "0123456789ABCDEF0123456789ABCDEF",
    "0123456789abcdef",
    "0123456789abcdef0123456789abcdef0",
    "",
  ])
    expect(m63Accepts("actor", bad)).toBe(false);
  for (const path of [
    "/status",
    "/contentType",
    "/body/title",
    "/body/message",
    "/body/operation_position/seq",
    "/body/seq",
    "/body/version",
    "/body/row_version",
    "/body/entity_version",
    "/body/to_version",
    "/body/from_version",
    "/body/attachments/0/path",
    "/body/dependency_fingerprint",
    "/reply/generated_at",
    "/headers/x-todo-contract-major",
  ])
    expect(m63Normalization(collision, path)).toBeUndefined();
  expect(m63Normalization(apply, "/reply/status")).toBeUndefined();
  expect(
    m63Normalization(step("fixture"), "/fixture/referencePath"),
  ).toBeUndefined();
  expect(m63Normalization(step("purge-route-probe"), "/body")).toBeUndefined();
  expect(
    m63Normalization(step("files-after-purge"), "/exists/0"),
  ).toBeUndefined();
});

it("captures an id, an instant, an actor, a session path and the Delete fingerprint at only those leaves", () => {
  const kinds = (name: string, path: string) =>
    m63Capture(step(name), path)?.kind;
  expect(kinds("create-anchor", "/body/id")).toBe("uuid");
  expect(kinds("create-anchor", "/body/created_at")).toBe("instant");
  expect(kinds("create-transfer", "/body/project_id")).toBe("uuid");
  expect(kinds("create-transfer", "/body/tags/0")).toBe("uuid");
  expect(kinds("history-copy", "/body/0/actor")).toBe("actor");
  expect(
    kinds("history-copy", "/body/0/event/task/attachments/1/added_at"),
  ).toBe("instant");
  expect(
    kinds("history-copy", "/body/0/event/copied_from/source_task_id"),
  ).toBe("uuid");
  expect(kinds("history-source-after-move", "/body/1/event/move_id")).toBe(
    "uuid",
  );
  expect(kinds("history-after-refusals", "/body/5/event/task_ids/0")).toBe(
    "uuid",
  );
  expect(kinds("upload-image", "/body/attachments/1/path")).toBe("path");
  expect(kinds("fixture", "/fixture/referencePath")).toBe("reference");
  expect(kinds("delete-source", "/body/dependency_fingerprint")).toBe(
    "fingerprint",
  );
  expect(kinds("delete-again", "/body/dependency_fingerprint")).toBe(
    "fingerprint",
  );
  for (const [name, path] of [
    ["create-anchor", "/body/dependency_fingerprint"],
    ["history-deleted", "/body/9/dependency_fingerprint"],
    ["create-anchor", "/body/title"],
    ["create-anchor", "/body/entity_version"],
    ["create-anchor", "/body/operation_position/seq"],
    ["create-anchor", "/body/operation_position/generation"],
    ["create-anchor", "/status"],
    ["create-anchor", "/body/attachments/path"],
    ["create-anchor", "/body/attachmentspath/0/path"],
    ["fixture", "/fixture/other"],
    ["purge-apply", "/reply/status"],
    ["files-before-purge", "/exists/0"],
    ["purge-route-probe", "/body/id"],
  ] as const)
    expect(kinds(name, path)).toBeUndefined();
});

it("accepts a session path or the reference file only inside this session's own root", () =>
  withScratch("m63-classifier", async (root) => {
    const canonical = realpathSync(root);
    const context = (session: unknown) => ({
      session,
      observed: {},
    });
    const own = context({ m63: { root } });
    expect(m63Accepts("reference", join(canonical, "reference.txt"), own)).toBe(
      true,
    );
    expect(m63Accepts("reference", join(canonical, "other.txt"), own)).toBe(
      false,
    );
    expect(m63Accepts("reference", `${canonical}x/reference.txt`, own)).toBe(
      false,
    );
    const managed = join(canonical, "attachments", "6d", "aa", "bb.png");
    expect(m63Accepts("path", managed, own)).toBe(true);
    for (const bad of [
      join(canonical, "reference.txt"),
      `${canonical}/attachments/../../escape.png`,
      `${canonical}x/attachments/a.png`,
      "/etc/hosts",
      "attachments/a.png",
      canonical,
      1,
    ])
      expect(m63Accepts("path", bad, own)).toBe(false);
    expect(m63Accepts("path", managed, context({}))).toBe(false);
    expect(m63Accepts("path", managed, undefined)).toBe(false);
    expect(m63Accepts("path", managed, context({ m63: {} }))).toBe(false);
  }));

it("recomputes the Delete fingerprint from the removed edges the response itself shows", () => {
  const edges = [
    { profile_id: "p", dependent_id: "b", blocker_id: "a" },
    { profile_id: "p", dependent_id: "a", blocker_id: "c" },
  ];
  const sha =
    "1a609fb18f69ec433790dbe73dca6cd23d999533f9c177c387253c768429a29e";
  expect(deleteFingerprint(edges)).toBe(sha);
  expect(deleteFingerprint([...edges].reverse())).toBe(sha);
  expect(
    deleteFingerprint([
      {
        profile_id: "m63-a",
        dependent_id: "11111111-1111-4111-8111-111111111111",
        blocker_id: "22222222-2222-4222-8222-222222222222",
      },
    ]),
  ).toBe("cbff94eb0e4160b1701530559d8fe4f3d852ebf7f81da4ba4f4aec5ffc3b69f2");
  const observed = (list: unknown) => ({
    body: { removed_dependencies: list },
  });
  const ctx = (list: unknown) => ({
    session: {},
    observed: observed(list) as never,
  });
  expect(m63Accepts("fingerprint", sha, ctx(edges))).toBe(true);
  expect(m63Accepts("fingerprint", sha, ctx([...edges].reverse()))).toBe(true);
  expect(m63Accepts("fingerprint", sha, ctx([edges[0]]))).toBe(false);
  expect(m63Accepts("fingerprint", sha, ctx([]))).toBe(false);
  // A Delete that removed nothing carries no fingerprint, even the hash of an empty list.
  expect(deleteFingerprint([])).toBe(
    "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
  );
  expect(m63Accepts("fingerprint", deleteFingerprint([]), ctx([]))).toBe(false);
  expect(m63Accepts("fingerprint", sha, ctx([{ profile_id: "p" }]))).toBe(
    false,
  );
  expect(m63Accepts("fingerprint", sha, ctx(undefined))).toBe(false);
  expect(m63Accepts("fingerprint", sha.replace(/^1/u, "2"), ctx(edges))).toBe(
    false,
  );
  expect(m63Accepts("fingerprint", sha, { session: {}, observed: {} })).toBe(
    false,
  );
  expect(m63Accepts("fingerprint", sha)).toBe(false);
});

it("ties only two ids or two instants of one response, the first of them captured", () => {
  const withCapture = (name: string, from: string) =>
    step(name, { capture: [from as never] });
  const tie = (name: string, path: string, from: string) =>
    isCaptureEquality(id, withCapture(name, from), path, from);
  expect(tie("create-anchor", "/body/updated_at", "/body/created_at")).toBe(
    true,
  );
  expect(tie("delete-source", "/body/deleted_at", "/body/updated_at")).toBe(
    true,
  );
  expect(
    tie(
      "history-copy",
      "/body/0/event/task/updated_at",
      "/body/0/event/occurred_at",
    ),
  ).toBe(true);
  expect(tie("create-anchor", "/body/id", "/body/project_id")).toBe(true);
  expect(tie("history-copy", "/body/1/actor", "/body/0/actor")).toBe(true);
  expect(
    tie("history-copy", "/body/1/actor", "/body/0/event/occurred_at"),
  ).toBe(false);
  // An instant is not an id, a position is not an instant, and a leaf is not its own echo.
  expect(tie("create-anchor", "/body/id", "/body/created_at")).toBe(false);
  expect(
    tie("create-anchor", "/body/operation_position/seq", "/body/created_at"),
  ).toBe(false);
  expect(tie("create-anchor", "/body/created_at", "/body/created_at")).toBe(
    false,
  );
  expect(tie("create-anchor", "/body/title", "/body/created_at")).toBe(false);
  expect(
    isCaptureEquality(
      id,
      step("create-anchor"),
      "/body/updated_at",
      "/body/created_at",
    ),
  ).toBe(false);
  expect(
    isCaptureEquality(
      id,
      withCapture("create-anchor", "/body/created_at"),
      "/body/updated_at",
      "/body/updated_at",
    ),
  ).toBe(false);
  expect(
    isCaptureEquality(
      id,
      withCapture("create-anchor", "/body/created_at"),
      "/body/updated_at",
      "/body/created_at",
    ),
  ).toBe(true);
});

it("registers each rule only for this Scenario's id", () => {
  const create = step("create-anchor");
  expect(
    registeredNormalization(step("purge-apply"), "/reply/generated_at", id),
  ).toBeDefined();
  expect(
    registeredNormalization(
      step("purge-apply"),
      "/reply/generated_at",
      "other",
    ),
  ).toBeUndefined();
  expect(registeredCapture(id, create, "/body/id")?.(uuid)).toBe(true);
  expect(registeredCapture(id, create, "/body/id")?.("nope")).toBe(false);
  expect(
    registeredCapture("other", step("history-copy"), "/body/0/actor"),
  ).toBeUndefined();
  expect(registeredCapture(id, create, "/body/title")).toBeUndefined();
  expect(
    isCaptureEquality(
      "other",
      {
        ...step("history-copy"),
        capture: ["/body/0/event/occurred_at" as never],
      },
      "/body/0/event/task/updated_at",
      "/body/0/event/occurred_at",
    ),
  ).toBe(false);
  expect(
    isCaptureEquality(
      id,
      {
        ...step("history-copy"),
        capture: ["/body/0/event/occurred_at" as never],
      },
      "/body/0/event/task/updated_at",
      "/body/0/event/occurred_at",
    ),
  ).toBe(true);
});

it("hands the build's own validators and session to the registered hooks", () =>
  withScratch("m63-classifier", async (root) => {
    const clock = registeredNormalization(
      step("purge-apply"),
      "/reply/generated_at",
      id,
    );
    expect(clock?.accepts(instant)).toBe(true);
    expect(clock?.accepts("yesterday")).toBe(false);
    const reference = registeredCapture(
      id,
      step("fixture"),
      "/fixture/referencePath",
      undefined,
      {
        session: { m63: { root } },
        observed: {},
        input: {},
      },
    );
    expect(reference?.(join(realpathSync(root), "reference.txt"))).toBe(true);
    expect(reference?.(join(realpathSync(root), "elsewhere.txt"))).toBe(false);
    const withoutSession = registeredCapture(
      id,
      step("fixture"),
      "/fixture/referencePath",
    );
    expect(withoutSession?.(join(realpathSync(root), "reference.txt"))).toBe(
      false,
    );
  }));
