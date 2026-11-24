import { expect, it } from "@effect/vitest";
import {
  ErrorRing,
  errorCode,
  LatencyRing,
  nearestRank,
  Ring,
} from "../src/diagnostics/rings.ts";

const request = (
  time: number,
  route = "GET /health",
  duration = 1,
  status = 200,
) => ({ time, route, duration, status });
const minutes = (count: number) => count * 60_000;

it("keeps the newest values of a ring, oldest first, and forgets the rest", () => {
  const ring = new Ring<number>(3);
  expect(ring.values()).toEqual([]);
  for (const value of [1, 2]) ring.push(value);
  expect(ring.values()).toEqual([1, 2]);
  for (const value of [3, 4, 5]) ring.push(value);
  expect(ring.values()).toEqual([3, 4, 5]);
  ring.clear();
  expect(ring.values()).toEqual([]);
  ring.push(9);
  expect(ring.values()).toEqual([9]);
});

it("takes a percentile at its nearest rank", () => {
  const hundred = Array.from({ length: 100 }, (_, index) => index + 1);
  expect(nearestRank(hundred, 50)).toBe(50);
  expect(nearestRank(hundred, 95)).toBe(95);
  expect(nearestRank(hundred, 99)).toBe(99);
  const ten = Array.from({ length: 10 }, (_, index) => (index + 1) * 10);
  expect(nearestRank(ten, 50)).toBe(50);
  expect(nearestRank(ten, 95)).toBe(100);
  expect(nearestRank(ten, 99)).toBe(100);
  expect(nearestRank([7], 50)).toBe(7);
  expect(nearestRank([7], 99)).toBe(7);
  expect(nearestRank([], 99)).toBe(0);
  // Three values: the median is the second, the 95th the third.
  expect(nearestRank([1, 2, 3], 50)).toBe(2);
  expect(nearestRank([1, 2, 3], 95)).toBe(3);
});

it("counts and ranks each route on its own: p50, p95 and p99 are not the same percentile", () => {
  const ring = new LatencyRing();
  // The durations arrive in no order: 37 and 100 share no factor, so this walks 1 to 100.
  for (let index = 1; index <= 100; index++)
    ring.record(request(index, "GET /a", ((index * 37) % 100) + 1));
  for (const duration of [7, 5, 6])
    ring.record(request(200, "GET /b", duration));
  const { latency } = ring.summarize(1000);
  expect(latency.routes).toEqual([
    { route: "GET /a", count: 100, p50_ms: 50, p95_ms: 95, p99_ms: 99 },
    { route: "GET /b", count: 3, p50_ms: 6, p95_ms: 7, p99_ms: 7 },
  ]);
  expect(latency.window_seconds).toBe(300);
  expect(latency.capacity).toBe(2048);
});

it("lists the routes by name", () => {
  const ring = new LatencyRing();
  for (const route of ["GET /c", "GET /a", "GET /b"])
    ring.record(request(1, route));
  expect(ring.summarize(10).latency.routes.map(({ route }) => route)).toEqual([
    "GET /a",
    "GET /b",
    "GET /c",
  ]);
});

it("reads the last five minutes only, a request at exactly five minutes old is out", () => {
  const ring = new LatencyRing();
  const now = minutes(10);
  ring.record(request(now - minutes(5) - 1, "GET /old"));
  ring.record(request(now - minutes(5), "GET /edge"));
  ring.record(request(now - minutes(5) + 1, "GET /inside"));
  ring.record(request(now, "GET /now"));
  const { latency } = ring.summarize(now);
  expect(latency.routes.map(({ route }) => route)).toEqual([
    "GET /inside",
    "GET /now",
  ]);
  // A later read, when nothing is left inside the window.
  expect(ring.summarize(now + minutes(6)).latency.routes).toEqual([]);
});

it("remembers the last 2,048 requests, and no more", () => {
  const ring = new LatencyRing();
  for (let index = 0; index < 2100; index++)
    ring.record(request(index + 1, "GET /busy"));
  const { latency } = ring.summarize(5000);
  expect(latency.routes).toHaveLength(1);
  expect(latency.routes[0]?.count).toBe(2048);
});

