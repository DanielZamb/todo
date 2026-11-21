import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import { runScenario, ScenarioValidationError } from "../src/index.ts";

type Json = Schema.Json;
type Binding = { valuePath: string; step: string; path: string };
const capture = { value: "from-capture" };
const binding = { valuePath: "/id", step: "capture", path: "/value" };

function scenario({
  source = capture,
  actual = { view: { id: "from-capture" } },
  value = { id: null },
  bindings = [binding],
  path = "/view",
}: {
  source?: Json;
  actual?: Json;
  value?: Json;
  bindings?: readonly Binding[];
  path?: string;
} = {}) {
  return {
    id: "bound-expected-value",
    steps: [
      { id: "capture", surface: "http", input: source, expect: [] },
      {
        id: "read",
        surface: "http",
        input: actual,
        expect: [{ path, value, bindings }],
      },
    ],
    normalize: [{ step: "capture", path: "/value" }],
  };
}

function echo() {
  const seen: Json[] = [];
  return {
    seen,
    run: (document: unknown) =>
      runScenario(document, {
        withSession: async (use) => use(undefined),
        drivers: {
          http: async ({ input }) => {
            seen.push(input);
            return input;
          },
        },
      }),
  };
}

it("resolves an exact escaped slot from the earlier unnormalized observation", async () => {
  const template = { "a/b": [{ "~1": null }], keep: true };
  const document = {
    ...scenario({
      source: { "a/b": [{ "~1": 19 }] },
      actual: { view: { "a/b": [{ "~1": 19 }], keep: true } },
      value: template,
      bindings: [
        {
          valuePath: "/a~1b/0/~01",
          step: "capture",
          path: "/a~1b/0/~01",
        },
      ],
    }),
    normalize: [{ step: "capture", path: "/a~1b/0/~01" }],
  };
  expect((await echo().run(document)).kind).toBe("passed");
  expect(template).toEqual({ "a/b": [{ "~1": null }], keep: true });
});

it("keeps a bound null distinct from a missing result pointer", async () => {
  const input = {
    source: { value: null },
    value: null,
    path: "/view/id",
    bindings: [{ ...binding, valuePath: "" }],
  };
  const present = await echo().run(
    scenario({ ...input, actual: { view: { id: null } } }),
  );
  expect(present.kind).toBe("passed");
  const absent = await echo().run(scenario({ ...input, actual: { view: {} } }));
  expect(absent.kind === "failed" && absent.failure).toEqual({
    kind: "assertion",
    step: "read",
    differences: [
      { path: "/view/id", expected: null, actual: { kind: "missing" } },
    ],
  });
});

it.each([
  ["missing", {}],
  ["compound", { value: { id: "cannot-bind-object" } }],
] as const)(
  "rejects a %s expectation source before calling the consuming Driver",
  async (_, source) => {
    const backend = echo();
    const result = await backend.run({
      ...scenario({ source }),
      normalize: [],
    });
    expect(result.kind === "failed" && result.failure).toEqual({
      kind: "binding",
      step: "read",
      fromStep: "capture",
      path: "/value",
    });
    expect(backend.seen).toEqual([source]);
  },
);

const invalid = [
  {
    name: "same-step reference",
    document: scenario({ bindings: [{ ...binding, step: "read" }] }),
    error: /which must be an earlier step/,
  },
  {
    name: "non-null slot",
    document: scenario({ value: { id: "keep" } }),
    error: /needs a null expected value slot at "\/id"/,
  },
  {
    name: "absent slot",
    document: scenario({ value: {} }),
    error: /needs a null expected value slot at "\/id"/,
  },
  {
    name: "duplicate slot",
    document: scenario({ bindings: [binding, binding] }),
    error: /repeats expected value slot "\/id"/,
  },
  {
    name: "wildcard destination",
    document: scenario({ bindings: [{ ...binding, valuePath: "/*" }] }),
    error: /Expected an exact JSON Pointer/,
  },
];

for (const { name, document, error } of invalid) {
  it(`preflights a ${name} in an expectation binding`, async () => {
    const backend = echo();
    const run = backend.run(document);
    await expect(run).rejects.toBeInstanceOf(ScenarioValidationError);
    await expect(run).rejects.toThrow(error);
    expect(backend.seen).toEqual([]);
  });
}
