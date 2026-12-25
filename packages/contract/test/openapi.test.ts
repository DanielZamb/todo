import { createHash } from "node:crypto";
import { it } from "@effect/vitest";
import { CONTRACT_ID, TodoApi } from "@todo/contract";
import document from "@todo/contract/openapi.json";
import { OpenApi } from "effect/http-api";
import { expect } from "vitest";
import {
  describeErrorResponse,
  type ErrorResponse,
  errorBodies,
} from "./error-bodies.ts";
import { makeFixture } from "./fixture/router.ts";
import { expectPublishedDocument } from "./wire-cases.ts";

const attachmentPaths = {
  "/profiles/{profile}/tasks/{task}/attachments": [
    "POST",
    "tasks.attach",
    "200,400,401,403,404,409,422,500",
  ],
  "/profiles/{profile}/tasks/{task}/attachments/detach": [
    "POST",
    "tasks.detach",
    "200,400,401,403,404,409,500",
  ],
  "/profiles/{profile}/tasks/{task}/attachments/label": [
    "POST",
    "tasks.labelAttachment",
    "200,400,401,403,404,409,500",
  ],
  "/profiles/{profile}/tasks/{task}/attachments/upload": [
    "POST",
    "tasks.uploadAttachment",
    "200,400,401,403,404,409,422,500",
  ],
  "/profiles/{profile}/tasks/{task}/attachments/{attachment}/image": [
    "GET",
    "tasks.attachmentImage",
    "200,400,401,403,404,500",
  ],
  "/profiles/{profile}/attachments/batch": [
    "POST",
    "tasks.attachMany",
    "200,400,401,403,404,500",
  ],
};

