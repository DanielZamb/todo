import native from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import { vi } from "vitest";
import { withCleanup } from "../src/cleanup-error.mjs";
import { runScenario, type ScenarioResult, sseDriver } from "../src/index.ts";
import { loopbackPort } from "../src/listener.ts";
import { resultDetail } from "./result-detail.ts";
import { type Fixture, withFixture } from "./sse-owned-fixture.ts";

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
  observe?: (owner: Fixture, item: Fixture["transcript"][number]) => void,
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
        drivers: { sse: sseDriver((_, item) => observe?.(owner, item)) },
        signal: owner.signal,
        withSession(use) {
          return withCleanup(
            () => use({ openSse: owner.open, request: owner.request }),
            () => owner.finishStreams(),
          );
        },
      },
    );
    const path = process.env.TODO_SSE_TEST_EVIDENCE;
    if (path)
      appendFileSync(path, `${JSON.stringify({ variant, witness, result })}\n`);
    return result;
  }, variant);
}

async function publishWithFailedCensus(witness: string, expectFrame: Checks) {
  const spawnSync = native.spawnSync;
  const census = ["/bin/ps", "-ax", "-o", "pgid=,state="];
  const spy = vi.spyOn(native, "spawnSync");
  let client: number | undefined;
  let injected = false;
  try {
    const result = await publish(
      "rewrite",
      witness,
      [expectFrame],
      (owner, item) => {
        if (item.kind === "started") client = item.pgid;
        if (item.kind !== "bytes") return;
        spy.mockImplementation((file, args, options) => {
          const actual = spawnSync(file, args, options);
          if (
            !injected &&
            [file, ...(args ?? [])].join(" ") === census.join(" ")
          ) {
            injected = true;
            const stderr = "controlled post-frame census failure";
            process.stdout.write(
              `${JSON.stringify({
                command: census,
                root: owner.root,
                rootPresent: existsSync(owner.root),
                client,
                server: owner.server,
                listener: loopbackPort(owner.server.pgid),
                nativeStatus: actual.status,
                nativeStderr: String(actual.stderr),
                clientRows: String(actual.stdout)
                  .split("\n")
                  .filter(
                    (row) => row.trim().split(/\s+/u)[0] === String(client),
                  ),
                simulatedStatus: 1,
                simulatedStderr: stderr,
              })}\n`,
            );
            return { ...actual, status: 1, stderr: Buffer.from(stderr) };
          }
          return actual;
        });
      },
    );
    expect(injected).toBe(true);
    return { result, client };
  } finally {
    spy.mockRestore();
  }
}

it("reports the served-schema failure alongside a failed cleanup census", async () => {
  const { result, client } = await publishWithFailedCensus("ready-object", []);
  expect(result).toMatchObject({
    kind: "failed",
    failure: {
      kind: "teardown",
      message: expect.stringContaining("SSE client group cleanup failed"),
      during: {
        kind: "driver",
        step: "read-1",
        surface: "sse",
        message: "/frame/data does not satisfy served schema",
      },
      causes: expect.arrayContaining([
        `Cannot verify process group ${client}: /bin/ps -ax -o pgid=,state= exited 1: controlled post-frame census failure`,
      ]),
    },
  });
}, 15_000);

it("fails a completed Scenario on a failed cleanup census", async () => {
  const { result, client } = await publishWithFailedCensus(
    "reload",
    literalReady,
  );
  expect(result).toMatchObject({
    kind: "failed",
    steps: [
      { id: "open", observed: { kind: "stream", status: 200 } },
      {
        id: "read-1",
        observed: { kind: "frame", frame: { event: "ready", data: null } },
      },
    ],
    failure: {
      kind: "teardown",
      causes: expect.arrayContaining([
        `Cannot verify process group ${client}: /bin/ps -ax -o pgid=,state= exited 1: controlled post-frame census failure`,
      ]),
    },
  });
}, 15_000);

it("rejects ready object through the served rewrite schema, and through the candidate Scenario literal", async () => {
  const rewrite = await publish("rewrite", "ready-object", [[]]);
  expect(rewrite, resultDetail(rewrite)).toMatchObject({
    kind: "failed",
    failure: {
      kind: "driver",
      step: "read-1",
      message: "/frame/data does not satisfy served schema",
    },
  });
  const candidate = await publish("candidate", "ready-object", [literalReady]);
  expect(candidate, resultDetail(candidate)).toMatchObject({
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
