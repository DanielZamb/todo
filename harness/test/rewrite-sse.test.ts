import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { openRewriteSse, type RewriteSseParts } from "../src/rewrite/sse.ts";
import type { SseOpen } from "../src/sse/connection.ts";

const opened = {
  kind: "response",
  status: 200,
  headers: new Headers(),
  body: null,
} as unknown as SseOpen;

function parts(signal = new AbortController().signal): RewriteSseParts {
  return {
    root: "/scratch/root",
    env: { HOME: "/scratch/root/home" },
    profile: "/scratch/root/isolation.sb",
    port: 51234,
    signal,
    evidence: () => undefined,
    trackCleanup: () => undefined,
  };
}

it("starts the client under the session's own sandbox profile, group evidence, port, signal and cleanup tracker", async () => {
  const own = parts();
  const seen: unknown[] = [];
  const options = { timeoutMs: 5000 };
  const result = await openRewriteSse(
    own,
    "/profiles/p/events",
    options,
    (connection) => {
      seen.push(connection);
      return Promise.resolve(opened);
    },
  );
  expect(result).toBe(opened);
  expect(seen).toHaveLength(1);
  const connection = seen[0] as Record<string, unknown>;
  expect(Object.keys(connection).sort()).toEqual([
    "env",
    "evidence",
    "options",
    "path",
    "port",
    "profile",
    "root",
    "signal",
    "trackCleanup",
  ]);
  // The very objects the session lent, not copies or defaults.
  expect(connection.profile).toBe("/scratch/root/isolation.sb");
  expect(connection.evidence).toBe(own.evidence);
  expect(connection.signal).toBe(own.signal);
  expect(connection.trackCleanup).toBe(own.trackCleanup);
  expect(connection.env).toBe(own.env);
  expect(connection.root).toBe("/scratch/root");
  expect(connection.port).toBe(51234);
  expect(connection.path).toBe("/profiles/p/events");
  expect(connection.options).toBe(options);
});

it("starts nothing once the session's own signal has aborted", () => {
  const stop = new AbortController();
  stop.abort(new Error("session over"));
  let started = false;
  expect(() =>
    openRewriteSse(parts(stop.signal), "/profiles/p/events", undefined, () => {
      started = true;
      return Promise.resolve(opened);
    }),
  ).toThrow("session over");
  expect(started).toBe(false);
});

it("is wired into the rewrite session with its own profile, group evidence, lifetime signal and cleanup", () => {
  const source = readFileSync(
    new URL("../src/rewrite/session.ts", import.meta.url),
    "utf8",
  );
  const call = source.slice(source.indexOf("openRewriteSse("));
  const block = call.slice(0, call.indexOf("path,"));
  for (const wired of [
    "root,",
    "env,",
    "profile,",
    "port: listener.port,",
    "signal: AbortSignal.any([active, streams.signal]),",
    "evidence: groupEvidence,",
    "sseCleanup.track(closed, () => true)",
  ])
    expect(block).toContain(wired);
  // The server's ownership is checked before every stream, as for every request, and the streams are awaited at the end.
  expect(source).toMatch(
    /openSse: RewriteSession\["openSse"\] = \(path, options\) => \{\s*assertOwned\(\);/u,
  );
  expect(source).toContain("() => sseCleanup.finish(),");
  expect(source).toContain("server.current().openSse(path, options)");
});
