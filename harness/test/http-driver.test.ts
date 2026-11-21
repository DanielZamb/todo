import { expect, it } from "@effect/vitest";
import { httpDriver, runScenario } from "../src/index.ts";

const json = "application/json";
const detail = "application/problem+json";
const health = { service: "todo-server" };
const problem = {
  type: "object",
  properties: {
    "detail/~": { type: "string", pattern: "^Missing" },
    note: { type: ["string", "null"] },
  },
  required: ["detail/~"],
  additionalProperties: false,
};
const success = {
  description: "Success",
  content: {
    [json]: {
      schema: {
        type: "object",
        properties: { service: { const: "todo-server" } },
        required: ["service"],
        additionalProperties: false,
      },
    },
  },
};
const failure = {
  description: "Missing",
  content: { [detail]: { schema: { $ref: "#/components/schemas/Problem" } } },
  headers: {
    "X-Todo-Contract-Major": { required: true, schema: { const: "1" } },
    "X-Optional": { schema: { type: "string" } },
  },
};
const paths = {
  "/tasks/current": { get: { responses: { 200: success } } },
  "/tasks/{id}": { get: { responses: { 404: failure } } },
  "/session": { delete: { responses: { 204: { description: "Signed out" } } } },
};
const document = {
  openapi: "3.1.0",
  info: { title: "HTTP Driver fixture", version: "1" },
  paths,
  components: { schemas: { Problem: problem } },
};
const task = { kind: "request", method: "GET", path: "/tasks/fixture" };
const current = { ...task, path: "/tasks/current?include=title" };
const publication = { kind: "openapi" };
const absent = { kind: "absent", method: "POST", path: "/local/nudge" };
const major = { "x-todo-contract-major": "1" };

function jsonResponse(
  value: unknown,
  status = 200,
  type = json,
  headers: HeadersInit = {},
) {
  const fields = new Headers(headers);
  fields.set("content-type", type);
  return new Response(JSON.stringify(value), { status, headers: fields });
}

function session(reply: () => Response, spec = () => jsonResponse(document)) {
  const requests: string[] = [];
  return {
    requests,
    async request(path: string) {
      requests.push(path);
      return path === "/openapi.json" ? spec() : reply();
    },
  };
}

function call(
  owner: ReturnType<typeof session>,
  input: import("effect").Schema.Json = task,
) {
  return httpDriver({
    session: owner,
    input,
    signal: new AbortController().signal,
  });
}

function missing(
  value: unknown = { "detail/~": "Missing task" },
  headers: HeadersInit = major,
) {
  return jsonResponse(
    value,
    404,
    "Application/Problem+Json; charset=utf-8",
    headers,
  );
}

it("selects the static path over the parameterized path and omits query for matching", async () => {
  const owner = session(() => jsonResponse(health));
  expect(await call(owner, current)).toEqual({
    status: 200,
    contentType: "application/json",
    body: { service: "todo-server" },
    headers: {},
  });
  expect(owner.requests).toEqual([
    "/openapi.json",
    "/tasks/current?include=title",
  ]);
});

it("encodes query parameters on a segmented request", async () => {
  const owner = session(() => jsonResponse(health));
  await call(owner, {
    kind: "request",
    method: "GET",
    segments: ["tasks", "current"],
    query: { from_version: "5", filter: "a & b" },
  });
  expect(owner.requests).toEqual([
    "/openapi.json",
    "/tasks/current?from_version=5&filter=a+%26+b",
  ]);
});

it("refuses an inline query combined with a query object", async () => {
  const owner = session(() => jsonResponse(health));
  await expect(
    call(owner, { ...current, query: { from_version: "5" } }),
  ).rejects.toThrow("HTTP Driver accepts one source of query parameters");
  expect(owner.requests).toEqual([]);
});

it("rejects an undeclared method and path before sending the request", async () => {
  const owner = session(() => new Response(null, { status: 404 }));
  await expect(call(owner, { ...task, method: "DELETE" })).rejects.toThrow(
    "DELETE /tasks/fixture: no declared OpenAPI operation",
  );
  await expect(call(owner, { ...task, path: "/gone" })).rejects.toThrow(
    "GET /gone: no declared OpenAPI operation",
  );
  expect(owner.requests).toEqual(["/openapi.json"]);
});

