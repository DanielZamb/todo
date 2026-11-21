import { appendFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import { runScenario, type ScenarioResult, sseDriver } from "../src/index.ts";
import { withFixture } from "./sse-owned-fixture.ts";

type Variant = "candidate" | "rewrite";
type Checks = readonly { path: string; value: Schema.Json }[];
const read = { kind: "read", stream: "events" };
const literalReady = [
  {
    path: "/frame",
    value: { event: "ready", data: null },
  },
];

function publish(
  variant: Variant,
  witness: string,
  reads: readonly Checks[],
): Promise<ScenarioResult> {
  return withFixture(async (owner) => {
    const result = await runScenario(
      {
        id: "served-sse-contract",
        normalize: [],
        steps: [
          {
            id: "open",
            surface: "sse",
            input: {
              kind: "open",
              stream: "events",
              path: `/profiles/fixture/events?case=${witness}`,
            },
            expect: [],
          },
          ...reads.map((checks, i) => ({
            id: `read-${i + 1}`,
            surface: "sse",
            input: read,
            expect: checks,
          })),
        ],
      },
      {
        drivers: { sse: sseDriver() },
        signal: owner.signal,
        withSession: (use) =>
          use({ openSse: owner.open, request: owner.request }),
      },
    );
    const path = process.env.TODO_SSE_TEST_EVIDENCE;
    if (path)
      appendFileSync(path, `${JSON.stringify({ variant, witness, result })}\n`);
    return result;
  }, variant);
}

it("rejects ready object through the served rewrite schema, and through the candidate Scenario literal", async () => {
  const rewrite = await publish("rewrite", "ready-object", [[]]);
  expect(rewrite).toMatchObject({
    kind: "failed",
    failure: {
      kind: "driver",
      step: "read-1",
      message: "/frame/data does not satisfy served schema",
    },
  });
  const candidate = await publish("candidate", "ready-object", [literalReady]);
  expect(candidate).toMatchObject({
    kind: "failed",
    failure: {
      kind: "assertion",
      step: "read-1",
      differences: [
        {
          path: "/frame",
          expected: { event: "ready", data: null },
          actual: { kind: "value", value: { event: "ready", data: {} } },
        },
      ],
    },
  });
}, 15_000);

it.each(["candidate", "rewrite"] as const)(
  "checks nested operation JSON and event kind in the %s document",
  async (variant) => {
    expect(
      await publish(variant, "operation-missing-event", [[]]),
    ).toMatchObject({
      kind: "failed",
      failure: {
        kind: "driver",
        step: "read-1",
        message: "/frame/data/event does not satisfy served schema",
      },
    });
    expect(await publish(variant, "unknown-event", [[]])).toMatchObject({
      kind: "failed",
      failure: {
        kind: "driver",
        step: "read-1",
        message: '/frame/event: undeclared SSE event kind "other"',
      },
    });
  },
  15_000,
);

it.each(["candidate", "rewrite"] as const)(
  "resolves the terminal cause schema from the %s document",
  async (variant) => {
    expect(await publish(variant, "invalid-terminal", [[]])).toMatchObject({
      kind: "failed",
      failure: {
        kind: "driver",
        step: "read-1",
        message: expect.stringContaining("/frame/data/0/error"),
      },
    });
  },
  15_000,
);

it("checks the declared operation envelope independently of the parsed body", async () => {
  expect(await publish("rewrite", "operation-missing-id", [[]])).toMatchObject({
    kind: "failed",
    failure: {
      kind: "driver",
      step: "read-1",
      message: "/frame/id does not satisfy served schema",
    },
  });
}, 15_000);

it("uses the served operation's status and media declarations", async () => {
  expect(await publish("rewrite", "unknown-status", [])).toMatchObject({
    kind: "failed",
    failure: {
      kind: "driver",
      step: "open",
      message:
        "GET /profiles/fixture/events?case=unknown-status HTTP 418: /status: response status is undeclared",
    },
  });
  expect(await publish("rewrite", "unknown-media", [])).toMatchObject({
    kind: "failed",
    failure: {
      kind: "driver",
      step: "open",
      message:
        "GET /profiles/fixture/events?case=unknown-media HTTP 401: /contentType: expected application/json",
    },
  });
}, 15_000);

it.each(["candidate", "rewrite"] as const)(
  "uses ready and reload literals against the %s controlled publication",
  async (variant) => {
    const result = await publish(variant, "reload", [
      literalReady,
      [
        {
          path: "/frame",
          value: {
            event: "reload",
            data: { generation: "fixture-generation", seq: 7 },
          },
        },
      ],
    ]);
    expect(result.kind).toBe("passed");
  },
  15_000,
);
