import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import {
  type CliSession,
  cliDriver,
  loadScenario,
  type OracleBuild,
  runOracle,
} from "../src/index.ts";

type Json = Schema.Json;
const value = (item: Json) => ({ kind: "value", value: item });
const request = (path: string, method = "GET") => ({
  kind: "request",
  method,
  path,
});
const step = (id: string, input: Json, surface = "http") => ({
  id,
  surface,
  input,
  expect: [],
});
const doc = (input: Json = request("/health"), surface = "http") => ({
  id: "oracle-policy-fixture",
  steps: [step("read", input, surface)],
  normalize: [],
});

function fixture(source: string, ...observations: Json[]) {
  async function reply({ session }: { session: { next: number } }) {
    const observed = observations[session.next++];
    if (observed === undefined) throw new Error("Missing fixture observation");
    return observed;
  }
  return {
    identity: { kind: "fixture", source },
    withSession: async (use) => use({ next: 0 }),
    drivers: { http: reply, cli: reply, sse: reply },
  } satisfies OracleBuild<{ next: number }>;
}
function pair(candidate: Json, rewrite: Json) {
  return {
    candidate: fixture("c15 fixture", candidate),
    rewrite: fixture("rewrite fixture", rewrite),
  };
}

const generatedAt = "/output/value/generated_at";
const init = {
  argv: [
    "init",
    "--profile",
    "test-profile",
    "--password-stdin",
    "--format",
    "json",
  ],
  output: "json",
};
const initResult = (generated_at: Json, copy: Json = "same") => ({
  exitCode: 0,
  output: {
    kind: "json",
    value: { generated_at, status: "initialized", copy },
  },
});
const normalize = [{ step: "read", path: generatedAt }];
const initScenario = { ...doc(init, "cli"), normalize };

it("normalizes only the init receipt timestamp, which is fresh on every invocation", async () => {
  const result = await runOracle(
    initScenario,
    pair(
      initResult("2026-06-01T12:00:00Z", "2026-06-01T12:00:00Z"),
      initResult("2026-06-01T12:00:01Z", "2026-06-01T12:00:01Z"),
    ),
  );
  expect(result.kind).toBe("different");
  expect(result.differences).toEqual([
    {
      step: "read",
      path: "/output/value/copy",
      kind: "unexpected",
      candidate: value("2026-06-01T12:00:00Z"),
      rewrite: value("2026-06-01T12:00:01Z"),
    },
    {
      step: "read",
      path: generatedAt,
      kind: "normalization",
      candidate: value("2026-06-01T12:00:00Z"),
      rewrite: value("2026-06-01T12:00:01Z"),
      reason:
        "The CLI reads the wall clock for each init receipt. No earlier operation returns that receipt's timestamp.",
    },
  ]);
  expect(result.candidate.result.steps[0]?.observed).toEqual(
    initResult("2026-06-01T12:00:00Z", "2026-06-01T12:00:00Z"),
  );
  const typeChanged = await runOracle(
    initScenario,
    pair(initResult("2026-06-01T12:00:00Z"), initResult(17)),
  );
  expect(typeChanged.kind).toBe("incomplete");
  expect(typeChanged.differences[0]?.kind).toBe("unexpected");
});

it("cannot bind the next init receipt timestamp from the earlier invocation", async () => {
  const first = initResult("2026-06-01T12:00:00Z");
  const second = initResult("2026-06-01T12:00:01Z");
  const result = await runOracle(
    {
      ...doc(),
      steps: [
        step("first-init", init, "cli"),
        {
          ...step(
            "next-init",
            {
              ...init,
              argv: [
                "init",
                "--profile",
                "next-profile",
                "--password-stdin",
                "--format",
                "json",
              ],
            },
            "cli",
          ),
          expect: [
            {
              path: generatedAt,
              value: null,
              bindings: [
                { step: "first-init", path: generatedAt, valuePath: "" },
              ],
            },
          ],
        },
      ],
    },
    {
      candidate: fixture("c15 fixture", first, second),
      rewrite: fixture("rewrite fixture", first, second),
    },
  );
  expect(result.kind).toBe("incomplete");
  expect(result.candidate.result).toMatchObject({
    failure: {
      kind: "assertion",
      step: "next-init",
      differences: [
        {
          path: generatedAt,
          expected: "2026-06-01T12:00:00Z",
          actual: value("2026-06-01T12:00:01Z"),
        },
      ],
    },
  });
});