const operationInventory = {
  ...Object.fromEntries(
    Object.entries(attachmentPaths).map(([path, [method, id, statuses]]) => [
      `${method} ${path}`,
      [id, statuses],
    ]),
  ),
  "GET /health": ["system.health", "200,400"],
  "POST /auth/sessions": ["signIn.signIn", "200,400,401,429,500"],
  "DELETE /auth/session": ["credentials.signOut", "204,400,401,403,500"],
  "GET /auth/session": ["credentials.whoami", "200,400,401,500"],
  "POST /auth/tokens": ["credentials.issueToken", "200,400,401,403,500"],
  "GET /auth/tokens": ["credentials.listTokens", "200,400,401,403,500"],
  "DELETE /auth/tokens/{name}": [
    "credentials.revokeToken",
    "204,400,401,403,500",
  ],
  "POST /profiles/{profile}/batch-edit": [
    "tasks.batchEdit",
    "200,400,401,403,404,500",
  ],
  "POST /profiles/{profile}/import": [
    "tasks.importTasks",
    "200,400,401,403,404,500",
  ],
  "GET /profiles/{profile}/tasks": [
    "tasks.list",
    "200,400,401,403,404,422,500",
  ],
  "GET /profiles/{profile}/tasks/{task}": [
    "tasks.show",
    "200,400,401,403,404,500",
  ],
  "POST /profiles/{profile}/tasks": [
    "tasks.create",
    "200,400,401,403,404,409,422,500",
  ],
  "POST /profiles/{profile}/tasks/{task}/move": [
    "tasks.move",
    "200,400,401,403,404,409,422,500",
  ],
  "POST /profiles/{profile}/tasks/{task}/copy": [
    "tasks.copy",
    "200,400,401,403,404,409,422,500",
  ],
  "POST /profiles/{profile}/tasks/{task}/revert": [
    "tasks.revert",
    "200,400,401,403,404,409,422,500",
  ],
  "POST /profiles/{profile}/tasks/{task}/purge": [
    "tasks.purge",
    "200,400,401,403,404,409,422,500",
  ],
  "POST /profiles/{profile}/series": [
    "tasks.createSeries",
    "200,400,401,403,404,409,422,500",
  ],
  "PATCH /profiles/{profile}/tasks/{task}/series": [
    "tasks.editSeries",
    "200,400,401,403,404,409,422,500",
  ],
  "PATCH /profiles/{profile}/tasks/{task}/recurrence": [
    "tasks.setRecurrence",
    "200,400,401,403,404,409,422,500",
  ],
  "POST /profiles/{profile}/tasks/{task}/skip": [
    "tasks.skipOccurrence",
    "200,400,401,403,404,409,422,500",
  ],
  "PATCH /profiles/{profile}/tasks/{task}": [
    "tasks.edit",
    "200,400,401,403,404,409,422,500",
  ],
  "POST /profiles/{profile}/tasks/{task}/transition": [
    "tasks.transition",
    "200,400,401,403,404,409,422,500",
  ],
  "DELETE /profiles/{profile}/tasks/{task}": [
    "tasks.delete",
    "200,400,401,403,404,409,422,500",
  ],
  "POST /profiles/{profile}/tasks/{task}/dependencies": [
    "tasks.depend",
    "200,400,401,403,404,409,422,500",
  ],
  "POST /profiles/{profile}/tasks/{task}/dependencies/remove": [
    "tasks.undepend",
    "200,400,401,403,404,409,422,500",
  ],
  "POST /profiles/{profile}/dependencies/batch": [
    "tasks.batchDepend",
    "200,400,401,403,404,500",
  ],
  "GET /profiles/{profile}/tasks/{task}/graph": [
    "tasks.graph",
    "200,400,401,403,404,500",
  ],
  "GET /profiles/{profile}/tasks/{task}/history": [
    "reads.history",
    "200,400,401,403,404,500",
  ],
  "GET /profiles/{profile}/tasks/{task}/history/with-actors": [
    "reads.historyWithActors",
    "200,400,401,403,404,500",
  ],
  "GET /profiles": ["reads.profiles", "200,400,401,500"],
  "GET /tasks/lookup": ["reads.lookup", "200,400,401,500"],
  "DELETE /profiles/{profile}": [
    "reads.deleteProfile",
    "200,400,401,403,404,422,500",
  ],
  "GET /profiles/{profile}/projects": [
    "reads.projects",
    "200,400,401,403,404,500",
  ],
  "GET /profiles/{profile}/tags": ["reads.tags", "200,400,401,403,404,500"],
  "GET /profiles/{profile}/catalog": [
    "reads.catalog",
    "200,400,401,403,404,422,500",
  ],
  "GET /profiles/{profile}/views/{view}": [
    "reads.view",
    "200,400,401,403,404,500",
  ],
  "POST /profiles/{profile}/quick-add/parse": [
    "reads.quickAdd",
    "200,400,401,403,404,422,500",
  ],
  "GET /snapshots": ["snapshots.list", "200,400,401,403,422,500"],
  "POST /snapshots": ["snapshots.create", "200,400,401,403,422,500"],
  "GET /snapshots/{snapshot}": [
    "snapshots.show",
    "200,400,401,403,404,422,500",
  ],
  "POST /snapshots/{snapshot}/restore": [
    "snapshots.restore",
    "200,400,401,403,404,422,500",
  ],
  "POST /snapshots/prune": ["snapshots.prune", "200,400,401,403,422,500"],
  "GET /profiles/{profile}/events": [
    "changes.stream",
    "200,400,401,403,404,500",
  ],
  "GET /profiles/{profile}/patches": [
    "patches.stream",
    "200,400,401,403,404,500",
  ],
  "GET /diagnostics": ["diagnostics.read", "200,400,401,403,500"],
  "GET /diagnostics/auth-rejections": [
    "diagnostics.authRejections",
    "200,400,401,403,500",
  ],
  "POST /diagnostics/profiler/ingest": [
    "profiler.ingest",
    "200,400,401,403,409,500,503",
  ],
  "GET /diagnostics/profiler/runs": [
    "profiler.runs",
    "200,400,401,403,500,503",
  ],
  "GET /diagnostics/profiler/runs/{run}": [
    "profiler.show",
    "200,400,401,403,404,409,500,503",
  ],
  "GET /diagnostics/profiler/runs/{run}/export": [
    "profiler.export",
    "200,400,401,403,404,500,503",
  ],
  "GET /diagnostics/profiler/compare": [
    "profiler.compare",
    "200,400,401,403,404,409,500,503",
  ],
};
const operations = Object.entries(document.paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => ({
    key: `${method.toUpperCase()} ${path}`,
    operation,
  })),
);

