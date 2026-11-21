import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import type { HttpSession } from "../src/http/driver.ts";
import {
  httpDriver,
  loadScenario,
  type OracleBuild,
  runOracle,
} from "../src/index.ts";
import { withScratch } from "../src/scratch.ts";

const [file] = process.argv.slice(2);
assert.ok(file);
const scenario = await loadScenario(file);
const roots: string[] = [];
const baseBody = {
  service: "todo-server",
  build: "fixture-build",
  contract: "fixture-contract",
};
const schema = {
  type: "object",
  properties: {
    service: { const: "todo-server" },
    build: { type: "string" },
    contract: { type: "string" },
  },
  required: ["service", "build", "contract"],
};
const majorHeader = { "x-todo-contract-major": "1" };

function build(
  side: "c15" | "rewrite",
  variant: "normal" | "drift" | "refusal" = "normal",
): OracleBuild<HttpSession> {
  const rewrite = side === "rewrite";
  const body = {
    ...baseBody,
    ...(rewrite && { contract_major: 1 }),
    ...(variant === "drift" && { unlisted: true }),
  };
  const openapi = {
    openapi: "3.1.0",
    info: { title: "Controlled health", version: "1" },
    paths: {
      "/health": {
        get: {
          responses: {
            200: {
              description: "Health",
              ...(rewrite && {
                headers: {
                  "X-Todo-Contract-Major": {
                    required: true,
                    schema: { const: "1" },
                  },
                },
              }),
              content: { "application/json": { schema } },
            },
          },
        },
      },
    },
  };
  return {
    identity: { kind: "fixture", source: `controlled ${side} health response` },
    drivers: { http: httpDriver },
    withSession: (use) =>
      withScratch("m18-controlled", async (root) => {
        roots.push(root);
        return use({
          async request(path, options) {
            assert.equal(options?.method, "GET");
            if (path === "/openapi.json") return Response.json(openapi);
            assert.equal(path, "/health");
            if (variant === "refusal")
              throw new Error("controlled request failure");
            return Response.json(body, { headers: rewrite ? majorHeader : {} });
          },
        });
      }),
  };
}

const green = await runOracle(scenario, {
  candidate: build("c15"),
  rewrite: build("rewrite"),
});
assert.equal(green.kind, "matched");
assert.deepEqual(
  green.differences.map(({ kind, path }) => [kind, path]),
  [
    ["ledger", "/body/contract_major"],
    ["ledger", "/headers/x-todo-contract-major"],
  ],
);
const drift = await runOracle(scenario, {
  candidate: build("c15"),
  rewrite: build("rewrite", "drift"),
});
assert.equal(drift.kind, "different");
assert.deepEqual(
  drift.differences.filter(({ kind }) => kind === "unexpected"),
  [
    {
      step: "health",
      path: "/body/unlisted",
      kind: "unexpected",
      candidate: { kind: "missing" },
      rewrite: { kind: "value", value: true },
    },
  ],
);
const refusal = await runOracle(scenario, {
  candidate: build("c15"),
  rewrite: build("rewrite", "refusal"),
});
assert.equal(refusal.kind, "incomplete");
assert.deepEqual(
  refusal.rewrite.result.kind === "failed" && refusal.rewrite.result.failure,
  {
    kind: "driver",
    step: "health",
    surface: "http",
    message: "controlled request failure",
  },
);
assert.equal(new Set(roots).size, 6);
for (const root of roots) assert.equal(existsSync(root), false);
console.log(
  JSON.stringify({
    fixture: scenario.id,
    green,
    drift,
    refusal,
    releasedRoots: roots.length,
  }),
);
