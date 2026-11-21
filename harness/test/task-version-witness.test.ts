import { expect, it } from "@effect/vitest";
import {
  compareTaskVersions,
  versionWitnesses,
} from "../fixtures/m1-9/controlled-versions.ts";
import { type OracleBuild, runOracle } from "../src/index.ts";

it("compares only the declared live Task Version fields and response headers", async () => {
  const result = await compareTaskVersions("normal");
  expect(result.kind).toBe("matched");
  expect(result.unwitnessed).toEqual([]);
  expect(result.differences).toHaveLength(12);
  expect(
    result.differences.find(
      (difference) =>
        difference.step === "cli-conflict" &&
        difference.path === "/output/value/details/latest/version",
    ),
  ).toEqual({
    step: "cli-conflict",
    path: "/output/value/details/latest/version",
    kind: "ledger",
    row: "cli.task-error-version.edit.latest",
    ruling: "decisions.md#one Task Version on the wire",
    candidate: { kind: "missing" },
    rewrite: { kind: "value", value: 2 },
  });
});

it("refuses a Version rename that also changes its value, even with exact citations", async () => {
  const result = await compareTaskVersions("wrong-version");
  expect(result.kind).toBe("different");
  expect(result.unwitnessed).toHaveLength(9);
  expect(result.differences).toContainEqual({
    step: "edit",
    path: "/body/version",
    kind: "unexpected",
    candidate: { kind: "missing" },
    rewrite: { kind: "value", value: 3 },
  });
});

it("reports raw History Version drift at its exact snapshot pointer", async () => {
  const result = await compareTaskVersions("wrong-history");
  expect(result.kind).toBe("different");
  expect(
    result.differences.filter(({ kind }) => kind === "unexpected"),
  ).toEqual([
    {
      step: "history",
      path: "/body/0/event/after/row_version",
      kind: "unexpected",
      candidate: { kind: "value", value: 2 },
      rewrite: { kind: "value", value: 3 },
    },
  ]);
});

const editInput = {
  kind: "request",
  method: "PATCH",
  segments: ["profiles", "test", "tasks", "fixture"],
};
const editRow = "http.task-version.tasks-edit.200.body";
const jsonEdit = { argv: ["edit", "fixture"], output: "json" };
const cliRow = "cli.task-error-version.edit.latest";
const cliLatest = "/output/value/details/latest";
const invalidScope = "witness is outside the Ledger operation or pointer";
const unopened = {
  identity: { kind: "fixture", source: "validation failure before a session" },
  drivers: {},
  async withSession<A>(): Promise<A> {
    throw new Error("Invalid witness reached a session");
  },
} satisfies OracleBuild<object>;

it.each([
  [
    "HTTP method",
    "http",
    { ...editInput, method: "GET" },
    editRow,
    "/body",
    invalidScope,
  ],
  [
    "HTTP history path",
    "http",
    { ...editInput, segments: [...editInput.segments, "history"] },
    editRow,
    "/body",
    invalidScope,
  ],
  [
    "HTTP Conflict path",
    "http",
    editInput,
    editRow,
    "/body/latest",
    invalidScope,
  ],
  [
    "CLI command",
    "cli",
    { ...jsonEdit, argv: ["show", "fixture"] },
    cliRow,
    cliLatest,
    invalidScope,
  ],
  [
    "CLI byte mode",
    "cli",
    { ...jsonEdit, output: "bytes" },
    cliRow,
    cliLatest,
    invalidScope,
  ],
  [
    "CLI success Task",
    "cli",
    jsonEdit,
    cliRow,
    "/output/value/task",
    invalidScope,
  ],
] as const)(
  "limits the Version witness by %s",
  async (_, surface, input, row, task, message) => {
    await expect(
      runOracle(
        {
          id: "wrong-task-version-witness",
          steps: [{ id: "edit", surface, input, expect: [] }],
          normalize: [],
          differences: versionWitnesses(row, "edit", task, 2),
        },
        { candidate: unopened, rewrite: unopened },
      ),
    ).rejects.toThrow(message);
  },
);

it("requires the fixed entity version literal in the ruling", async () => {
  const [entity] = versionWitnesses(editRow, "edit", "/body", 2);
  expect(entity?.path).toBe("/body/entity_version");
  await expect(
    runOracle(
      {
        id: "wrong-entity-version-witness",
        steps: [{ id: "edit", surface: "http", input: editInput, expect: [] }],
        normalize: [],
        differences: [{ ...entity, candidate: { kind: "value", value: 2 } }],
      },
      { candidate: unopened, rewrite: unopened },
    ),
  ).rejects.toThrow("witness differs from the Ledger's fixed literals");
});

it("refuses even a single version citation when the rewrite retains both aliases", async () => {
  const result = await compareTaskVersions("retained-aliases");
  expect(result.kind).toBe("different");
  expect(result.unwitnessed.map(({ path }) => path)).toEqual(["/body/version"]);
});

it("refuses a 200 replacement citation when both observed statuses are 422", async () => {
  const result = await compareTaskVersions("wrong-status");
  expect(result.kind).toBe("different");
  expect(result.unwitnessed.map(({ path }) => path)).toEqual([
    "/body/entity_version",
    "/body/row_version",
    "/body/version",
  ]);
});
