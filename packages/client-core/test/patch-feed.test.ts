import { expect, it } from "@effect/vitest";
import { Cursor } from "@todo/contract";
import { ProfileId } from "@todo/domain";
import { Schema } from "effect";
import { createClient } from "../src/index.ts";
import {
  bootstrap,
  event,
  patch,
  patchProfile,
  splitResponse,
  wideBootstrap,
} from "./patch-wires.ts";

const profile = ProfileId.make("work/space +");
const cursor = Schema.decodeUnknownSync(Cursor)("signed.Ab_-9");
const origin = "http://fixture.invalid";

function events(data: string, major = "1") {
  return new Response(data, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Todo-Contract-Major": major,
    },
  });
}

it.each(["outdated", null])(
  "refuses a Reset carrying cursor %j in JSON",
  async (value) => {
    const client = createClient({
      baseUrl: origin,
      http: async () =>
        events(
          `event: reset\ndata: ${JSON.stringify({ kind: "reset", reason: "replay_expired", cursor: value })}\n\n`,
        ),
    });
    const scope = client.setScope({ credential: null, profile });
    await expect(scope.patches({ cursor }).next()).rejects.toMatchObject({
      code: "invalid_response",
      message: "The Todo Patch event does not match its envelope or scope.",
    });
  },
);

it.each(["event: other\r\n", ""])(
  "refuses undeclared data events with prefix %j",
  async (prefix) => {
    const client = createClient({
      baseUrl: origin,
      http: async () =>
        events(
          `${prefix}data: {}\r\n\r\n${event("bootstrap", bootstrap, "cut.a+/=")}`,
        ),
    });
    const scope = client.setScope({ credential: null, profile: patchProfile });
    await expect(scope.patches().next()).rejects.toMatchObject({
      code: "incompatible_contract",
      message:
        "The Todo Patch stream sent an undeclared event for its contract major.",
    });
  },
);

it("decodes the 11,838,284-byte, 1,200-Task Bootstrap", async () => {
  const wire = new TextEncoder().encode(
    event("bootstrap", wideBootstrap(), "wide.cut"),
  );
  expect(wire.byteLength).toBe(11_838_284);
  const client = createClient({
    baseUrl: origin,
    http: async () => splitResponse(wire),
  });
  const feed = client
    .setScope({ credential: null, profile: patchProfile })
    .patches();
  const next = await feed.next();
  expect(next.value?.kind).toBe("bootstrap");
  if (next.value?.kind !== "bootstrap") throw new Error("Expected Bootstrap");
  expect([
    next.value.cursor,
    next.value.tasks.length,
    next.value.through.seq,
  ]).toEqual(["wide.cut", 1200, 2400]);
  expect(await feed.next()).toEqual({ done: true, value: undefined });
});

it("opens a fresh feed and decodes Bootstrap and Patch across split UTF-8 and CRLF", async () => {
  const wire = new TextEncoder().encode(
    `: heartbeat\r\n\r\n${event("bootstrap", bootstrap, "cut.a+/=")}${event("patch", patch, "cut.b+/=")}`,
  );
  const client = createClient({
    baseUrl: origin,
    http: async (request) => {
      expect(request.url).toBe(
        "http://fixture.invalid/profiles/planning%2FReview%20%2B%20South/patches",
      );
      expect(request.headers.get("last-event-id")).toBeNull();
      expect(request.headers.get("accept")).toBe("text/event-stream");
      return splitResponse(wire);
    },
  });
  const feed = client
    .setScope({ credential: null, profile: patchProfile })
    .patches();
  const first = await feed.next();
  expect(first.value).toMatchObject({
    kind: "bootstrap",
    cursor: "cut.a+/=",
    tasks: [{ title: "Review café 📝" }],
    through: { generation: "initial", seq: 12 },
  });
  const second = await feed.next();
  expect(second.value).toMatchObject({
    kind: "patch",
    predecessor: "cut.a+/=",
    cursor: "cut.b+/=",
    tasks: { upserted: [{ title: "Reviewed café 📝" }], removed: [] },
    through: { generation: "initial", seq: 13 },
  });
  expect(await feed.next()).toEqual({ done: true, value: undefined });
});

it("sends the unmodified Cursor and terminates a resume at an id-free Reset", async () => {
  const client = createClient({
    baseUrl: origin,
    http: async (request) => {
      expect(request.headers.get("last-event-id")).toBe("cut.a+/=");
      return events(
        event("patch", patch, "cut.b+/=") +
          event("reset", { kind: "reset", reason: "replay_expired" }) +
          event("patch", patch, "cut.b+/="),
      );
    },
  });
  const feed = client
    .setScope({ credential: null, profile: patchProfile })
    .patches({ cursor: Schema.decodeUnknownSync(Cursor)("cut.a+/=") });
  expect((await feed.next()).value).toMatchObject({
    kind: "patch",
    cursor: "cut.b+/=",
  });
  expect(await feed.next()).toEqual({
    done: false,
    value: { kind: "reset", reason: "replay_expired" },
  });
  expect(await feed.next()).toEqual({ done: true, value: undefined });
});