function cliReceipt(generated_at: string) {
  return {
    identity: { kind: "fixture", source: "init stdout bytes" },
    withSession: async (use) =>
      use({
        cliBytes: async () => ({
          exitCode: 0,
          signal: null,
          stdoutBytes: Buffer.from(
            JSON.stringify({ status: "initialized", generated_at }),
          ),
          stderrBytes: Buffer.alloc(0),
        }),
      }),
    drivers: { cli: cliDriver() },
  } satisfies OracleBuild<CliSession>;
}

it("waives only real UTC timestamp values from the CLI Driver", async () => {
  const first = "2026-02-28T12:00:00Z";
  const candidate = cliReceipt(first);
  const valid = await runOracle(initScenario, {
    candidate,
    rewrite: cliReceipt("2026-02-28T12:00:00.123Z"),
  });
  expect(valid.kind).toBe("matched");
  for (const malformed of ["not a timestamp", "2026-02-30T12:00:00Z"]) {
    const result = await runOracle(initScenario, {
      candidate,
      rewrite: cliReceipt(malformed),
    });
    expect(result.kind).toBe("incomplete");
    expect(result.rewrite.result).toMatchObject({
      failure: {
        kind: "normalization",
        step: "read",
        path: generatedAt,
        expectedType: "RFC 3339 UTC instant",
      },
    });
    expect(result.differences).toEqual([
      {
        step: "read",
        path: generatedAt,
        kind: "unexpected",
        candidate: value(first),
        rewrite: value(malformed),
      },
    ]);
    expect(result.rewrite.result.evidence?.[0]?.raw).toHaveProperty(
      "stdout.data",
      JSON.stringify({ status: "initialized", generated_at: malformed }),
    );
  }
});

it("refuses equal malformed timestamps before comparing structure", async () => {
  const invalid = cliReceipt("not a timestamp");
  const both = await runOracle(initScenario, {
    candidate: invalid,
    rewrite: invalid,
  });
  expect(both.kind).toBe("incomplete");
  expect(both.differences).toEqual([]);
  for (const side of [both.candidate, both.rewrite]) {
    expect(side.result).toMatchObject({
      failure: {
        kind: "normalization",
        step: "read",
        path: generatedAt,
        expectedType: "RFC 3339 UTC instant",
      },
    });
    expect(side.result.evidence?.[0]?.raw).toHaveProperty(
      "stdout.data",
      '{"status":"initialized","generated_at":"not a timestamp"}',
    );
  }
});

it("refuses a registered timestamp pointer from another operation", async () => {
  const scenario = {
    ...doc({ ...init, argv: ["login", ...init.argv.slice(1)] }, "cli"),
    normalize,
  };
  await expect(
    runOracle(scenario, pair(initResult("old"), initResult("new"))),
  ).rejects.toThrow(
    "no normalization registered for read:/output/value/generated_at on this operation",
  );
});

it.each([
  ["version", 2, 3],
  ["title", "expected", "unexpected"],
] as const)(
  "refuses deterministic %s for normalization and capture",
  async (key, left, right) => {
    const path = `/body/${key}`;
    const target = request("/profiles/fixture/tasks/task");
    const candidate = { body: { [key]: left } };
    const rewrite = { body: { [key]: right } };
    await expect(
      runOracle(
        { ...doc(target), normalize: [{ step: "read", path }] },
        pair(candidate, rewrite),
      ),
    ).rejects.toThrow(
      `no normalization registered for read:${path} on this operation`,
    );
    await expect(
      runOracle(
        {
          ...doc(target),
          steps: [
            { ...step("read", target), capture: [path] },
            {
              ...step("again", target),
              expect: [
                {
                  path,
                  value: null,
                  bindings: [{ step: "read", path, valuePath: "" }],
                },
              ],
            },
          ],
        },
        {
          candidate: fixture("c15 fixture", candidate, candidate),
          rewrite: fixture("rewrite fixture", rewrite, rewrite),
        },
      ),
    ).rejects.toThrow(
      `no capture registered for read:${path} on this operation`,
    );
  },
);

const health = await loadScenario(
  new URL("../fixtures/m1-8/health-additions.json", import.meta.url),
);
const [major, header] = health.differences ?? [];
if (!major || !header)
  throw new Error("The health fixture needs both witnesses");
const body = {
  service: "todo-server",
  contract: "fixture-fingerprint",
  build: "fixture-build",
};
const leftHealth = {
  status: 200,
  contentType: "application/json",
  headers: {},
  body,
};
const rightHealth = {
  ...leftHealth,
  headers: { "x-todo-contract-major": "1" },
  body: { ...body, contract_major: 1 },
};