it("reserves publication for its own step", async () => {
  const owner = session(() => jsonResponse(health));
  await expect(call(owner, { ...task, path: "/openapi.json" })).rejects.toThrow(
    "GET /openapi.json: use the openapi step for the publication route",
  );
  expect(owner.requests).toEqual([]);
});

it("refuses an origin-changing or normalized concrete request path", async () => {
  const owner = session(() => jsonResponse(health));
  await expect(
    call(owner, { ...task, path: "//other.example/tasks/current" }),
  ).rejects.toThrow("HTTP Driver requires an unambiguous origin-relative path");
  await expect(
    call(owner, { ...task, path: "/tasks/other/../current" }),
  ).rejects.toThrow("HTTP Driver requires an unambiguous origin-relative path");
  expect(owner.requests).toEqual([]);
});

it("validates a parameterized non-200 response with a component ref, JSON error media, and optional nullable field", async () => {
  const owner = session(() =>
    missing({ "detail/~": "Missing task", note: null }),
  );
  expect(await call(owner)).toEqual({
    status: 404,
    contentType: "application/problem+json",
    headers: { "x-todo-contract-major": "1" },
    body: { "detail/~": "Missing task", note: null },
  });
  expect(await call(session(() => missing()))).toEqual({
    status: 404,
    contentType: "application/problem+json",
    headers: { "x-todo-contract-major": "1" },
    body: { "detail/~": "Missing task" },
  });
});

it("rejects a status absent from the selected operation", async () => {
  await expect(call(session(() => jsonResponse(health)))).rejects.toThrow(
    "GET /tasks/fixture (/tasks/{id}) HTTP 200 /status: response status is undeclared",
  );
});

it("rejects the wrong error media type for the actual status", async () => {
  await expect(
    call(
      session(() =>
        jsonResponse({ "detail/~": "Missing task" }, 404, json, major),
      ),
    ),
  ).rejects.toThrow(
    "GET /tasks/fixture (/tasks/{id}) HTTP 404 /contentType: expected application/problem+json",
  );
});

it("rejects malformed JSON for a known response instead of observing text", async () => {
  await expect(
    call(
      session(
        () =>
          new Response("{", {
            status: 404,
            headers: { "content-type": detail },
          }),
      ),
    ),
  ).rejects.toThrow(
    "GET /tasks/fixture (/tasks/{id}) HTTP 404 /body: invalid application/problem+json body",
  );
});

it("rejects incorrect field values through a ref and gives the literal escaped JSON Pointer", async () => {
  await expect(
    call(session(() => missing({ "detail/~": "wrong" }))),
  ).rejects.toThrow(
    "GET /tasks/fixture (/tasks/{id}) HTTP 404 /body/detail~1~0 does not satisfy served schema",
  );
});

it("rejects extra keys in a closed body rather than decoding them away", async () => {
  await expect(
    call(session(() => missing({ "detail/~": "Missing task", added: 1 }))),
  ).rejects.toThrow(
    "GET /tasks/fixture (/tasks/{id}) HTTP 404 /body/added does not satisfy served schema",
  );
});

it("rejects missing and invalid declared response headers", async () => {
  await expect(call(session(() => missing(undefined, {})))).rejects.toThrow(
    "GET /tasks/fixture (/tasks/{id}) HTTP 404 /headers/x-todo-contract-major: required response header is missing",
  );
  await expect(
    call(session(() => missing(undefined, { "X-Todo-Contract-Major": "2" }))),
  ).rejects.toThrow(
    "GET /tasks/fixture (/tasks/{id}) HTTP 404 /headers/x-todo-contract-major does not satisfy served schema",
  );
});

