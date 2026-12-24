import { expect, it } from "@effect/vitest";
import openapi from "@todo/contract/openapi.json";
import { knownRoutes, routeOperation } from "../src/index.ts";

type Document = {
  readonly paths: Record<
    string,
    Record<string, { readonly operationId?: string }>
  >;
};
const verbs = ["get", "post", "patch", "delete", "put", "head", "options"];
const document: Document = openapi;
const operations = Object.entries(document.paths).flatMap(([path, item]) =>
  Object.entries(item)
    .filter(([verb]) => verbs.includes(verb))
    .map(([verb, operation]) => ({
      method: verb.toUpperCase(),
      path,
      operationId: operation.operationId ?? "",
    })),
);
// What each operation of the contract is called in the Diagnostics. Written out one by one, so a new route cannot take a name by accident.
const expected: Record<string, string> = {
  "system.health": "health",
  "signIn.signIn": "auth",
  "credentials.signOut": "auth",
  "credentials.whoami": "auth",
  "credentials.issueToken": "auth",
  "credentials.listTokens": "auth",
  "credentials.revokeToken": "auth",
  "reads.profiles": "profiles",
  "reads.lookup": "profiles.lookup",
  "reads.deleteProfile": "profiles.delete",
  "tasks.list": "tasks.list",
  "tasks.show": "tasks.show",
  "tasks.create": "tasks.write",
  "tasks.edit": "tasks.write",
  "tasks.delete": "tasks.write",
  "tasks.transition": "tasks.write",
  "tasks.move": "tasks.move",
  "tasks.copy": "tasks.copy",
  "tasks.revert": "tasks.revert",
  "tasks.purge": "tasks.purge",
  "tasks.createSeries": "tasks.createSeries",
  "tasks.editSeries": "tasks.editSeries",
  "tasks.setRecurrence": "tasks.setRecurrence",
  "tasks.skipOccurrence": "tasks.skipOccurrence",
  "tasks.depend": "tasks.depend",
  "tasks.undepend": "tasks.undepend",
  "tasks.batchDepend": "tasks.batchDepend",
  "tasks.graph": "tasks.graph",
  "tasks.attach": "tasks.attach",
  "tasks.detach": "tasks.detach",
  "tasks.labelAttachment": "tasks.labelAttachment",
  "tasks.uploadAttachment": "tasks.uploadAttachment",
  "tasks.attachmentImage": "tasks.attachmentImage",
  "tasks.attachMany": "tasks.attachMany",
  "tasks.batchEdit": "tasks.batchEdit",
  "tasks.importTasks": "tasks.importTasks",
  "reads.history": "history",
  "reads.historyWithActors": "history",
  "reads.projects": "reads.projects",
  "reads.tags": "reads.tags",
  "reads.catalog": "reads.catalog",
  "reads.view": "reads.view",
  "reads.quickAdd": "reads.quickAdd",
  "changes.stream": "stream",
  "patches.stream": "stream",
  "snapshots.list": "snapshots",
  "snapshots.create": "snapshots",
  "snapshots.show": "snapshots",
  "snapshots.restore": "snapshots",
  "snapshots.prune": "snapshots",
  "diagnostics.read": "diagnostics",
  "diagnostics.authRejections": "diagnostics",
  "profiler.ingest": "profiler.ingest",
  "profiler.runs": "profiler.runs",
  "profiler.show": "profiler.show",
  "profiler.export": "profiler.export",
  "profiler.compare": "profiler.compare",
};
const concrete = (path: string) => path.replace(/\{[^}]+\}/gu, "sample");

it("names every operation of the contract, and none is left unmatched", () => {
  expect(operations.length).toBeGreaterThan(40);
  const named = operations.map(({ method, path, operationId }) => ({
    operationId,
    operation: routeOperation(method, concrete(path)),
  }));
  expect(named.filter(({ operation }) => operation === "unmatched")).toEqual(
    [],
  );
  expect(
    Object.fromEntries(named.map((row) => [row.operationId, row.operation])),
  ).toEqual(expected);
});

// Routes the table already names for operations that are not in `openapi.json` yet, because the unit that adds them has not landed.
// When one lands its row leaves this list (a test fails while a listed route or id is already in the contract), and a row of the
// table that is in neither the contract nor this list fails as stale.
const soon: readonly {
  readonly landsWith: string;
  readonly method: string;
  readonly path: string;
  readonly operation: string;
  readonly operationId?: string;
}[] = [];
const served = operations.map(
  ({ method, path }) => `${method} ${concrete(path)}`,
);

it("keeps its table and the contract the same set of routes", () => {
  expect(new Set(operations.map(({ operationId }) => operationId))).toEqual(
    new Set(Object.keys(expected)),
  );
  // A route that is listed as coming is not in the contract yet, so the list cannot outlive the unit that lands it.
  expect(
    soon.filter(
      ({ method, path, operationId }) =>
        served.includes(`${method} ${concrete(path)}`) ||
        (operationId !== undefined && operationId in expected),
    ),
  ).toEqual([]);
  // Every route of the table is a route of the contract or one that is listed as coming: no stale row.
  const known = [
    ...served,
    ...soon.map(({ method, path }) => `${method} ${concrete(path)}`),
  ];
  expect(
    knownRoutes.filter(
      ({ method, pattern }) =>
        !known.some((route) =>
          new RegExp(`^${method} ${pattern}$`, "u").test(route),
        ),
    ),
  ).toEqual([]);
});

it("names the routes that are coming as the operation they will be", () => {
  expect(soon.length).toBe(0);
  for (const { method, path, operation } of soon)
    expect(routeOperation(method, concrete(path))).toBe(operation);
  expect(
    routeOperation("GET", "/profiles/work/tasks/t1/history/with-actors"),
  ).toBe("history");
  expect(routeOperation("GET", "/profiles/work/tasks/t1/history")).toBe(
    "history",
  );
  expect(routeOperation("POST", "/diagnostics/profiler/ingest")).toBe(
    "profiler.ingest",
  );
  expect(routeOperation("GET", "/diagnostics/profiler/runs")).toBe(
    "profiler.runs",
  );
  expect(routeOperation("GET", "/diagnostics/profiler/runs/r1")).toBe(
    "profiler.show",
  );
  expect(routeOperation("GET", "/diagnostics/profiler/runs/r1/export")).toBe(
    "profiler.export",
  );
  expect(routeOperation("GET", "/diagnostics/profiler/compare")).toBe(
    "profiler.compare",
  );
});

it("does not guess: an unknown path, a wrong method or a longer path is unmatched", () => {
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
  ] as const)
    expect(routeOperation(method, path)).toBe("unmatched");
});

it("reads the method in any case and the path as the URL gives it", () => {
  expect(routeOperation("get", "/profiles/work/tasks")).toBe("tasks.list");
  expect(routeOperation("post", "/profiles/w%20k/tasks")).toBe("tasks.write");
  expect(routeOperation("PATCH", "/profiles/work/tasks/t%2F1")).toBe(
    "tasks.write",
  );
});
