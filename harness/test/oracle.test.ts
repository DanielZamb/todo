import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import type { CliSession } from "../src/index.ts";
import {
  cliDriver,
  type OracleBuild,
  runOracle,
  type ScenarioDriver,
} from "../src/index.ts";

type Json = Schema.Json;
const value = (item: Json) => ({ kind: "value", value: item });
const missing = { kind: "missing" };
const step = (id: string) => ({ id, surface: "http", input: null, expect: [] });
const document = (id = "oracle-fixture") => ({
  id,
  steps: [step("read")],
  normalize: [],
});
const candidateIdentity = {
  kind: "fixture",
  source: "candidate fixture",
} as const;
const rewriteIdentity = { kind: "fixture", source: "rewrite fixture" } as const;

function fixture(
  identity: OracleBuild<{ next: number }>["identity"],
  ...observations: Json[]
) {
  const reply: ScenarioDriver<{ next: number }> = async ({ session }) => {
    const observed = observations[session.next++];
    if (observed === undefined) throw new Error("Fixture observation missing");
    return observed;
  };
  return {
    identity,
    withSession: async (use) => use({ next: 0 }),
    drivers: { http: reply, cli: reply, sse: reply },
  } satisfies OracleBuild<{ next: number }>;
}

function pair(candidate: Json, rewrite: Json) {
  return {
    candidate: fixture(candidateIdentity, candidate),
    rewrite: fixture(rewriteIdentity, rewrite),
  };
}

it("diffs unlisted fields, escapes pointers and detects array order, missing, null and type", async () => {
  const result = await runOracle(
    document(),
    pair(
      JSON.parse(
        '{"~left/right":2,"ordered":["first","second"],"length":[1],"object":{},"removed":null,"type":1}',
      ),
      JSON.parse(
        '{"~left/right":3,"ordered":["second","first"],"length":[1,null],"object":[],"added":null,"type":"1"}',
      ),
    ),
  );
  expect(result.kind).toBe("different");
  expect(result.differences).toEqual([
    {
      step: "read",
      path: "/added",
      kind: "unexpected",
      candidate: missing,
      rewrite: value(null),
    },
    {
      step: "read",
      path: "/length/1",
      kind: "unexpected",
      candidate: missing,
      rewrite: value(null),
    },
    {
      step: "read",
      path: "/object",
      kind: "unexpected",
      candidate: value({}),
      rewrite: value([]),
    },
    {
      step: "read",
      path: "/ordered/0",
      kind: "unexpected",
      candidate: value("first"),
      rewrite: value("second"),
    },
    {
      step: "read",
      path: "/ordered/1",
      kind: "unexpected",
      candidate: value("second"),
      rewrite: value("first"),
    },
    {
      step: "read",
      path: "/removed",
      kind: "unexpected",
      candidate: value(null),
      rewrite: missing,
    },
    {
      step: "read",
      path: "/type",
      kind: "unexpected",
      candidate: value(1),
      rewrite: value("1"),
    },
    {
      step: "read",
      path: "/~0left~1right",
      kind: "unexpected",
      candidate: value(2),
      rewrite: value(3),
    },
  ]);
});

it("keeps each build identity and compares JSON without its raw CLI duplicate", async () => {
  function cli(
    identity: typeof candidateIdentity | typeof rewriteIdentity,
    stdout: string,
  ) {
    return {
      identity,
      withSession: async (use) =>
        use({
          cliBytes: async () => ({
            exitCode: 0,
            signal: null,
            stdoutBytes: Buffer.from(stdout),
            stderrBytes: Buffer.from("fixture stderr\n"),
          }),
        }),
      drivers: { cli: cliDriver() },
    } satisfies OracleBuild<CliSession>;
  }
  const result = await runOracle(
    {
      ...document(),
      steps: [
        {
          ...step("read"),
          surface: "cli",
          input: { argv: [], output: "json" },
        },
      ],
    },
    {
      candidate: cli(candidateIdentity, '{"task":1}\n'),
      rewrite: cli(rewriteIdentity, '{ "task": 1 }'),
    },
  );
  expect(result.kind).toBe("matched");
  expect(result.differences).toEqual([]);
  expect(result.candidate.identity).toEqual(candidateIdentity);
  expect(result.rewrite.identity).toEqual(rewriteIdentity);
  expect(result.candidate.result.evidence).toEqual([
    {
      step: "read",
      raw: {
        exitCode: 0,
        signal: null,
        stdout: { encoding: "utf8", data: '{"task":1}\n' },
        stderr: { encoding: "utf8", data: "fixture stderr\n" },
      },
    },
  ]);
  expect(result.rewrite.result.evidence?.[0]?.raw).toHaveProperty(
    "stdout.data",
    '{ "task": 1 }',
  );
});

const compareGeneration = {
  ...document(),
  steps: [
    {
      ...step("initial"),
      expect: [{ path: "/generation", value: "initial" }],
    },
    {
      ...step("restore"),
      input: {
        kind: "request",
        method: "POST",
        segments: ["snapshots", "fixture", "restore"],
      },
      capture: ["/body/generation"],
    },
    {
      ...step("reload"),
      expect: [
        {
          path: "/frame",
          value: { event: "reload", data: { generation: null, seq: null } },
          bindings: [
            {
              step: "restore",
              path: "/body/generation",
              valuePath: "/data/generation",
            },
            {
              step: "restore",
              path: "/body/operation_position/seq",
              valuePath: "/data/seq",
            },
          ],
        },
      ],
    },
    {
      ...step("purge"),
      expect: [
        {
          path: "/generation",
          value: null,
          bindings: [
            { step: "restore", path: "/body/generation", valuePath: "" },
          ],
        },
      ],
    },
    {
      ...step("table"),
      expect: [
        {
          path: "/stdout",
          bytes: [
            "Generation: ",
            { step: "restore", path: "/body/generation" },
            "\r\n",
          ],
        },
      ],
    },
  ],
};

