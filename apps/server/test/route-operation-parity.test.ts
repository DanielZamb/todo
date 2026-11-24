import { expect, it } from "@effect/vitest";
import { knownRoutes, routeOperation } from "@todo/client-core";
import { TodoApi } from "@todo/contract";
import { OpenApi } from "effect/http-api";
import {
  serverKnownRoutes,
  serverRouteOperation,
} from "../src/http/route-operation.ts";

const concrete = (path: string) => path.replace(/\{[^}]+\}/gu, "sample");

it("matches every client-core route operation and every OpenAPI endpoint", () => {
  const document = OpenApi.fromApi(TodoApi);
  const verbs = ["get", "post", "patch", "delete", "put", "head", "options"];
  const operations = Object.entries(document.paths).flatMap(([path, item]) =>
    Object.entries(item)
      .filter(([verb]) => verbs.includes(verb))
      .map(([verb]) => ({
        method: verb.toUpperCase(),
        path: concrete(path),
      })),
  );

  expect(operations).toHaveLength(56);
  for (const { method, path } of operations) {
    const serverOp = serverRouteOperation(method, path);
    const clientOp = routeOperation(method, path);
    expect(serverOp, `${method} ${path}`).toBe(clientOp);
    expect(serverOp, `${method} ${path}`).not.toBe("unmatched");
  }

  for (const entry of knownRoutes) {
    const samplePath = entry.pattern
      .replaceAll("/[^/]+", "/sample")
      .replaceAll("\\.", ".");
    expect(serverRouteOperation(entry.method, samplePath)).toBe(
      entry.operation,
    );
    expect(routeOperation(entry.method, samplePath)).toBe(entry.operation);
  }

  expect(serverKnownRoutes.length).toBe(knownRoutes.length + 1);
  expect(serverRouteOperation("GET", "/openapi.json")).toBe("other");
  expect(serverRouteOperation("POST", "/openapi.json")).toBe("unmatched");
});

it("agrees with client-core on unmatched paths and case sensitivity", () => {
  for (const [method, path] of [
    ["GET", "/nothing"],
    ["GET", "/"],
    ["PUT", "/profiles/work/tasks/t1"],
    ["DELETE", "/profiles/work/tasks"],
    ["GET", "/profiles/work/tasks/t1/extra"],
    ["GET", "/profiles/work/tasks/t1/"],
    ["GET", "/profiles//tasks"],
    ["GET", "/profiles/a/b/tasks"],
    ["POST", "/health"],
    ["GET", "/snapshots/a/b"],
  ] as const) {
    expect(serverRouteOperation(method, path)).toBe("unmatched");
    expect(routeOperation(method, path)).toBe("unmatched");
  }

  expect(serverRouteOperation("get", "/profiles/work/tasks")).toBe(
    "tasks.list",
  );
  expect(serverRouteOperation("post", "/profiles/w%20k/tasks")).toBe(
    "tasks.write",
  );
  expect(serverRouteOperation("PATCH", "/profiles/work/tasks/t%2F1")).toBe(
    "tasks.write",
  );
});
