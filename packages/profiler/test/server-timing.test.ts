import { expect, it } from "@effect/vitest";
import { readTraceJoins, serverTiming } from "../src/index.ts";

it("accepts request, Trace and action UUID v4 headers as joins", () => {
  expect(
    readTraceJoins(
      new Headers({
        "X-Todo-Trace": "11111111-1111-4111-8111-111111111111",
        "X-Todo-Request": "22222222-2222-4222-B222-222222222222",
        "X-Todo-Action": "33333333-3333-4333-9333-333333333333",
      }),
    ),
  ).toEqual({
    trace_id: "11111111-1111-4111-8111-111111111111",
    request_id: "22222222-2222-4222-B222-222222222222",
    action_id: "33333333-3333-4333-9333-333333333333",
  });
});

it("omits absent, malformed, wrong-version and wrong-variant joins", () => {
  expect(readTraceJoins(new Headers())).toEqual({});
  expect(
    readTraceJoins(
      new Headers({
        "X-Todo-Trace": "11111111-1111-7111-8111-111111111111",
        "X-Todo-Request": "22222222-2222-4222-7222-222222222222",
        "X-Todo-Action": "private text",
      }),
    ),
  ).toEqual({});
  expect(
    readTraceJoins(
      new Headers({
        "X-Todo-Trace": "11111111-1111-4111-8111-111111111111",
        "X-Todo-Request": "22222222-2222-4222-b222-222222222222, private",
      }),
    ),
  ).toEqual({ trace_id: "11111111-1111-4111-8111-111111111111" });
});

it("formats only observed timings in the carried order and precision", () => {
  expect(serverTiming("owner_session", { handler: 8, database: 2.125 })).toBe(
    "todo-handler;dur=8, todo-db;dur=2.125",
  );
  expect(
    serverTiming("owner_session", {
      encoding: 2.1254,
      database: 0,
      domain: -1,
      writer_lock_wait: Number.NaN,
      authentication: 0,
      handler: 8.5438,
    }),
  ).toBe(
    "todo-handler;dur=8.544, todo-auth;dur=0, todo-db;dur=0, todo-encode;dur=2.125",
  );
  expect(serverTiming("owner_session", {})).toBeUndefined();
});

it("limits Server-Timing to the authenticated Owner Session even with a valid join", () => {
  const joins = readTraceJoins(
    new Headers({
      "X-Todo-Trace": "11111111-1111-4111-8111-111111111111",
      "X-Todo-Request": "malformed",
    }),
  );
  expect(joins).toEqual({ trace_id: "11111111-1111-4111-8111-111111111111" });
  const observed = { handler: 8, database: 2.125 };
  expect(serverTiming("access_token", observed)).toBeUndefined();
  expect(serverTiming("unauthenticated", observed)).toBeUndefined();
  expect(serverTiming("refused", observed)).toBeUndefined();
});

it("requires an observed valid handler even if other phases were observed", () => {
  expect(serverTiming("owner_session", { database: 2.125 })).toBeUndefined();
  expect(
    serverTiming("owner_session", { handler: Number.NaN, database: 2.125 }),
  ).toBeUndefined();
  expect(
    serverTiming("owner_session", { handler: -1, database: 2.125 }),
  ).toBeUndefined();
  expect(serverTiming("owner_session", { handler: 0, database: 2.125 })).toBe(
    "todo-handler;dur=0, todo-db;dur=2.125",
  );
});
