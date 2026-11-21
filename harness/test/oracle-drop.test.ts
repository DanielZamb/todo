import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import { httpDriver, type OracleBuild, runOracle } from "../src/index.ts";

const route = "/local/nudge";
const refusal = { message: "Local proof required" };
const value = (item: Schema.Json) => ({ kind: "value", value: item });
const missing = { kind: "missing" };

function probe(
  declared: boolean,
  status: number,
  body: Schema.Json,
  major = false,
) {
  const type = typeof body === "string" ? "text/plain" : "application/json";
  const openapi = {
    openapi: "3.1.0",
    info: { title: "Dropped route fixture", version: "1" },
    paths: declared
      ? {
          [route]: {
            post: {
              responses: {
                [status]: {
                  description: "Fixture",
                  content: {
                    [type]: {
                      schema: {
                        type: typeof body === "string" ? "string" : "object",
                      },
                    },
                  },
                },
              },
            },
          },
        }
      : {},
  };
  return {
    identity: { kind: "fixture", source: "served dropped route contract" },
    drivers: { http: httpDriver },
    withSession: async (use) =>
      use({
        async request(path) {
          if (path === "/openapi.json") return Response.json(openapi);
          if (path !== route) throw new Error("Unexpected fixture request");
          const headers = {
            "content-type": type,
            ...(major && { "x-todo-contract-major": "1" }),
          };
          return new Response(
            typeof body === "string" ? body : JSON.stringify(body),
            { status, headers },
          );
        },
      }),
  } satisfies OracleBuild<{ request(path: string): Promise<Response> }>;
}

const citation = {
  row: "http.operation.local.nudge",
  ruling: "0003-httpapi-openapi-single-contract.md",
  step: "nudge",
};
const status = {
  ...citation,
  path: "/status",
  candidate: value(400),
  rewrite: value(404),
};
const contentType = {
  ...citation,
  path: "/contentType",
  candidate: value("application/json"),
  rewrite: value("text/plain"),
};
const header = {
  row: "http.header.contract-major",
  ruling: "decisions.md#contract major-version names",
  step: "nudge",
  path: "/headers/x-todo-contract-major",
  candidate: missing,
  rewrite: value("1"),
};
const responseBody = (rewrite: Schema.Json) => ({
  ...citation,
  path: "/body",
  candidate: value(refusal),
  rewrite: value(rewrite),
});
const document = {
  id: "drop-fixture",
  normalize: [],
  steps: [
    {
      id: "nudge",
      surface: "http",
      input: { kind: "probe", path: route, method: "POST" },
      expect: [],
    },
  ],
};
const c15 = probe(true, 400, refusal);
const dropped = probe(false, 404, "Not Found", true);

it("credits the genuine drop and keeps the coexisting header diff visible", async () => {
  const witnesses = [responseBody("Not Found"), contentType, status];
  const result = await runOracle(
    { ...document, differences: witnesses },
    {
      candidate: c15,
      rewrite: dropped,
    },
  );
  expect(result.kind).toBe("different");
  expect(result.differences.filter(({ kind }) => kind === "ledger")).toEqual(
    witnesses.map((item) => ({ ...item, kind: "ledger" })),
  );
  expect(
    result.differences.filter(({ kind }) => kind === "unexpected"),
  ).toEqual([
    {
      step: "nudge",
      path: header.path,
      kind: "unexpected",
      candidate: missing,
      rewrite: value("1"),
    },
  ]);
  expect(result.candidate.result.evidence).toEqual([
    {
      step: "nudge",
      raw: {
        kind: "http-probe",
        method: "POST",
        pathname: route,
        declared: true,
        status: 400,
      },
    },
  ]);
  expect(result.rewrite.result.evidence).toEqual([
    {
      step: "nudge",
      raw: {
        kind: "http-probe",
        method: "POST",
        pathname: route,
        declared: false,
        status: 404,
      },
    },
  ]);
  const composing = await runOracle(
    { ...document, differences: [...witnesses, header] },
    {
      candidate: c15,
      rewrite: dropped,
    },
  );
  expect(composing.kind).toBe("matched");
  expect(composing.unwitnessed).toEqual([]);
});

it.each([400, 404] as const)(
  "refuses dropped-route credit for a declared %s",
  async (rewriteStatus) => {
    const body = { message: "Still declared" };
    const witnesses = [
      responseBody(body),
      ...(rewriteStatus === 404 ? [status] : []),
    ];
    const result = await runOracle(
      { ...document, differences: witnesses },
      {
        candidate: c15,
        rewrite: probe(true, rewriteStatus, body),
      },
    );
    expect(result.candidate.result.kind).toBe("passed");
    expect(result.rewrite.result.kind).toBe("passed");
    expect(result.kind).toBe("different");
    expect(result.unwitnessed).toEqual(witnesses);
    expect(result.differences.every(({ kind }) => kind === "unexpected")).toBe(
      true,
    );
    expect(result.rewrite.result.evidence).toEqual([
      {
        step: "nudge",
        raw: {
          kind: "http-probe",
          method: "POST",
          pathname: route,
          declared: true,
          status: rewriteStatus,
        },
      },
    ]);
  },
);

it("fails the probe if the undeclared route answers 200", async () => {
  const result = await runOracle(
    { ...document, differences: [status] },
    {
      candidate: c15,
      rewrite: probe(false, 200, "Not Found"),
    },
  );
  expect(result.kind).toBe("incomplete");
  expect(result.rewrite.result).toMatchObject({
    failure: {
      kind: "driver",
      step: "nudge",
      surface: "http",
      message: "POST /local/nudge HTTP 200: expected 404 for absent operation",
    },
  });
});

it("requires evidence that the candidate document declares the dropped route", async () => {
  const witnesses = [responseBody("Not Found")];
  const result = await runOracle(
    { ...document, differences: witnesses },
    {
      candidate: probe(false, 404, refusal),
      rewrite: probe(false, 404, "Not Found"),
    },
  );
  expect(result.kind).toBe("different");
  expect(result.unwitnessed).toEqual(witnesses);
});