it("composes both real-response-shaped health witnesses with distinct canonical rows", async () => {
  const result = await runOracle(health, pair(leftHealth, rightHealth));
  expect(result.kind).toBe("matched");
  expect(result.differences).toEqual([
    { ...major, kind: "ledger" },
    { ...header, kind: "ledger" },
  ]);
  expect(result.unwitnessed).toEqual([]);
});

it.each([
  ["http", request("/profiles/fixture/tasks/task")],
  [
    "sse",
    { kind: "open", stream: "fixture", path: "/profiles/fixture/events" },
  ],
] as const)(
  "allows the header witness on a %s response",
  async (surface, input) => {
    const result = await runOracle(
      {
        ...doc(input, surface),
        differences: [{ ...header, step: "read" }],
      },
      pair(
        { status: 401, headers: {} },
        { status: 401, headers: { "x-todo-contract-major": "1" } },
      ),
    );
    expect(result.kind).toBe("matched");
    expect(result.differences).toEqual([
      { ...header, step: "read", kind: "ledger" },
    ]);
  },
);

it("refuses a health row borrowed for a Task title", async () => {
  const scenario = {
    ...doc(request("/profiles/fixture/tasks/task")),
    differences: [
      {
        ...major,
        step: "read",
        path: "/body/title",
        candidate: value("expected"),
        rewrite: value("unexpected"),
      },
    ],
  };
  await expect(
    runOracle(
      scenario,
      pair({ body: { title: "expected" } }, { body: { title: "unexpected" } }),
    ),
  ).rejects.toThrow("witness is outside the Ledger operation or pointer");
  await expect(
    runOracle(
      {
        ...scenario,
        differences: [{ ...major, step: "read" }],
      },
      pair(leftHealth, rightHealth),
    ),
  ).rejects.toThrow("witness is outside the Ledger operation or pointer");
  await expect(
    runOracle(
      {
        ...health,
        differences: [{ ...major, path: "/body/title" }],
      },
      pair(leftHealth, rightHealth),
    ),
  ).rejects.toThrow("witness is outside the Ledger operation or pointer");
});

it("requires an eligible row, its exact ruling, a witness spec and distinct locations", async () => {
  const builds = pair(leftHealth, rightHealth);
  for (const changes of [
    { row: "http.this-row-does-not-exist" },
    { ruling: "0003-httpapi-openapi-single-contract.md" },
    {
      row: "http.conflict-null.create",
      ruling: "decisions.md#error responses declared but unreachable",
    },
  ]) {
    await expect(
      runOracle({ ...health, differences: [{ ...major, ...changes }] }, builds),
    ).rejects.toThrow("needs an eligible policy and its exact ruling");
  }
  await expect(
    runOracle(
      {
        ...health,
        differences: [
          {
            ...major,
            row: "http.openapi.content",
            ruling: "0003-httpapi-openapi-single-contract.md",
          },
        ],
      },
      builds,
    ),
  ).rejects.toThrow("row has no witness spec");
  await expect(
    runOracle({ ...health, differences: [major, major] }, builds),
  ).rejects.toThrow("multiple comparison rules at health:/body/contract_major");
});

it("refuses incorrect fixed literals and keeps an absent or mismatched witness open", async () => {
  for (const changes of [{ candidate: value(null) }, { rewrite: value(2) }]) {
    await expect(
      runOracle(
        {
          ...health,
          differences: [{ ...major, ...changes }],
        },
        pair(leftHealth, rightHealth),
      ),
    ).rejects.toThrow("witness differs from the Ledger's fixed literals");
  }
  const result = await runOracle(
    health,
    pair(
      {
        ...leftHealth,
        body: { ...body, contract_major: null },
      },
      {
        ...rightHealth,
        headers: {},
      },
    ),
  );
  expect(result.kind).toBe("different");
  expect(result.differences).toEqual([
    {
      step: "health",
      path: "/body/contract_major",
      kind: "unexpected",
      candidate: value(null),
      rewrite: value(1),
    },
  ]);
  expect(result.unwitnessed).toEqual([major, header]);
});

it("fails on a missing witness only when the rest of the two observations is equal", async () => {
  const result = await runOracle(health, pair(leftHealth, leftHealth));
  expect(result.kind).toBe("different");
  expect(result.differences).toEqual([]);
  expect(result.unwitnessed).toEqual([major, header]);
});
