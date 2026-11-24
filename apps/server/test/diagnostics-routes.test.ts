import { expect, it } from "@effect/vitest";
import {
  compileRoutes,
  contractEndpoints,
  routeLabel,
  unmatchedRoute,
} from "../src/diagnostics/routes.ts";

// A concrete path for a template: every `:parameter` becomes a value of its own.
const concrete = (path: string) =>
  path.replace(/:([A-Za-z]+)/g, (_, name: string) => `${name}-9f3`);

it("labels every endpoint of the contract with its own template", () => {
  const endpoints = contractEndpoints();
  expect(endpoints.length).toBeGreaterThan(40);
  for (const { method, path } of endpoints)
    expect(routeLabel(method, concrete(path)), `${method} ${path}`).toBe(
      `${method} ${path}`,
    );
});

it("names the routes of the contract the owner will look for", () => {
  const labels = new Set(
    contractEndpoints().map(({ method, path }) => `${method} ${path}`),
  );
  for (const label of [
    "GET /health",
    "POST /auth/sessions",
    "GET /profiles/:profile/tasks",
    "PATCH /profiles/:profile/tasks/:task",
    "GET /profiles/:profile/events",
    "GET /profiles/:profile/patches",
    "POST /snapshots/prune",
  ])
    expect(labels.has(label), label).toBe(true);
});

it("never puts a Profile id, a Task id or a credential name in a label", () => {
  const label = routeLabel(
    "GET",
    "/profiles/work-profile/tasks/7f3e8a52-task-id",
  );
  expect(label).toBe("GET /profiles/:profile/tasks/:task");
  expect(label).not.toContain("work-profile");
  expect(label).not.toContain("7f3e8a52");
  expect(routeLabel("DELETE", "/auth/tokens/ci-token")).toBe(
    "DELETE /auth/tokens/:name",
  );
});

it("tells the same path apart by its method, and takes the method in any case", () => {
  expect(routeLabel("GET", "/profiles/work/tasks")).toBe(
    "GET /profiles/:profile/tasks",
  );
  expect(routeLabel("POST", "/profiles/work/tasks")).toBe(
    "POST /profiles/:profile/tasks",
  );
  expect(routeLabel("get", "/profiles/work/tasks")).toBe(
    "GET /profiles/:profile/tasks",
  );
  expect(routeLabel("PUT", "/profiles/work/tasks")).toBe(unmatchedRoute);
});

it("labels a path that is no endpoint unmatched", () => {
  for (const [method, path] of [
    ["GET", "/nothing"],
    ["GET", "/"],
    ["GET", ""],
    ["GET", "/profiles/work/tasks/t/unknown"],
    ["GET", "/profiles/work/tasks/t/graph/extra"],
    ["GET", "/auth"],
  ] as const)
    expect(routeLabel(method, path), `${method} ${path}`).toBe(unmatchedRoute);
});

it("ignores a query, a fragment and a trailing slash", () => {
  expect(routeLabel("GET", "/profiles/work/tasks?limit=5&x=/y")).toBe(
    "GET /profiles/:profile/tasks",
  );
  expect(routeLabel("GET", "/profiles/work/tasks#top")).toBe(
    "GET /profiles/:profile/tasks",
  );
  expect(routeLabel("GET", "/profiles/work/tasks/")).toBe(
    "GET /profiles/:profile/tasks",
  );
  expect(routeLabel("GET", "/health?x=1")).toBe("GET /health");
});

it("lets fixed text win over a parameter in the same place, whatever the order", () => {
  const forward = compileRoutes([
    { method: "GET", path: "/things/lookup" },
    { method: "GET", path: "/things/:thing" },
  ]);
  const backward = [...forward].reverse();
  for (const routes of [forward, backward]) {
    expect(routeLabel("GET", "/things/lookup", routes)).toBe(
      "GET /things/lookup",
    );
    expect(routeLabel("GET", "/things/other", routes)).toBe(
      "GET /things/:thing",
    );
  }
  const mixed = compileRoutes([
    { method: "GET", path: "/a/:x/c" },
    { method: "GET", path: "/a/b/:y" },
  ]);
  // Both match /a/b/c; the one with more fixed text is `/a/:x/c` and `/a/b/:y` alike (two each),
  // so the first listed wins and the answer does not depend on the request.
  expect(routeLabel("GET", "/a/b/c", mixed)).toBe("GET /a/:x/c");
  expect(routeLabel("GET", "/a/q/c", mixed)).toBe("GET /a/:x/c");
  expect(routeLabel("GET", "/a/b/q", mixed)).toBe("GET /a/b/:y");
});

it("matches a literal segment exactly, not by prefix", () => {
  const routes = compileRoutes([{ method: "GET", path: "/things/lookup" }]);
  expect(routeLabel("GET", "/things/lookups", routes)).toBe(unmatchedRoute);
  expect(routeLabel("GET", "/things/look", routes)).toBe(unmatchedRoute);
  expect(routeLabel("GET", "/thing/lookup", routes)).toBe(unmatchedRoute);
});