it("gives the first 64 routes their own rows and counts the rest under other routes", () => {
  const ring = new LatencyRing();
  for (let index = 0; index < 70; index++)
    ring.record(
      request(index + 1, `GET /route-${String(index).padStart(2, "0")}`),
    );
  // A route seen before the limit still counts under its own name afterwards.
  ring.record(request(80, "GET /route-00", 5));
  ring.record(request(81, "GET /route-69", 5));
  const { latency } = ring.summarize(1000);
  expect(latency.routes).toHaveLength(65);
  const byRoute = new Map(latency.routes.map((row) => [row.route, row]));
  expect(byRoute.get("other routes")?.count).toBe(7);
  expect(byRoute.get("GET /route-00")?.count).toBe(2);
  expect(byRoute.get("GET /route-63")?.count).toBe(1);
  expect(byRoute.has("GET /route-64")).toBe(false);
  expect(byRoute.has("GET /route-69")).toBe(false);
});

it("gives the last 60 durations, oldest first, and never a negative one", () => {
  const ring = new LatencyRing();
  for (let index = 0; index < 100; index++)
    ring.record(request(index + 1, "GET /a", index));
  const { latency } = ring.summarize(1000);
  expect(latency.samples).toHaveLength(60);
  expect(latency.samples[0]).toBe(40);
  expect(latency.samples[59]).toBe(99);
  const odd = new LatencyRing();
  odd.record(request(1, "GET /a", -3));
  expect(odd.summarize(10).latency.samples).toEqual([0]);
});

it("tells the byte bound which routes were slow or failed, and when each was last seen", () => {
  const ring = new LatencyRing();
  ring.record(request(10, "GET /fast", 19.9, 200));
  ring.record(request(20, "GET /slow", 20, 200));
  ring.record(request(30, "GET /failed", 1, 400));
  ring.record(request(40, "GET /fast", 1, 200));
  ring.record(request(50, "GET /refused", 1, 399));
  const { observations } = ring.summarize(100);
  expect(observations.routes.get("GET /fast")).toEqual({
    important: false,
    order: 40,
  });
  expect(observations.routes.get("GET /slow")).toEqual({
    important: true,
    order: 20,
  });
  expect(observations.routes.get("GET /failed")).toEqual({
    important: true,
    order: 30,
  });
  expect(observations.routes.get("GET /refused")?.important).toBe(false);
  expect(observations.latency).toEqual([
    { duration: 19.9, status: 200 },
    { duration: 20, status: 200 },
    { duration: 1, status: 400 },
    { duration: 1, status: 200 },
    { duration: 1, status: 399 },
  ]);
  // Once a route has been slow, a later fast request does not undo it.
  const again = new LatencyRing();
  again.record(request(1, "GET /x", 50));
  again.record(request(2, "GET /x", 1));
  expect(again.summarize(10).observations.routes.get("GET /x")).toEqual({
    important: true,
    order: 2,
  });
});

it("keeps only the responses with a status of 400 or more", () => {
  const ring = new ErrorRing();
  expect(ring.record({ ...request(1, "GET /a", 1, 399), at: 100 })).toBe(false);
  expect(ring.record({ ...request(2, "GET /a", 1, 400), at: 200 })).toBe(true);
  expect(ring.record({ ...request(3, "GET /b", 1, 200), at: 300 })).toBe(false);
  expect(ring.record({ ...request(4, "GET /b", 1, 503), at: 400 })).toBe(true);
  expect(ring.rows(10)).toEqual([
    { id: 2, at: 400, code: "internal_error", route: "GET /b" },
    { id: 1, at: 200, code: "invalid_request", route: "GET /a" },
  ]);
});

it("names an error by its status", () => {
  for (const [status, code] of [
    [400, "invalid_request"],
    [401, "unauthorized"],
    [403, "forbidden"],
    [404, "not_found"],
    [409, "conflict"],
    [422, "invalid_request"],
    [429, "invalid_request"],
    [499, "invalid_request"],
    [500, "internal_error"],
    [503, "internal_error"],
  ] as const)
    expect(errorCode(status), String(status)).toBe(code);
});

it("remembers the last 100 errors, newest first, and numbers them without gaps", () => {
  const ring = new ErrorRing();
  for (let index = 1; index <= 130; index++)
    ring.record({ ...request(index, "GET /a", 1, 500), at: index * 10 });
  const rows = ring.rows(1000);
  expect(rows).toHaveLength(100);
  expect(rows[0]?.id).toBe(130);
  expect(rows[99]?.id).toBe(31);
});

it("reads the errors of the last five minutes only", () => {
  const ring = new ErrorRing();
  const now = minutes(10);
  ring.record({ ...request(now - minutes(5), "GET /edge", 1, 500), at: 1 });
  ring.record({ ...request(now - minutes(5) + 1, "GET /in", 1, 500), at: 2 });
  expect(ring.rows(now).map(({ route }) => route)).toEqual(["GET /in"]);
});