it("pins the published OpenAPI bytes and contract ID", () => {
  const generated = `${JSON.stringify(OpenApi.fromApi(TodoApi), null, 2)}\n`;
  expect(Buffer.byteLength(generated)).toBe(3_293_528);
  expect(createHash("sha256").update(generated).digest("hex")).toBe(
    "de7e65022a13ee0f26e2530b23abab4c1d6ad31603913cbce430133bcd3e2ab1",
  );
  expect(CONTRACT_ID).toBe(
    "549acb02aa005de2f35339229d44d75470e6d1708186df4412bdbd0b036a2ae7",
  );
});

// Remote hosts added the optional host_id to Health, and the optional heartbeat header and its sentence to the Patches
// stream, and moved nothing else.
function beforeRemoteHosts() {
  const previous = structuredClone(document);
  Reflect.deleteProperty(
    previous.paths["/health"].get.responses["200"].content["application/json"]
      .schema.properties,
    "host_id",
  );
  const patches = previous.paths["/profiles/{profile}/patches"].get;
  Reflect.deleteProperty(
    patches.responses["200"].headers,
    "x-todo-stream-heartbeat-seconds",
  );
  Reflect.set(
    patches,
    "description",
    patches.description.replace(
      / X-Todo-Stream-Heartbeat-Seconds, when present, .*? when nothing else is due\./u,
      "",
    ),
  );
  return previous;
}