it("observes a declared bodyless status and refuses unexpected content", async () => {
  const input = { ...task, method: "DELETE", path: "/session" };
  expect(
    await call(
      session(() => new Response(null, { status: 204 })),
      input,
    ),
  ).toEqual({
    status: 204,
    contentType: null,
    body: null,
    headers: {},
  });
  await expect(
    call(
      session(
        () =>
          new Response(null, {
            status: 204,
            headers: { "content-type": json },
          }),
      ),
      input,
    ),
  ).rejects.toThrow(
    "DELETE /session HTTP 204 /contentType: expected no content type",
  );
  const bodyless = {
    ...document,
    paths: {
      "/empty": { get: { responses: { 200: { description: "Empty" } } } },
    },
  };
  await expect(
    call(
      session(
        () => new Response(new Uint8Array([42])),
        () => jsonResponse(bodyless),
      ),
      { ...task, path: "/empty" },
    ),
  ).rejects.toThrow("GET /empty HTTP 200 /body: unexpected content");
});

it("requires status, JSON media, and a valid served document for publication", async () => {
  const reply = () => jsonResponse(health);
  await expect(
    call(
      session(reply, () => jsonResponse(document, 201)),
      publication,
    ),
  ).rejects.toThrow("GET /openapi.json HTTP 201: expected 200");
  await expect(
    call(
      session(reply, () => jsonResponse(document, 200, detail)),
      publication,
    ),
  ).rejects.toThrow(
    "GET /openapi.json HTTP 200 /contentType: expected application/json",
  );
  await expect(
    call(session(reply, () => jsonResponse({ ...document, openapi: "3.0.0" }))),
  ).rejects.toThrow("GET /openapi.json HTTP 200");
});

it("rejects an operationId reused across methods and paths", async () => {
  const operation = { operationId: "tasks.show", responses: { 200: success } };
  const spec = {
    ...document,
    paths: { "/first": { get: operation }, "/second": { post: operation } },
  };
  const owner = session(
    () => jsonResponse(health),
    () => jsonResponse(spec),
  );
  await expect(call(owner, publication)).rejects.toThrow(
    'Duplicate OpenAPI operationId "tasks.show" on GET /first and POST /second',
  );
  expect(owner.requests).toEqual(["/openapi.json"]);
});

it("rejects self-listing and unsupported response constraints in the served document", async () => {
  const reply = () => jsonResponse(health);
  const selfListed = {
    ...document,
    paths: { ...paths, "/openapi.json": paths["/tasks/current"] },
  };
  await expect(
    call(session(reply, () => jsonResponse(selfListed))),
  ).rejects.toThrow(
    "The OpenAPI publication route must be absent from its own paths",
  );
  const unsupported = {
    ...document,
    components: {
      schemas: {
        Problem: { ...problem, dependentRequired: { "detail/~": ["note"] } },
      },
    },
  };
  await expect(
    call(session(reply, () => jsonResponse(unsupported))),
  ).rejects.toThrow(
    'GET /tasks/{id} HTTP 404: Unsupported response schema keyword "dependentRequired"',
  );
});

it("observes absence only with a missing operation and an actual 404", async () => {
  expect(
    await call(
      session(() => new Response(null, { status: 404, headers: major })),
      absent,
    ),
  ).toEqual({
    status: 404,
    operation: null,
    headers: { "x-todo-contract-major": "1" },
  });
  expect(
    await call(
      session(() => new Response(null, { status: 404 })),
      absent,
    ),
  ).toEqual({ status: 404, operation: null, headers: {} });
  await expect(
    call(
      session(() => new Response(null, { status: 404 })),
      { ...task, kind: "absent" },
    ),
  ).rejects.toThrow("GET /tasks/fixture: operation is present in OpenAPI");
  await expect(
    call(
      session(() => new Response(null, { status: 410 })),
      absent,
    ),
  ).rejects.toThrow(
    "POST /local/nudge HTTP 410: expected 404 for absent operation",
  );
});

