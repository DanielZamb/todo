import { expect, it } from "@effect/vitest";
import { runScenario, type SseSession, sseDriver } from "../src/index.ts";

const open = {
  kind: "open",
  stream: "events",
  segments: ["profiles", null, "events"],
  bearer: null,
  headers: { "last-event-id": null, "x-todo-generation": null },
};
const ready = { event: "ready", data: null };
const streamHeaders = {
  "content-type": "text/event-stream",
  "cache-control": "no-store",
};

it("uses encoded path segments, a raw bound bearer, and exact replay headers", async () => {
  const requests: { path: string; headers: Record<string, string> }[] = [];
  const session: SseSession = {
    async request(path) {
      expect(path).toBe("/openapi.json");
      const bytes = await Bun.file(
        new URL(
          "../fixtures/m1-6/controlled-candidate-openapi.json",
          import.meta.url,
        ),
      ).arrayBuffer();
      return new Response(bytes, {
        headers: { "content-type": "application/json" },
      });
    },
    async openSse(path, options) {
      requests.push({
        path,
        headers: Object.fromEntries(new Headers(options?.headers)),
      });
      return {
        kind: "stream",
        status: 200,
        headers: new Headers(streamHeaders),
        stream: {
          async read() {
            return {
              kind: "frame",
              frame: ready,
              lastEventId: "23",
              wireData: "null",
            };
          },
          async close() {},
        },
      };
    },
  };
  const scenario = {
    id: "bound-subscription",
    normalize: [],
    steps: [
      { id: "session", surface: "http", input: {}, expect: [] },
      {
        id: "open",
        surface: "sse",
        input: open,
        bindings: [
          { inputPath: "/segments/1", step: "session", path: "/profile" },
          { inputPath: "/bearer", step: "session", path: "/credential" },
          { inputPath: "/headers/last-event-id", step: "session", path: "/id" },
          {
            inputPath: "/headers/x-todo-generation",
            step: "session",
            path: "/generation",
          },
        ],
        expect: [
          {
            path: "",
            value: { kind: "stream", status: 200, headers: streamHeaders },
          },
        ],
      },
      {
        id: "ready",
        surface: "sse",
        input: { kind: "read", stream: "events" },
        expect: [
          {
            path: "",
            value: { kind: "frame", frame: ready, lastEventId: "23" },
          },
        ],
      },
      {
        id: "close",
        surface: "sse",
        input: { kind: "close", stream: "events" },
        expect: [{ path: "", value: { kind: "closed" } }],
      },
    ],
  };
  const result = await runScenario(scenario, {
    withSession: (use) => use(session),
    drivers: {
      http: async () => ({
        credential: "fixture-session",
        profile: "work/inbox",
        id: "23",
        generation: "gen-2",
      }),
      sse: sseDriver(),
    },
  });
  expect(result.kind).toBe("passed");
  expect(requests).toEqual([
    {
      path: "/profiles/work%2Finbox/events",
      headers: {
        authorization: "Bearer fixture-session",
        "last-event-id": "23",
        "x-todo-generation": "gen-2",
      },
    },
  ]);
});

it("rejects ambiguous paths, bearer conflicts and close of an unknown stream", async () => {
  const driver = sseDriver();
  const session: SseSession = {
    async request() {
      throw new Error("Invalid input reached document fetch");
    },
    async openSse() {
      throw new Error("Invalid input reached transport");
    },
  };
  const options = { signal: new AbortController().signal, session };
  const input = { kind: "open", stream: "events", path: "/profiles/a/events" };
  await expect(
    driver({
      ...options,
      input: { ...input, segments: ["profiles", "a", "events"] },
    }),
  ).rejects.toThrow("exactly one of path or segments");
  await expect(
    driver({ ...options, input: { ...input, path: "//other.invalid/events" } }),
  ).rejects.toThrow("unambiguous origin-relative path");
  await expect(
    driver({ ...options, input: { ...input, bearer: "has space" } }),
  ).rejects.toThrow("Invalid HTTP bearer credential");
  await expect(
    driver({
      ...options,
      input: {
        ...input,
        bearer: "fixture",
        headers: { authorization: "Bearer other" },
      },
    }),
  ).rejects.toThrow("one of bearer or an Authorization header");
  await expect(
    driver({ ...options, input: { kind: "close", stream: "unknown" } }),
  ).rejects.toThrow("SSE stream is not open");
});
