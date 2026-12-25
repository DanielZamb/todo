import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { ProfileId, QuickAddInput, TaskId, Version } from "@todo/domain";
import { Schema } from "effect";
import { createClient, type HttpHost } from "../src/index.ts";
import { json, secret } from "./route-network.ts";

const origin = "http://127.0.0.1:4311";
const profile = ProfileId.make("work");
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const scopeOver = (http?: HttpHost) => {
  const client = createClient({ baseUrl: origin, ...(http && { http }) });
  return { client, scope: client.setScope({ credential: secret, profile }) };
};
type Scope = ReturnType<typeof scopeOver>["scope"];
const complete = (scope: Scope) =>
  scope.request((api, name) =>
    api.tasks.transition({
      params: { profile: name, task: TaskId.make("task-1") },
      payload: { action: "complete", from_version: Version.make(7) },
    }),
  );
const parse = (scope: Scope) =>
  scope.request((api, name) =>
    api.reads.quickAdd({
      params: { profile: name },
      payload: Schema.decodeUnknownSync(QuickAddInput)({
        text: "Buy milk",
        now: "2026-11-24T00:00:00Z",
        time_zone: "UTC",
      }),
    }),
  );
const whoami = (scope: Scope) =>
  scope.request((api) => api.credentials.whoami({}));

describe("an answer that does not come", () => {
  const silent = () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let ended = 0;
    vi.stubGlobal(
      "fetch",
      (_request: Request, { signal }: { signal: AbortSignal }) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => {
            ended += 1;
            reject(new TypeError("aborted"));
          }),
        ),
    );
    return () => ended;
  };

  it("fails a read after 15 s and ends its connection", async () => {
    const ended = silent();
    const { scope } = scopeOver();
    const failure = whoami(scope).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(14_900);
    expect(ended()).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(await failure).toMatchObject({
      code: "server_required",
      message: "The Todo server did not answer within 15 s.",
    });
    expect(ended()).toBe(1);
  });

  it("fails the opening of a Patch stream too", async () => {
    silent();
    const { scope } = scopeOver();
    const failure = scope
      .patches()
      .next()
      .catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(15_100);
    expect(await failure).toMatchObject({ code: "server_required" });
  });

  it("leaves the outcome of a write unknown", async () => {
    silent();
    const { scope } = scopeOver();
    const failure = complete(scope).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(15_100);
    expect(await failure).toMatchObject({ code: "write_outcome_unknown" });
  });
});

describe("a write whose scope ends", () => {
  it("before its answer has an unknown outcome, and a Parse has none", async () => {
    const { client, scope } = scopeOver(() => new Promise(() => {}));
    const results = [complete(scope), parse(scope), whoami(scope)].map((sent) =>
      sent.catch((error: unknown) => error),
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    client.signOut();
    expect(await Promise.all(results)).toMatchObject([
      { code: "write_outcome_unknown" },
      { code: "stale_scope" },
      { code: "stale_scope" },
    ]);
  });

  it("before it was sent is no more than out of date", async () => {
    let sent = 0;
    const { client, scope } = scopeOver(async () => {
      sent += 1;
      return json({});
    });
    client.signOut();
    await expect(complete(scope)).rejects.toMatchObject({
      code: "stale_scope",
    });
    expect(sent).toBe(0);
  });

  it("while a refusal arrives was not done", async () => {
    const { client, scope } = scopeOver(async () => {
      const { headers } = json({});
      const body = new ReadableStream(
        { pull: () => client.signOut() },
        { highWaterMark: 0 },
      );
      return new Response(body, { status: 404, headers });
    });
    await expect(complete(scope)).rejects.toMatchObject({
      code: "stale_scope",
    });
  });
});

it("says of a lost Parse that the server was not reached", async () => {
  const { scope } = scopeOver(async () => {
    throw new TypeError("socket closed");
  });
  await expect(parse(scope)).rejects.toMatchObject({ code: "server_required" });
  await expect(complete(scope)).rejects.toMatchObject({
    code: "write_outcome_unknown",
  });
});
