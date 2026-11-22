import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import { httpDriver } from "../src/index.ts";

const json = "application/json";
const badRequest = {
  type: "object",
  properties: { _tag: { const: "BadRequest" }, message: { type: "string" } },
  required: ["_tag", "message"],
  additionalProperties: false,
};
const declared = (schema: object) => ({
  description: "Declared",
  content: { [json]: { schema } },
});
const document = {
  openapi: "3.1.0",
  info: { title: "Probe statuses fixture", version: "1" },
  paths: {
    // GET is declared with a 200 and a 400; no other method, and no 415.
    "/lookup": {
      get: {
        responses: {
          200: declared({ type: "array" }),
          400: declared(badRequest),
        },
      },
    },
    "/profiles/{id}": {
      delete: { responses: { 200: declared({ type: "object" }) } },
    },
  },
};

function reply(status: number, value: unknown) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": json, "x-todo-contract-major": "1" },
  });
}
function owner(answer: () => Response) {
  return {
    async request(path: string) {
      return path === "/openapi.json" ? reply(200, document) : answer();
    },
  };
}
const run = (
  session: ReturnType<typeof owner>,
  input: Schema.Json,
  evidence: Schema.Json[] = [],
) =>
  httpDriver({
    session,
    input,
    signal: new AbortController().signal,
    recordEvidence: (raw: Schema.Json) => evidence.push(raw),
  });
const probe = (extra: Record<string, unknown>) =>
  ({
    kind: "probe",
    method: "POST",
    path: "/lookup?prefix=1",
    ...extra,
  }) as Schema.Json;

it("takes a status the probe names where the operation is not declared, and only that one", async () => {
  const evidence: Schema.Json[] = [];
  const answered = owner(() =>
    reply(400, { _tag: "BadRequest", message: "Invalid" }),
  );
  expect(await run(answered, probe({ statuses: [400] }), evidence)).toEqual({
    status: 400,
    contentType: "application/json",
    headers: { "x-todo-contract-major": "1" },
    body: { _tag: "BadRequest", message: "Invalid" },
  });
  expect(evidence).toEqual([
    {
      kind: "http-probe",
      method: "POST",
      pathname: "/lookup",
      declared: false,
      status: 400,
    },
  ]);
  // A probe with a JSON body keeps its list too.
  expect(
    await run(answered, probe({ statuses: [400], json: {} })),
  ).toMatchObject({ status: 400 });
  // Another status than the named ones, and no list at all, still need the 404 an absent operation gives.
  for (const input of [
    probe({ statuses: [415] }),
    probe({ statuses: [404, 500] }),
    probe({}),
  ])
    await expect(run(answered, input)).rejects.toThrow("for absent operation");
  const absent = owner(() => reply(404, { _tag: "NotFound" }));
  expect(await run(absent, probe({}))).toMatchObject({ status: 404 });
  expect(await run(absent, probe({ statuses: [404, 500] }))).toMatchObject({
    status: 404,
  });
});

it("takes a named status on a declared operation as it is: undeclared, or declared with a body that breaks its schema", async () => {
  const evidence: Schema.Json[] = [];
  const unsupported = owner(() => reply(415, { code: "unsupported" }));
  const remove = {
    kind: "probe",
    method: "DELETE",
    path: "/profiles/x",
    statuses: [415, 400],
  } as Schema.Json;
  expect(await run(unsupported, remove, evidence)).toEqual({
    status: 415,
    contentType: "application/json",
    headers: { "x-todo-contract-major": "1" },
    body: { code: "unsupported" },
  });
  expect(evidence).toEqual([
    {
      kind: "http-probe",
      method: "DELETE",
      pathname: "/profiles/x",
      declared: true,
      status: 415,
    },
  ]);
  // A 400 the document declares, with a body its own schema refuses (candidate 15's invalid_query).
  const broken = owner(() => reply(400, { message: "no tag", at: "now" }));
  const lookup = {
    kind: "probe",
    method: "GET",
    path: "/lookup?x=1",
    statuses: [400],
  } as Schema.Json;
  expect(await run(broken, lookup)).toMatchObject({
    status: 400,
    body: { at: "now" },
  });
  // The same step without the list refuses it, as a request does.
  await expect(
    run(broken, { kind: "probe", method: "GET", path: "/lookup?x=1" }),
  ).rejects.toThrow("does not satisfy");
  await expect(
    run(broken, { kind: "request", method: "GET", path: "/lookup?x=1" }),
  ).rejects.toThrow("does not satisfy");
  // A status outside the list fails: a declared 200 is checked as before, an undeclared 500 is refused.
  const ok = owner(() => reply(200, ["x"]));
  expect(await run(ok, lookup)).toMatchObject({ status: 200, body: ["x"] });
  const wrong = owner(() => reply(200, { not: "an array" }));
  await expect(run(wrong, lookup)).rejects.toThrow("does not satisfy");
  const boom = owner(() => reply(500, { _tag: "InternalError" }));
  await expect(run(boom, lookup)).rejects.toThrow("undeclared");
});

it("refuses a status list that names a success, a number out of range or nothing, and any list on a request or an absent step", async () => {
  const quiet = owner(() => reply(400, {}));
  for (const statuses of [[200], [399], [600], [], ["400"], [400.5]])
    await expect(run(quiet, probe({ statuses }))).rejects.toThrow(
      "Invalid HTTP Driver input",
    );
  await expect(
    run(quiet, {
      kind: "request",
      method: "GET",
      path: "/lookup",
      statuses: [400],
    }),
  ).rejects.toThrow("statuses on a probe only");
  await expect(
    run(quiet, {
      kind: "absent",
      method: "POST",
      path: "/lookup",
      statuses: [400],
    }),
  ).rejects.toThrow("Invalid HTTP Driver input");
});