function generationRun(
  identity: typeof candidateIdentity | typeof rewriteIdentity,
  generation: string,
  changes: {
    initial?: string;
    reload?: Json;
    purge?: string;
    stdout?: string;
  } = {},
) {
  return fixture(
    identity,
    { generation: changes.initial ?? "initial" },
    { body: { generation, operation_position: { seq: 17 } } },
    {
      frame: {
        event: "reload",
        data: changes.reload ?? { generation, seq: 17 },
      },
    },
    { generation: changes.purge ?? generation },
    { stdout: changes.stdout ?? `Generation: ${generation}\r\n` },
  );
}

it("compares Restore bindings per build including Purge and exact expected bytes", async () => {
  const result = await runOracle(compareGeneration, {
    candidate: generationRun(candidateIdentity, "restored-left"),
    rewrite: generationRun(rewriteIdentity, "restored-right"),
  });
  expect(result.kind).toBe("matched");
  expect(
    result.differences.map(({ step, path, kind }) => [step, path, kind]),
  ).toEqual([
    ["restore", "/body/generation", "capture"],
    ["reload", "/frame/data/generation", "binding"],
    ["purge", "/generation", "binding"],
    ["table", "/stdout", "bytes"],
  ]);
});

it.each([
  ["initial", { initial: "legacy" }, "/generation", "initial", "legacy"],
  [
    "reload",
    { reload: { generation: "wrong", seq: 17 } },
    "/frame",
    { event: "reload", data: { generation: "restored-right", seq: 17 } },
    { event: "reload", data: { generation: "wrong", seq: 17 } },
  ],
  [
    "purge",
    { purge: "private-new-generation" },
    "/generation",
    "restored-right",
    "private-new-generation",
  ],
  [
    "table",
    { stdout: "Generation: restored-right\n" },
    "/stdout",
    "Generation: restored-right\r\n",
    "Generation: restored-right\n",
  ],
] as const)(
  "preserves the failed %s assertion before comparison",
  async (name, changes, path, expected, actual) => {
    const result = await runOracle(compareGeneration, {
      candidate: generationRun(candidateIdentity, "restored-left"),
      rewrite: generationRun(rewriteIdentity, "restored-right", changes),
    });
    expect(result.kind).toBe("incomplete");
    expect(result.candidate.result.kind).toBe("passed");
    const side = result.rewrite.result;
    expect(side.kind === "failed" && side.failure).toEqual({
      kind: "assertion",
      step: name,
      differences: [{ path, expected, actual: value(actual) }],
    });
  },
);

it("keeps a candidate assertion when its teardown also fails", async () => {
  const builds = pair("bad", "good");
  const result = await runOracle(
    {
      ...document(),
      steps: [{ ...step("read"), expect: [{ path: "", value: "good" }] }],
    },
    {
      ...builds,
      candidate: {
        ...builds.candidate,
        async withSession(use) {
          await use({ next: 0 });
          throw new Error("fixture teardown refused");
        },
      },
    },
  );
  expect(result.kind).toBe("incomplete");
  const side = result.candidate.result;
  expect(side.kind === "failed" && side.failure).toEqual({
    kind: "teardown",
    message: "fixture teardown refused",
    during: {
      kind: "assertion",
      step: "read",
      differences: [{ path: "", expected: "good", actual: value("bad") }],
    },
  });
  expect(result.rewrite.result.kind).toBe("passed");
});

it("waits for cancellation cleanup and records both unfinished runs", async () => {
  const abort = new AbortController();
  let cleaned = false;
  const builds = pair("good", "good");
  const result = await runOracle(document(), {
    signal: abort.signal,
    ...builds,
    candidate: {
      ...builds.candidate,
      withSession: async (use) => {
        try {
          return await use({ next: 0 });
        } finally {
          await Bun.sleep(5);
          cleaned = true;
        }
      },
      drivers: {
        http: async () => {
          abort.abort(new Error("fixture cancelled"));
          return "good";
        },
      },
    },
  });
  expect(cleaned).toBe(true);
  expect(result.kind).toBe("incomplete");
  const { candidate, rewrite } = result;
  expect(
    candidate.result.kind === "failed" && candidate.result.failure,
  ).toEqual({
    kind: "aborted",
    step: "read",
    message: "fixture cancelled",
  });
  expect(rewrite.result.kind === "failed" && rewrite.result.failure).toEqual({
    kind: "aborted",
    step: null,
    message: "fixture cancelled",
  });
});

it("refuses a session shared by both builds", async () => {
  const session = { next: 0 };
  const builds = pair("good", "good");
  const withSession = <A>(use: (session: { next: number }) => Promise<A>) =>
    use(session);
  const result = await runOracle(document(), {
    candidate: { ...builds.candidate, withSession },
    rewrite: { ...builds.rewrite, withSession },
  });
  expect(result.kind).toBe("incomplete");
  expect(result.rewrite.result).toMatchObject({
    kind: "failed",
    failure: { message: "Oracle requires a fresh session for each build" },
  });
});