it("preserves every previous OpenAPI byte after removing the host id and the stream heartbeat", () => {
  const previous = `${JSON.stringify(beforeRemoteHosts(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(3_292_882);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "eb1e831f2aa43721a38f88e6c134694beb311ddda09f111f571492662c803f71",
  );
});

// The refused access attempts added one path and nothing else but what `beforeAuthRejections` takes away.
function beforeAuthRejections() {
  const previous = beforeRemoteHosts();
  Reflect.deleteProperty(previous.paths, "/diagnostics/auth-rejections");
  Reflect.deleteProperty(previous.components.schemas, "AuthRejection");
  return previous;
}

it("preserves every previous OpenAPI byte after removing the refused access attempts", () => {
  const previous = `${JSON.stringify(beforeAuthRejections(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(3_285_083);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "6ad179d84ced7df3b09cac173c08af65af705ca372de94894059dfdb50e14705",
  );
});

// The Import scope, the additive Dependency mode and the report's Snapshot id added three optional leaves, and moved
// nothing else.
function beforeImportOptions() {
  const previous = beforeAuthRejections();
  const { post } = previous.paths["/profiles/{profile}/import"];
  const { properties } = post.requestBody.content["application/json"].schema;
  for (const leaf of ["close_missing_scope", "depends_on_mode"])
    Reflect.deleteProperty(properties, leaf);
  Reflect.deleteProperty(
    post.responses["200"].content["application/json"].schema.properties,
    "snapshot_id",
  );
  return previous;
}

it("preserves every previous OpenAPI byte after removing the three Import leaves", () => {
  const previous = `${JSON.stringify(beforeImportOptions(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(3_284_224);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "aa2f602ba2636a52da33f8984c742505262993ddc35ee1a8360b01d8a94eac50",
  );
});

function beforeWhoami() {
  const previous = beforeImportOptions();
  Reflect.deleteProperty(previous.paths["/auth/session"], "get");
  return previous;
}

it("preserves every previous OpenAPI byte after removing GET /auth/session", () => {
  const previous = `${JSON.stringify(beforeWhoami(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(3_279_210);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "e910f22ea0597c104c8ac28f69b5a68194fad4a69924622b7dbe12cadeb4f868",
  );
});

const schemasBeforeProfiler = [
  "UnauthorizedEncoded",
  "InternalErrorEncoded",
  "ForbiddenEncoded",
  "BadRequestEncoded",
  "QueryRejected",
  "DiagnosticsSnapshot",
  "InvalidTaskInput",
  "SnapshotPruneReport",
  "SnapshotManifest",
  "SnapshotDryRun",
  "NotFoundEncoded",
  "SnapshotRestoreReport",
  "CreateSnapshot",
  "SnapshotList",
  "Attachment",
  "HistoricalTask",
  "FilterUsageError",
  "CatalogUnchanged",
  "Catalog",
  "ProfileDeleteError",
  "ActedOpLogEntry",
  "StoredDependencyError",
  "OpLogEntry",
  "TaskConflict",
  "TaskWrite",
  "PurgeStoppedBySnapshot",
  "PurgeRequiresDelete",
  "PurgeReport",
  "InvalidTaskEncoded",
  "CreateConflict",
  "TaskRead",
  "TooManySignInsEncoded",
];

function beforeProfiler() {
  const previous = beforeWhoami();
  for (const path of Object.keys(previous.paths))
    if (path.startsWith("/diagnostics/profiler"))
      Reflect.deleteProperty(previous.paths, path);
  Reflect.set(
    previous,
    "tags",
    previous.tags.filter(({ name }) => name !== "profiler"),
  );
  const published: Record<string, unknown> = previous.components.schemas;
  Reflect.set(
    previous.components,
    "schemas",
    Object.fromEntries(
      schemasBeforeProfiler.map((name) => [name, published[name]]),
    ),
  );
  return previous;
}

it("preserves every previous OpenAPI byte after removing the five Profiler routes", () => {
  const previous = `${JSON.stringify(beforeProfiler(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(2_359_164);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "51f93b6b42d4ae292a474d26897defc403d1f473a0c7af727d26b11fe8f68c83",
  );
});

// The Diagnostics route added one path, the `diagnostics` tag and the optional
// X-Todo-Client request header on the Patches stream, and the one component
// DiagnosticsSnapshot, and moved nothing else but the place of InvalidTaskInput
// in components.schemas.
const schemasBeforeDiagnostics = [
  "UnauthorizedEncoded",
  "InternalErrorEncoded",
  "InvalidTaskInput",
  "ForbiddenEncoded",
  "BadRequestEncoded",
  "QueryRejected",
  "SnapshotPruneReport",
  "SnapshotManifest",
  "SnapshotDryRun",
  "NotFoundEncoded",
  "SnapshotRestoreReport",
  "CreateSnapshot",
  "SnapshotList",
  "Attachment",
  "HistoricalTask",
  "FilterUsageError",
  "CatalogUnchanged",
  "Catalog",
  "ProfileDeleteError",
  "ActedOpLogEntry",
  "StoredDependencyError",
  "OpLogEntry",
  "TaskConflict",
  "TaskWrite",
  "PurgeStoppedBySnapshot",
  "PurgeRequiresDelete",
  "PurgeReport",
  "InvalidTaskEncoded",
  "CreateConflict",
  "TaskRead",
  "TooManySignInsEncoded",
];
function beforeDiagnostics() {
  const previous = beforeProfiler();
  Reflect.deleteProperty(previous.paths, "/diagnostics");
  Reflect.set(
    previous,
    "tags",
    previous.tags.filter(({ name }) => name !== "diagnostics"),
  );
  const patches = previous.paths["/profiles/{profile}/patches"].get;
  Reflect.set(
    patches,
    "parameters",
    patches.parameters.filter(({ name }) => name !== "x-todo-client"),
  );
  const published: Record<string, unknown> = previous.components.schemas;
  Reflect.set(
    previous.components,
    "schemas",
    Object.fromEntries(
      schemasBeforeDiagnostics.map((name) => [name, published[name]]),
    ),
  );
  return previous;
}

it("preserves every previous OpenAPI byte after removing the Diagnostics route and the Patches client header", () => {
  const previous = `${JSON.stringify(beforeDiagnostics(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(2_317_139);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "430b41e44ed10ac9404bebac48ae7ef776560f16991c385fd9bfb1e14f854300",
  );
});

// The History route with who acted added one path and one schema, and moved
// nothing else but OpLogEntry's place in components.schemas, which now follows
// StoredDependencyError. OpLogEntry itself, and the History route that returns
// it, are the same bytes.
function beforeActedHistory() {
  const previous = beforeDiagnostics();
  Reflect.deleteProperty(
    previous.paths,
    "/profiles/{profile}/tasks/{task}/history/with-actors",
  );
  const { ActedOpLogEntry: acted, ...schemas } = previous.components.schemas;
  expect(acted).toBeDefined();
  const order = Object.keys(schemas).filter((name) => name !== "OpLogEntry");
  order.splice(order.indexOf("StoredDependencyError"), 0, "OpLogEntry");
  const published: Record<string, unknown> = schemas;
  Reflect.set(
    previous.components,
    "schemas",
    Object.fromEntries(order.map((name) => [name, published[name]])),
  );
  return previous;
}

it("preserves every previous OpenAPI byte after removing the History route with actors", () => {
  const previous = `${JSON.stringify(beforeActedHistory(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(1_947_981);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "1eca59bf0acd51af69ecb87fb5cc184d64b2df2addee74b9d110ebe29df5e42c",
  );
});

// Purge's refusal of an unusable Snapshot folder made `details.snapshot_id` of
// PurgeStoppedBySnapshot optional (the folder names no Snapshot), and moved
// nothing else. Dropping `required` is one key; putting it back keeps its place
// between `properties` and `additionalProperties`.
function beforeOptionalSnapshotId() {
  const previous = beforeActedHistory();
  const { properties } = previous.components.schemas.PurgeStoppedBySnapshot;
  const { additionalProperties, ...details } = properties.details;
  Reflect.set(properties, "details", {
    ...details,
    required: ["snapshot_id"],
    additionalProperties,
  });
  return previous;
}

it("preserves every previous OpenAPI byte after requiring details.snapshot_id again", () => {
  const previous = `${JSON.stringify(beforeOptionalSnapshotId(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(1_948_050);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "d7a9c76b850c425cd02cff71e42d0fc19356fc7a6d374b028aff4055e31328ea",
  );
});

// Purge's refusal of a stored Snapshot added the PurgeStoppedBySnapshot schema
// and one more 422 alternative (with its description) on POST .../purge, and
// moved nothing else.
function beforePurgeSnapshotRefusal() {
  const previous = beforeOptionalSnapshotId();
  const refusal =
    previous.paths["/profiles/{profile}/tasks/{task}/purge"].post.responses[
      "422"
    ];
  const { schema } = refusal.content["application/json"];
  expect(schema.anyOf).toHaveLength(3);
  Reflect.set(
    schema,
    "anyOf",
    schema.anyOf.filter(
      ({ $ref }) => $ref !== "#/components/schemas/PurgeStoppedBySnapshot",
    ),
  );
  Reflect.set(refusal, "description", "PurgeRequiresDelete | InvalidTaskInput");
  Reflect.deleteProperty(previous.components.schemas, "PurgeStoppedBySnapshot");
  return previous;
}

it("preserves every previous OpenAPI byte after removing the Purge Snapshot refusal", () => {
  const previous = `${JSON.stringify(beforePurgeSnapshotRefusal(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(1_946_717);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "84081bf49b4323e051181527fd8a956a654f509fb66a2edfc0f01bfe49dcbd42",
  );
});

// The Move and Copy preview added the optional dry_run to both payloads and the
// two optional managed-image leaves to TaskWrite, and moved nothing else.
function beforeTransferPreview() {
  const previous = beforePurgeSnapshotRefusal();
  for (const { post } of [
    previous.paths["/profiles/{profile}/tasks/{task}/move"],
    previous.paths["/profiles/{profile}/tasks/{task}/copy"],
  ])
    Reflect.deleteProperty(
      post.requestBody.content["application/json"].schema.properties,
      "dry_run",
    );
  for (const leaf of ["managed_image_count", "managed_image_bytes"])
    Reflect.deleteProperty(
      previous.components.schemas.TaskWrite.properties,
      leaf,
    );
  return previous;
}

it("preserves every previous OpenAPI byte after removing dry_run from Move and Copy", () => {
  const previous = `${JSON.stringify(beforeTransferPreview(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(1_946_033);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "f9b36d1169869793f888e9457c56cd5779ae3b7feb96a9bb89e943d155164e94",
  );
});

// Profile lifecycle added GET /tasks/lookup, DELETE /profiles/{profile} and the
// ProfileDeleteError schema, and moved nothing else.
function beforeProfileLifecycle() {
  const previous = beforeTransferPreview();
  for (const path of ["/tasks/lookup", "/profiles/{profile}"])
    Reflect.deleteProperty(previous.paths, path);
  Reflect.deleteProperty(previous.components.schemas, "ProfileDeleteError");
  return previous;
}

it("preserves every previous OpenAPI byte after removing the two Profile lifecycle paths", () => {
  const previous = `${JSON.stringify(beforeProfileLifecycle(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(1_929_992);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "7ddb980ef7de598bf8d21e54fd853fcc7da0a20c21a98cefbf7fa2c0e159d7ba",
  );
});

// Adding the Snapshots group moved the shared error schemas to the front of
// components.schemas; this was the published order before it.
const schemaOrderBeforeSnapshots = [
  "UnauthorizedEncoded",
  "InternalErrorEncoded",
  "ForbiddenEncoded",
  "BadRequestEncoded",
  "QueryRejected",
  "Attachment",
  "HistoricalTask",
  "InvalidTaskInput",
  "FilterUsageError",
  "CatalogUnchanged",
  "Catalog",
  "OpLogEntry",
  "StoredDependencyError",
  "NotFoundEncoded",
  "TaskConflict",
  "TaskWrite",
  "PurgeRequiresDelete",
  "PurgeReport",
  "InvalidTaskEncoded",
  "CreateConflict",
  "TaskRead",
  "TooManySignInsEncoded",
];

function beforeSnapshots() {
  const previous = beforeProfileLifecycle();
  for (const path of Object.keys(previous.paths))
    if (path.startsWith("/snapshots"))
      Reflect.deleteProperty(previous.paths, path);
  const schemas: Record<string, unknown> = previous.components.schemas;
  const removed = Object.keys(schemas).filter(
    (name) => !schemaOrderBeforeSnapshots.includes(name),
  );
  expect(removed.sort()).toEqual([
    "CreateSnapshot",
    "SnapshotDryRun",
    "SnapshotList",
    "SnapshotManifest",
    "SnapshotPruneReport",
    "SnapshotRestoreReport",
  ]);
  Reflect.set(
    previous.components,
    "schemas",
    Object.fromEntries(
      schemaOrderBeforeSnapshots.map((name) => [name, schemas[name]]),
    ),
  );
  Reflect.set(
    previous,
    "tags",
    previous.tags.filter(({ name }) => name !== "snapshots"),
  );
  return previous;
}

it("preserves every previous OpenAPI byte after removing the five Snapshot paths", () => {
  const previous = `${JSON.stringify(beforeSnapshots(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(1_900_687);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "92e404b2790a04995f4e313c371aed9aa1bdbe52e9de583f901bb211be08ae86",
  );
});

function beforeTransfers() {
  const previous = beforeSnapshots();
  for (const operation of ["copy", "move", "revert", "purge"])
    Reflect.deleteProperty(
      previous.paths,
      `/profiles/{profile}/tasks/{task}/${operation}`,
    );
  for (const schema of [
    "InvalidTaskEncoded",
    "PurgeReport",
    "PurgeRequiresDelete",
  ])
    Reflect.deleteProperty(previous.components.schemas, schema);
  const deletion =
    previous.paths["/profiles/{profile}/tasks/{task}"].delete.responses["422"];
  const json = deletion.content["application/json"];
  expect(json.schema.anyOf).toHaveLength(2);
  Reflect.set(json, "schema", json.schema.anyOf[0]);
  Reflect.set(deletion, "description", "Error");
  return previous;
}

it("preserves the preceding major-1 bytes outside the four new routes and the DELETE Generation error", () => {
  const previous = `${JSON.stringify(beforeTransfers(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(1_809_524);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "b0e30c002d694fecd4053aa0cbb23e9e75a8b15cc90d11d12732e1e8c853b01f",
  );
});

function beforeBulkWrites() {
  const previous = beforeTransfers();
  Reflect.deleteProperty(previous.paths, "/profiles/{profile}/batch-edit");
  Reflect.deleteProperty(previous.paths, "/profiles/{profile}/import");
  return previous;
}

it("preserves every previous OpenAPI byte after removing the two bulk write paths", () => {
  const previous = `${JSON.stringify(beforeBulkWrites(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(1_601_266);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "785cf3be9033dc0676f9edfcf84269a9e4fdebafebc6678ee32132ec049059e6",
  );
});

function beforeAttachments() {
  const previous = beforeBulkWrites();
  for (const path of Object.keys(attachmentPaths))
    Reflect.deleteProperty(previous.paths, path);
  return previous;
}

it("preserves every previous OpenAPI byte after removing the six Attachment paths", () => {
  const previous = `${JSON.stringify(beforeAttachments(), null, 2)}\n`;
  expect(Buffer.byteLength(previous)).toBe(1_547_049);
  expect(createHash("sha256").update(previous).digest("hex")).toBe(
    "47c9ac662d657dfc201fb610bb8ecc7bdbcafbccbb98d83141a15fbe2d354259",
  );
});

it("preserves the definitions published before the two optional Series leaves", () => {
  const { paths, components } = beforeAttachments();
  const branches =
    paths["/profiles/{profile}/patches"].get.responses["200"].content[
      "text/event-stream"
    ].schema.anyOf;
  for (const index of [0, 1]) {
    const branch = branches[index];
    if (!branch || !("contentSchema" in branch.properties.data))
      throw new Error("Expected a JSON data envelope");
    const { properties, required } = branch.properties.data.contentSchema;
    expect(properties).toHaveProperty("series");
    expect(required).not.toContain("series");
    Reflect.deleteProperty(properties, "series");
  }
  const sorted = (record: Record<string, unknown>) =>
    Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const definitions = JSON.stringify([
    sorted(paths),
    sorted(components.schemas),
  ]);
  expect(createHash("sha256").update(definitions).digest("hex")).toBe(
    "e91db69b758f2020b07dd73693c06e876719c595c6368b592457febe925c5e98",
  );
});

it("publishes the reviewed Methods, operation IDs and per-operation statuses", () => {
  expect(
    Object.fromEntries(
      operations.map(({ key, operation }) => [
        key,
        [operation.operationId, Object.keys(operation.responses).join(",")],
      ]),
    ),
  ).toEqual(operationInventory);
});

it("publishes only the reachable error body alternatives and paths per operation", () => {
  expect(
    operations.map(({ operation }) => operation.operationId).sort(),
  ).toEqual(Object.keys(errorBodies).sort());
  for (const { operation } of operations) {
    const declared: Readonly<Record<string, ErrorResponse>> =
      operation.responses;
    const expected = errorBodies[operation.operationId];
    expect(
      Object.keys(declared).filter((status) => /^[45]/.test(status)),
      operation.operationId,
    ).toEqual(Object.keys(expected ?? {}));
    for (const [status, paths] of Object.entries(expected ?? {})) {
      const response = declared[status];
      if (response === undefined)
        throw new Error(`Missing ${operation.operationId} ${status}`);
      expect(
        describeErrorResponse(response),
        `${operation.operationId} ${status}`,
      ).toEqual([...paths].sort());
    }
  }
});

it("advertises bearer and the major header on every declared response", () => {
  expect(document.info.version).toBe("1.0.0");
  expect(document.components.securitySchemes.bearer).toEqual({
    type: "http",
    scheme: "Bearer",
  });
  for (const { key, operation } of operations) {
    expect(operation.security, key).toEqual(
      key === "GET /health" || key === "POST /auth/sessions"
        ? []
        : [{ bearer: [] }],
    );
    for (const response of Object.values(operation.responses)) {
      expect(response).toMatchObject({
        headers: {
          "X-Todo-Contract-Major": {
            required: true,
            schema: { const: "1", type: "string" },
          },
        },
      });
    }
  }
});

it("matches actual registered routes to the served document in both directions", async () => {
  const fixture = makeFixture();
  try {
    await expectPublishedDocument(fixture.handler, "http://fixture.test");
    expect(
      fixture.registered.filter((key) => key === "GET /openapi.json"),
    ).toHaveLength(1);

    const documented = operations.map(({ key }) => key);
    const registered = fixture.registered.filter(
      (key) => key !== "GET /openapi.json",
    );
    expect(
      documented.filter((key) => !registered.includes(key)),
      "documented without a handler",
    ).toEqual([]);
    expect(
      registered.filter((key) => !documented.includes(key)),
      "handler absent from the document",
    ).toEqual([]);
    expect(registered).toHaveLength(documented.length);
  } finally {
    await fixture.dispose();
  }
});