it("loads one document per session and checks the served catalog and header via Scenario pointers", async () => {
  const first = session(
    () => jsonResponse(health),
    () => jsonResponse(document, 200, json, major),
  );
  const second = session(
    () => new Response(null, { status: 404 }),
    () => jsonResponse({ ...document, paths: {} }),
  );
  expect(
    await runScenario(
      {
        id: "publication",
        normalize: [],
        steps: [
          {
            id: "document",
            surface: "http",
            input: publication,
            expect: [
              {
                path: "/operations",
                value: [
                  "DELETE /session",
                  "GET /tasks/current",
                  "GET /tasks/{id}",
                ],
              },
              { path: "/headers/x-todo-contract-major", value: "1" },
            ],
          },
          {
            id: "current",
            surface: "http",
            input: current,
            expect: [{ path: "/body/service", value: "todo-server" }],
          },
        ],
      },
      { drivers: { http: httpDriver }, withSession: (use) => use(first) },
    ),
  ).toMatchObject({ kind: "passed" });
  await expect(call(second, current)).rejects.toThrow(
    "GET /tasks/current?include=title: no declared OpenAPI operation",
  );
  expect(first.requests).toEqual([
    "/openapi.json",
    "/tasks/current?include=title",
  ]);
  expect(second.requests).toEqual(["/openapi.json"]);
});

it("encodes path segments and serializes a bearer and JSON request", async () => {
  const requests: unknown[] = [];
  const owner: Parameters<typeof httpDriver>[0]["session"] = {
    async request(path, options) {
      if (path === "/openapi.json")
        return jsonResponse({
          ...document,
          paths: { "/tasks/{id}": { patch: { responses: { 200: success } } } },
        });
      const headers = new Headers(options?.headers);
      requests.push({
        path,
        method: options?.method,
        authorization: headers.get("authorization"),
        contentType: headers.get("content-type"),
        body: options?.body,
      });
      return jsonResponse(health);
    },
  };
  const signal = new AbortController().signal;
  await httpDriver({
    session: owner,
    signal,
    input: {
      kind: "request",
      method: "PATCH",
      segments: ["tasks", "x/ y?☃#%"],
      bearer: "fixture-token",
      json: { from_version: 2, changes: { description: null } },
    },
  });
  await httpDriver({
    session: owner,
    signal,
    input: {
      kind: "request",
      method: "PATCH",
      path: "/tasks/plain",
      headers: { Authorization: "Fixture raw", "Content-Type": "text/plain" },
      body: "raw fixture body",
    },
  });
  expect(requests).toEqual([
    {
      path: "/tasks/x%2F%20y%3F%E2%98%83%23%25",
      method: "PATCH",
      authorization: "Bearer fixture-token",
      contentType: "application/json",
      body: '{"from_version":2,"changes":{"description":null}}',
    },
    {
      path: "/tasks/plain",
      method: "PATCH",
      authorization: "Fixture raw",
      contentType: "text/plain",
      body: "raw fixture body",
    },
  ]);
});

it("refuses conflicting request forms before contacting the session", async () => {
  const owner = session(() => jsonResponse(health));
  await expect(
    call(owner, { ...current, segments: ["tasks", "current"] }),
  ).rejects.toThrow("HTTP Driver requires exactly one of path or segments");
  await expect(
    call(owner, { kind: "request", method: "POST" }),
  ).rejects.toThrow("HTTP Driver requires exactly one of path or segments");
  await expect(
    call(owner, { ...current, body: "raw", json: null }),
  ).rejects.toThrow("HTTP Driver accepts one of body or json");
  await expect(
    call(owner, {
      ...current,
      headers: { AUTHORIzATION: "Fixture raw" },
      bearer: "fixture-token",
    }),
  ).rejects.toThrow(
    "HTTP Driver accepts one of bearer or an Authorization header",
  );
  await expect(
    call(owner, {
      ...current,
      headers: { "content-type": "text/plain" },
      json: {},
    }),
  ).rejects.toThrow("HTTP Driver json input requires a JSON Content-Type");
  expect(owner.requests).toEqual([]);
});

it("omits credential material from malformed input diagnostics", async () => {
  const owner = session(() => jsonResponse(health));
  await expect(
    call(owner, { ...current, bearer: "fixture credential material" }),
  ).rejects.toThrow(/^Invalid HTTP bearer credential$/u);
  await expect(
    call(owner, {
      ...current,
      bearer: { supplied: "fixture credential material" },
    }),
  ).rejects.toThrow(/^Invalid HTTP Driver input$/u);
  expect(owner.requests).toEqual([]);
});
