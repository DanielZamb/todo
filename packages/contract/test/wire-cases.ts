import {
  CONTRACT_ID,
  Conflict,
  checkContractMajor,
  describeTaskConflict,
  EditTask,
  Health,
  TodoApi,
} from "@todo/contract";
import document from "@todo/contract/openapi.json";
import { ProfileId, TaskId } from "@todo/domain";
import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { expect } from "vitest";
import {
  actedCommitted,
  actedRejected,
  committed,
  edited,
  rejected,
  sessionWire,
  tokenWire,
} from "./fixture/data.ts";

const bearer = "Bearer fixture-session";
const headers = { authorization: bearer, "content-type": "application/json" };
const params = { profile: "work", task: "task-1" };

export type Transport = (request: Request) => Promise<Response>;

function request(
  origin: string,
  path: string,
  method: string,
  authorization: string,
  payload?: unknown,
) {
  return new Request(new URL(path, origin), {
    method,
    headers: { ...headers, authorization },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
}

export async function expectTaskWire(fetch: Transport, origin: string) {
  const taskPath = "/profiles/work/tasks/task-1";
  const edit = await fetch(
    request(origin, taskPath, "PATCH", bearer, {
      from_version: 2,
      changes: { title: "Edited Task" },
    }),
  );
  expect(edit.status).toBe(200);
  expect(edit.headers.get("X-Todo-Contract-Major")).toBe("1");
  expect(await edit.json()).toEqual(edited);

  const created = await fetch(
    request(origin, "/profiles/work/tasks", "POST", bearer, {
      title: "New Task",
    }),
  );
  expect(created.status).toBe(200);
  expect(await created.json()).toEqual({
    ...edited,
    title: "New Task",
    version: 1,
  });

  const transition = await fetch(
    request(origin, `${taskPath}/transition`, "POST", bearer, {
      from_version: 2,
      action: "complete",
    }),
  );
  expect(transition.status).toBe(200);
  expect(await transition.json()).toEqual({ ...edited, status: "done" });

  const deleted = await fetch(
    request(
      origin,
      `${taskPath}?from_version=2&dry_run=true`,
      "DELETE",
      bearer,
    ),
  );
  expect(deleted.status).toBe(200);
  expect(await deleted.json()).toEqual({ ...edited, dry_run: true });

  const needsConfirmation = await fetch(
    request(
      origin,
      "/profiles/work/tasks/needs-confirmation?from_version=2",
      "DELETE",
      bearer,
    ),
  );
  expect(needsConfirmation.status).toBe(422);
  expect(needsConfirmation.headers.get("X-Todo-Contract-Major")).toBe("1");
  expect(await needsConfirmation.json()).toEqual({
    code: "has_dependencies",
    message: "Confirm current Dependencies",
    generated_at: edited.created_at,
    exit_code: 2,
    exit_meaning: "validation or usage",
    details: {
      task_id: "needs-confirmation",
      dependencies: [
        {
          profile_id: "work",
          blocker_id: "task-1",
          dependent_id: "needs-confirmation",
        },
      ],
      flag: "--with-dependencies",
    },
  });

  const cases = [
    request(origin, taskPath, "PATCH", bearer, {
      expected_version: 2,
      changes: {},
    }),
    request(origin, taskPath, "PATCH", bearer, {
      from_version: 0,
      changes: {},
    }),
    request(origin, `${taskPath}/transition`, "POST", bearer, {
      from_version: 2.5,
      action: "complete",
    }),
    request(origin, `${taskPath}?expected_version=2`, "DELETE", bearer),
  ];
  for (const invalid of cases) {
    const reply = await fetch(invalid);
    expect(reply.status).toBe(400);
    expect(reply.headers.get("X-Todo-Contract-Major")).toBe("1");
    expect(await reply.json()).toEqual({
      _tag: "BadRequest",
      message: `Invalid request ${invalid.method === "DELETE" ? "query" : "payload"}; check the endpoint schema and retry.`,
      exit_code: 2,
      exit_meaning: "validation or usage",
    });
  }

  const shown = await fetch(request(origin, taskPath, "GET", bearer));
  expect(shown.status).toBe(200);
  expect(await shown.json()).toEqual(edited);
  const listed = await fetch(
    request(origin, "/profiles/work/tasks?ready=true", "GET", bearer),
  );
  expect(listed.status).toBe(200);
  expect(await listed.json()).toEqual([edited]);
  const history = await fetch(
    request(origin, `${taskPath}/history`, "GET", bearer),
  );
  expect(history.status).toBe(200);
  expect(await history.json()).toEqual([committed, rejected]);
  const acted = await fetch(
    request(origin, `${taskPath}/history/with-actors`, "GET", bearer),
  );
  expect(acted.status).toBe(200);
  expect(await acted.json()).toEqual([actedCommitted, actedRejected]);
  const empty = await fetch(
    request(origin, "/profiles/work/tasks/absent/history", "GET", bearer),
  );
  expect(empty.status).toBe(200);
  expect(await empty.json()).toEqual([]);
}

export async function expectAuthAndErrors(fetch: Transport, origin: string) {
  const taskPath = "/profiles/work/tasks/task-1";
  const statusCases = [
    [
      request(origin, taskPath, "GET", ""),
      401,
      { _tag: "Unauthorized", exit_code: 3 },
    ],
    [
      request(
        origin,
        "/profiles/private/tasks/task-1/history",
        "GET",
        "Bearer fixture-scoped",
      ),
      403,
      { _tag: "Forbidden", message: "profile_scope", exit_code: 3 },
    ],
    [
      request(origin, "/profiles/removed/tasks/task-1/history", "GET", bearer),
      404,
      { code: "not_found", exit_code: 3 },
    ],
    [
      request(origin, "/profiles/work/tasks?text=too%20broad", "GET", bearer),
      422,
      { code: "search_too_broad", exit_code: 2 },
    ],
    [
      request(origin, "/auth/sessions", "POST", "", {
        passphrase: "fixture-busy",
      }),
      429,
      { _tag: "TooManySignIns", locked_until: null, exit_code: 3 },
    ],
    [
      request(origin, "/auth/tokens/missing", "DELETE", bearer),
      401,
      { _tag: "Unauthorized", message: "invalid_request", exit_code: 3 },
    ],
    [
      request(
        origin,
        "/profiles/work/tasks?text=storage%20failure",
        "GET",
        bearer,
      ),
      500,
      {
        _tag: "InternalError",
        message: "Storage operation failed",
        exit_code: 1,
      },
    ],
    [
      request(origin, "/profiles/work/tasks", "POST", bearer, {
        title: "Another Task",
        external_id: "already-taken",
      }),
      422,
      {
        _tag: "InvalidTask",
        exit_code: 2,
        message: "external_id_conflict",
      },
    ],
  ] as const;
  for (const [input, status, expected] of statusCases) {
    const response = await fetch(input);
    expect(response.status).toBe(status);
    expect(response.headers.get("X-Todo-Contract-Major")).toBe("1");
    expect(await response.json()).toMatchObject(expected);
  }

  const session = await fetch(
    request(origin, "/auth/sessions", "POST", "", {
      passphrase: "fixture-passphrase",
    }),
  );
  expect(session.status).toBe(200);
  expect(await session.json()).toEqual(sessionWire);

  const issued = await fetch(
    request(origin, "/auth/tokens", "POST", bearer, {
      name: "Automation",
      profile: "work",
      scope: "read-only",
    }),
  );
  expect(issued.status).toBe(200);
  expect(await issued.json()).toEqual({
    ...tokenWire,
    credential: "fixture-token",
  });
  const tokens = await fetch(request(origin, "/auth/tokens", "GET", bearer));
  expect(tokens.status).toBe(200);
  expect(await tokens.json()).toEqual([tokenWire]);
  for (const path of ["/auth/session", "/auth/tokens/Automation"]) {
    const response = await fetch(request(origin, path, "DELETE", bearer));
    expect(response.status).toBe(204);
    expect(response.headers.get("X-Todo-Contract-Major")).toBe("1");
    expect(await response.text()).toBe("");
  }

  const staleEdit = { from_version: 1, changes: {} };
  const readVersion =
    "stale Version; read the Task and pass --expected-version";
  for (const [input, latest, message] of [
    [
      request(origin, taskPath, "PATCH", bearer, staleEdit),
      edited,
      "stale Version; retry with --expected-version 2",
    ],
    [
      request(origin, "/profiles/work/tasks", "POST", bearer, {
        title: "Allocated Task id collision",
      }),
      null,
      readVersion,
    ],
  ] as const) {
    const response = await fetch(input);
    expect(response.status).toBe(409);
    expect(response.headers.get("X-Todo-Contract-Major")).toBe("1");
    const wire: unknown = await response.json();
    expect(wire).toEqual({
      _tag: "Conflict",
      latest,
      exit_code: 4,
      exit_meaning: "Conflict",
    });
    const conflict = Schema.decodeUnknownSync(Conflict)(wire);
    expect(Schema.encodeSync(Conflict)(conflict)).toEqual(wire);
    expect(describeTaskConflict(conflict)).toEqual({
      code: "occ_conflict",
      exit_code: 4,
      exit_meaning: "Conflict",
      message,
    });
  }

  for (const path of [
    "/local/database-proof",
    "/local/nudge",
    "/local/commands",
  ]) {
    const missing = await fetch(request(origin, path, "POST", bearer, {}));
    expect(missing.status).toBe(404);
    expect(missing.headers.get("X-Todo-Contract-Major")).toBe("1");
  }
}

export async function expectHealth(
  fetch: Transport,
  origin: string,
  fingerprint: string = CONTRACT_ID,
) {
  const response = await fetch(request(origin, "/health", "GET", ""));
  expect(response.status).toBe(200);
  const header = response.headers.get("X-Todo-Contract-Major");
  expect(header).toBe("1");
  await Effect.runPromise(checkContractMajor(Number(header)));
  expect(Schema.decodeUnknownSync(Health)(await response.json())).toEqual({
    service: "todo-server",
    contract: fingerprint,
    build: "contract-fixture",
    contract_major: 1,
  });
}

export async function expectPublishedDocument(
  fetch: Transport,
  origin: string,
) {
  const response = await fetch(request(origin, "/openapi.json", "GET", ""));
  expect(response.status).toBe(200);
  expect(response.headers.get("X-Todo-Contract-Major")).toBe("1");
  expect(response.headers.get("content-type")).toContain("application/json");
  const actual = Buffer.from(await response.arrayBuffer());
  const expected = readFileSync(new URL("../openapi.json", import.meta.url));
  expect(JSON.parse(actual.toString("utf8"))).toEqual(document);
  expect(
    actual.equals(expected),
    "OpenAPI response equals committed bytes",
  ).toBe(true);
}

export async function expectSseOpening(fetch: Transport, origin: string) {
  const response = await fetch(request(origin, "/events", "GET", bearer));
  expect(response.status).toBe(200);
  expect(response.headers.get("X-Todo-Contract-Major")).toBe("1");
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  expect(response.headers.get("cache-control")).toBe("no-store");
  const frames = (await response.text()).split("\n\n").filter(Boolean);
  expect(frames).toEqual([
    "event: ready\ndata: null",
    expect.stringMatching(
      /^(?:id: 2\nevent: operation|event: operation\nid: 2)\ndata: /,
    ),
    'event: reload\ndata: {"generation":"fixture-generation","seq":2}',
  ]);
  expect(JSON.parse(frames[1]?.split("data: ")[1] ?? "null")).toEqual(
    committed,
  );
}

export function generatedClientEdit(origin: string, fetch: Transport) {
  return Effect.gen(function* () {
    const client = yield* HttpApiClient.make(TodoApi, {
      baseUrl: origin,
      transformClient: HttpClient.mapRequest(
        HttpClientRequest.setHeader("authorization", bearer),
      ),
    });
    return yield* client.tasks.edit({
      params: Schema.decodeUnknownSync(
        Schema.Struct({ profile: ProfileId, task: TaskId }),
      )(params),
      payload: Schema.decodeUnknownSync(EditTask)({
        from_version: 2,
        changes: { title: "Edited Task" },
      }),
    });
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(
      FetchHttpClient.Fetch,
      Object.assign(
        (input: RequestInfo | URL, init?: RequestInit) =>
          fetch(new Request(input, init)),
        { preconnect: () => undefined },
      ),
    ),
  );
}

import { readFileSync } from "node:fs";