it.each([
  ["bootstrap id", event("bootstrap", bootstrap, "some-other-cut"), false],
  ["missing patch id", event("patch", patch), true],
  [
    "reset id",
    event("reset", { kind: "reset", reason: "replay_expired" }, ""),
    true,
  ],
  ["wrong Profile", event("bootstrap", bootstrap, "cut.a+/="), false],
  ["wrong event name", event("patch", bootstrap, "cut.a+/="), true],
  ["fresh Patch", event("patch", patch, "cut.b+/="), false],
  ["resume Bootstrap", event("bootstrap", bootstrap, "cut.a+/="), true],
] as const)(
  "rejects invalid framing or scope (%s)",
  async (name, wire, resume) => {
    const client = createClient({
      baseUrl: origin,
      http: async () => events(wire),
    });
    const scope = client.setScope({
      credential: null,
      profile: name === "wrong Profile" ? profile : patchProfile,
    });
    const feed = resume ? scope.patches({ cursor }) : scope.patches();
    await expect(feed.next()).rejects.toMatchObject({
      code: "invalid_response",
    });
  },
);

it("applies the same major rule before an SSE handshake reads a body", async () => {
  const client = createClient({
    baseUrl: origin,
    http: async () => events("broken", "12"),
  });
  const scope = client.setScope({ credential: null, profile });
  await expect(scope.patches().next()).rejects.toMatchObject({
    code: "incompatible_contract",
    message:
      "Todo contract major mismatch: client expects 1, server reports 12.",
  });
});

it("surfaces empty feed EOF and an explicit reconnect auth refusal separately", async () => {
  const calls: (string | null)[] = [];
  const client = createClient({
    baseUrl: origin,
    http: async (request) => {
      calls.push(request.headers.get("last-event-id"));
      if (calls.length === 1) return events("");
      return Response.json(
        {
          _tag: "Unauthorized",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
          message: "invalid or expired session",
        },
        { status: 401, headers: { "X-Todo-Contract-Major": "1" } },
      );
    },
  });
  const scope = client.setScope({ credential: "fixture-revoked", profile });
  expect(await scope.patches({ cursor }).next()).toEqual({
    done: true,
    value: undefined,
  });
  expect(calls).toEqual(["signed.Ab_-9"]);
  await expect(scope.patches({ cursor }).next()).rejects.toMatchObject({
    code: "auth_required",
    exitCode: 3,
    message: "invalid or expired session",
  });
  expect(calls).toEqual(["signed.Ab_-9", "signed.Ab_-9"]);
});

it("stops waiting for a feed read on credential replacement", async () => {
  const reading = latch<void>();
  const closed = latch<void>();
  const wire = new ReadableStream(
    {
      pull() {
        reading.resolve();
      },
      cancel() {
        closed.resolve();
      },
    },
    { highWaterMark: 0 },
  );
  const client = createClient({
    baseUrl: origin,
    http: async () =>
      new Response(wire, {
        headers: {
          "Content-Type": "text/event-stream",
          "X-Todo-Contract-Major": "1",
        },
      }),
  });
  const scope = client.setScope({ credential: "fixture-first", profile });
  const pending = scope.patches().next();
  const refused = expect(pending).rejects.toMatchObject({
    code: "stale_scope",
  });
  await reading.promise;
  client.setScope({ credential: "fixture-replacement", profile });
  await refused;
  await closed.promise;
});

it("blocks delivery if sign-out occurs during the decoded Patch handoff", async () => {
  const client = createClient({
    baseUrl: origin,
    http: async () => events(event("bootstrap", bootstrap, "cut.a+/=")),
    observe(sample) {
      if (sample.stage === "decode") client.signOut();
    },
  });
  const scope = client.setScope({
    credential: "fixture-first",
    profile: patchProfile,
  });
  await expect(scope.patches().next()).rejects.toMatchObject({
    code: "stale_scope",
  });
});

import { latch } from "./latch.ts";

it("closes a paused feed on sign-out without another next call", async () => {
  const closed = latch<void>();
  const wire = new ReadableStream({
    start(controller) {
      controller.enqueue(
        new TextEncoder().encode(event("bootstrap", bootstrap, "cut.a+/=")),
      );
    },
    cancel() {
      closed.resolve();
    },
  });
  const client = createClient({
    baseUrl: origin,
    http: async () =>
      new Response(wire, {
        headers: {
          "Content-Type": "text/event-stream",
          "X-Todo-Contract-Major": "1",
        },
      }),
  });
  const scope = client.setScope({ credential: null, profile: patchProfile });
  const feed = scope.patches();
  expect((await feed.next()).value).toMatchObject({
    kind: "bootstrap",
    cursor: "cut.a+/=",
  });
  client.signOut();
  await closed.promise;
  await expect(feed.next()).rejects.toMatchObject({ code: "stale_scope" });
});

it("reports a deleted Profile after the surviving feed gets scope_changed and ends", async () => {
  let connections = 0;
  const client = createClient({
    baseUrl: origin,
    http: async () => {
      if (++connections === 1)
        return events(
          event("bootstrap", bootstrap, "cut.a+/=") +
            event("reset", { kind: "reset", reason: "scope_changed" }),
        );
      return Response.json(
        {
          code: "not_found",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
          generated_at: "2026-11-21T12:00:00Z",
          message: "Profile not found; choose a Profile from GET /profiles",
        },
        { status: 404, headers: { "X-Todo-Contract-Major": "1" } },
      );
    },
  });
  const scope = client.setScope({
    credential: "fixture-surviving",
    profile: patchProfile,
  });
  const feed = scope.patches();
  expect((await feed.next()).value).toMatchObject({
    kind: "bootstrap",
    cursor: "cut.a+/=",
  });
  expect(await feed.next()).toEqual({
    done: false,
    value: { kind: "reset", reason: "scope_changed" },
  });
  expect(await feed.next()).toEqual({ done: true, value: undefined });
  await expect(scope.patches().next()).rejects.toMatchObject({
    status: 404,
    body: {
      code: "not_found",
      exit_code: 3,
      message: "Profile not found; choose a Profile from GET /profiles",
    },
  });
  expect(connections).toBe(2);
});
