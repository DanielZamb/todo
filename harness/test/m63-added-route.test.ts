import { expect, it } from "@effect/vitest";
import { httpDriver, type OracleBuild, runOracle } from "../src/index.ts";

const route = "/profiles/m63-a/tasks/m63-absent-task/purge";
const value = (item: unknown) => ({ kind: "value", value: item });
const notFound = {
  _tag: "NotFound",
  message: "Task not found in Profile m63-a (m63-a).",
  exit_code: 3,
};

/**
 * One build serving POST /purge, or not. `declared` puts the route in its
 * served document; `body` is what it answers (null: no content at all).
 */
function build(declared: boolean, body: unknown) {
  const openapi = {
    openapi: "3.1.0",
    info: { title: "Added route fixture", version: "1" },
    paths: declared
      ? {
          [route]: {
            post: {
              responses: {
                404: {
                  description: "Fixture",
                  ...(body !== null && {
                    content: {
                      "application/json": { schema: { type: "object" } },
                    },
                  }),
                },
              },
            },
          },
        }
      : {},
  };
  return {
    identity: { kind: "fixture", source: "served added route contract" },
    drivers: { http: httpDriver },
    withSession: async (use) =>
      use({
        async request(path) {
          if (path === "/openapi.json") return Response.json(openapi);
          if (path !== route) throw new Error("Unexpected fixture request");
          return body === null
            ? new Response(null, { status: 404 })
            : Response.json(body, { status: 404 });
        },
      }),
  } satisfies OracleBuild<{ request(path: string): Promise<Response> }>;
}

const citation = {
  row: "http.tasks.purge",
  ruling: "decisions.md#Purge contract (asked by PLATFORM, M6-3)",
  step: "purge",
};
const witnesses = [
  {
    ...citation,
    path: "/contentType",
    candidate: value(null),
    rewrite: value("application/json"),
  },
  {
    ...citation,
    path: "/body",
    candidate: value(null),
    rewrite: value(notFound),
  },
];
const document = {
  id: "added-fixture",
  normalize: [],
  steps: [
    {
      id: "purge",
      surface: "http",
      input: {
        kind: "probe",
        method: "POST",
        segments: ["profiles", "m63-a", "tasks", "m63-absent-task", "purge"],
        bearer: "owner",
        json: { from_version: 1 },
      },
      expect: [{ path: "/status", value: 404 }],
    },
  ],
  differences: witnesses,
};
const probe = (declared: boolean, status = 404) => ({
  kind: "http-probe",
  method: "POST",
  pathname: route,
  declared,
  status,
});
const evidenceOf = (run: { evidence?: unknown }) => run.evidence;

it("credits a route only the rewrite serves, from the candidate's absence and the rewrite's declaration", async () => {
  const result = await runOracle(document, {
    candidate: build(false, null),
    rewrite: build(true, notFound),
  });
  expect(result.kind).toBe("matched");
  expect(result.unwitnessed).toEqual([]);
  expect(result.differences).toEqual(
    // The Oracle visits keys in sorted order: /body, then /contentType.
    [witnesses[1], witnesses[0]].map((item) => ({
      step: "purge",
      path: item?.path,
      candidate: item?.candidate,
      rewrite: item?.rewrite,
      kind: "ledger",
      row: "http.tasks.purge",
      ruling: citation.ruling,
    })),
  );
  expect(evidenceOf(result.candidate.result)).toEqual([
    { step: "purge", raw: probe(false) },
  ]);
  expect(evidenceOf(result.rewrite.result)).toEqual([
    { step: "purge", raw: probe(true) },
  ]);
});

it("refuses the credit when the candidate declares the route", async () => {
  // The candidate answers the same empty 404, so only the evidence can refuse it.
  const result = await runOracle(document, {
    candidate: build(true, null),
    rewrite: build(true, notFound),
  });
  expect(result.candidate.result.kind).toBe("passed");
  expect(result.rewrite.result.kind).toBe("passed");
  expect(result.kind).toBe("different");
  expect(result.unwitnessed).toEqual(witnesses);
  expect(result.differences.every(({ kind }) => kind === "unexpected")).toBe(
    true,
  );
  expect(evidenceOf(result.candidate.result)).toEqual([
    { step: "purge", raw: probe(true) },
  ]);
});

it("refuses the credit when the rewrite does not declare the route", async () => {
  const result = await runOracle(document, {
    candidate: build(false, null),
    rewrite: build(false, notFound),
  });
  expect(result.candidate.result.kind).toBe("passed");
  expect(result.rewrite.result.kind).toBe("passed");
  expect(result.kind).toBe("different");
  expect(result.unwitnessed).toEqual(witnesses);
  expect(result.differences.every(({ kind }) => kind === "unexpected")).toBe(
    true,
  );
  expect(evidenceOf(result.rewrite.result)).toEqual([
    { step: "purge", raw: probe(false) },
  ]);
});

it("refuses a witness outside the exact probe request or with another candidate literal", async () => {
  const other = {
    ...document,
    steps: [
      {
        ...document.steps[0],
        input: {
          ...document.steps[0]?.input,
          segments: ["profiles", "m63-a", "tasks", "other-task", "purge"],
        },
      },
    ],
  };
  await expect(
    runOracle(other, {
      candidate: build(false, null),
      rewrite: build(true, notFound),
    }),
  ).rejects.toThrow("witness is outside the Ledger operation or pointer");
  await expect(
    runOracle(
      {
        ...document,
        differences: [{ ...witnesses[1], candidate: value("not empty") }],
      },
      { candidate: build(false, null), rewrite: build(true, notFound) },
    ),
  ).rejects.toThrow("witness differs from the Ledger's fixed literals");
});
