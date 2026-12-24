import {
  RecordingBadRequestReason,
  RecordingConflictReason,
  RecordingUnavailableReason,
} from "@todo/contract";
import document from "@todo/contract/openapi.json";

type JsonShape = {
  readonly $ref?: string;
  readonly anyOf?: readonly JsonShape[];
  readonly oneOf?: readonly JsonShape[];
  readonly type?: string;
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, JsonShape>>;
  readonly items?: JsonShape;
};

export type ErrorResponse = {
  readonly content?: Readonly<Record<string, { readonly schema: JsonShape }>>;
};

const components: Readonly<Record<string, JsonShape>> =
  document.components.schemas;

function resolve(schema: JsonShape): JsonShape {
  if (schema.$ref === undefined) return schema;
  const prefix = "#/components/schemas/";
  const name = schema.$ref.slice(prefix.length);
  const target = Object.hasOwn(components, name) ? components[name] : undefined;
  if (!schema.$ref.startsWith(prefix) || target === undefined)
    throw new Error(`Unresolved OpenAPI reference ${schema.$ref}`);
  return resolve(target);
}

function alternatives(input: JsonShape): readonly JsonShape[] {
  const schema = resolve(input);
  return (schema.anyOf ?? schema.oneOf)?.flatMap(alternatives) ?? [schema];
}

function typeLabel(input: JsonShape) {
  const labels = alternatives(input).flatMap((schema) => {
    if (Object.hasOwn(schema, "const")) return [JSON.stringify(schema.const)];
    if (schema.enum) return schema.enum.map((value) => JSON.stringify(value));
    return [schema.type ?? "(unbounded)"];
  });
  return labels.sort().join("|");
}

function bodyPaths(input: JsonShape, prefix = ""): string[] {
  const schema = resolve(input);
  if (schema.items) {
    const item = `${prefix}[]`;
    return [
      `${item}:${typeLabel(schema.items)}`,
      ...bodyPaths(schema.items, item),
    ];
  }
  return Object.entries(schema.properties ?? {}).flatMap(([name, field]) => {
    // The live Task DTO is checked separately by HTTP round-trips. On error
    // bodies, inspect its Version paths as well as the surrounding envelope.
    if (
      (prefix === "latest" ||
        prefix === "details.blockers[]" ||
        prefix === "details.done_dependents[]") &&
      !["version", "row_version", "entity_version"].includes(name)
    )
      return [];
    const path = prefix === "" ? name : `${prefix}.${name}`;
    const optional = schema.required?.includes(name) ? "" : "?";
    return [
      `${path}${optional}:${typeLabel(field)}`,
      ...bodyPaths(field, path),
    ];
  });
}

function body(...paths: string[]) {
  return paths.sort().join("\n");
}

export function describeErrorResponse(
  response: ErrorResponse,
): readonly string[] {
  const json = response.content?.["application/json"];
  if (json === undefined || Object.keys(response.content ?? {}).length !== 1)
    throw new Error("Expected one application/json error body");
  return alternatives(json.schema)
    .map((schema) => {
      if (schema.type !== "object") throw new Error("Expected an error object");
      return body(...bodyPaths(schema));
    })
    .sort();
}

const validationExit = ["exit_code:2", 'exit_meaning:"validation or usage"'];
const authExit = ["exit_code:3", 'exit_meaning:"not found or auth missing"'];
const conflictExit = ["exit_code:4", 'exit_meaning:"Conflict"'];
const message = "message:string";
const generatedAt = "generated_at:string";

const rawQuery = [
  body('code:"invalid_args"', generatedAt, message),
  body('code:"invalid_query"', ...validationExit, generatedAt, message),
];
const decoded = body('_tag:"BadRequest"', ...validationExit, message);
const blankTag = body(
  'code:"invalid_args"',
  ...validationExit,
  generatedAt,
  message,
);
const unauthorized = body('_tag:"Unauthorized"', ...authExit, message);
const reasonLabel = (literals: readonly string[]) =>
  `reason:${literals
    .map((value) => JSON.stringify(value))
    .sort()
    .join("|")}`;

const forbidden = body('_tag:"Forbidden"', ...authExit, message);
const recordingBadRequest = body(
  '_tag:"RecordingBadRequest"',
  ...validationExit,
  message,
  reasonLabel(RecordingBadRequestReason.literals),
);
const recordingConflict = body(
  '_tag:"RecordingConflict"',
  ...conflictExit,
  message,
  reasonLabel(RecordingConflictReason.literals),
  "recovery?:string",
);
const storage = body(
  '_tag:"InternalError"',
  "exit_code:1",
  'exit_meaning:"runtime failure"',
  message,
);
const serviceUnavailable = body(
  '_tag:"ServiceUnavailable"',
  "exit_code:1",
  'exit_meaning:"runtime failure"',
  message,
  reasonLabel(RecordingUnavailableReason.literals),
);
const locked = body(
  '_tag:"TooManySignIns"',
  ...authExit,
  "locked_until:null|string",
  message,
);
const profileNotFound = body(
  'code:"not_found"',
  ...authExit,
  generatedAt,
  message,
);
const taskNotFound = body(
  '_tag:"NotFound"',
  ...authExit,
  message,
  "details?:object",
  "details.task_id:string",
  "details.recovery:string",
  "details.profile:object",
  "details.profile.id:string",
  "details.profile.name:string",
);
const snapshotNotFound = body(
  '_tag:"NotFound"',
  ...authExit,
  message,
  "details?:object",
  "details.task_id:string",
  "details.recovery:string",
  "details.profile:object",
  "details.profile.id:string",
  "details.profile.name:string",
);
const createConflict = body('_tag:"Conflict"', ...conflictExit, "latest:null");
const taskConflict = body(
  '_tag:"Conflict"',
  ...conflictExit,
  "latest:object",
  "latest.version:integer",
);
const invalidTask = body('_tag:"InvalidTask"', ...validationExit, message);
const transferCollision = body(
  '_tag:"InvalidTask"',
  ...validationExit,
  message,
  "details?:object",
  "details.external_id:string",
  "details.profile_id:string",
);
const purgeRequiresDelete = body(
  '_tag:"InvalidTask"',
  ...validationExit,
  'message:"validation"',
  "latest:object",
  "latest.version:integer",
);
const purgeStoppedBySnapshot = body(
  '_tag:"InvalidTask"',
  ...validationExit,
  message,
  'code:"invalid_snapshot"',
  "details:object",
  "details.snapshot_id?:string",
);
const profileDeleteRefused = body(
  'code:"last_profile"|"profile_not_empty"',
  ...validationExit,
  generatedAt,
  message,
  "details:object",
  "details.visible_task_count:integer",
);
const broadSearch = body(
  'code:"search_too_broad"',
  ...validationExit,
  generatedAt,
  message,
);

const witness = [...validationExit, generatedAt, message, "details:object"];
const cycle = body(
  'code:"dependency_cycle"',
  ...witness,
  "details.dependent_id:string",
  "details.blocker_id:string",
  "details.path:array",
  "details.path[]:string",
);
const profileMismatch = body(
  'code:"dependency_profile_mismatch"',
  ...witness,
  "details.dependent_id:string",
  "details.blocker_id:string",
  "details.profile_id:string",
);
const tooMany = body(
  'code:"too_many_dependencies"',
  ...witness,
  "details.dependent_id:string",
  "details.count:integer",
  "details.limit:13",
);
const blocked = body(
  'code:"blocked"',
  ...witness,
  "details.task_id:string",
  "details.blockers:array",
  "details.blockers[]:object",
  "details.blockers[].version:integer",
);
const blocksDoneTask = body(
  'code:"blocks_done_task"',
  ...witness,
  "details.task_id:string",
  "details.done_dependents:array",
  "details.done_dependents[]:object",
  "details.done_dependents[].version:integer",
  "details.follow_up_depends_on:string",
);
const hasDependencies = body(
  'code:"has_dependencies"',
  ...witness,
  "details.task_id:string",
  'details.flag:"--with-dependencies"',
  "details.dependencies:array",
  "details.dependencies[]:object",
  "details.dependencies[].profile_id:string",
  "details.dependencies[].dependent_id:string",
  "details.dependencies[].blocker_id:string",
);

const owner = { 401: [unauthorized], 403: [forbidden], 500: [storage] };
const scoped = {
  400: [...rawQuery, decoded],
  ...owner,
  404: [profileNotFound],
};
const target = { ...scoped, 404: [profileNotFound, taskNotFound] };
const write = { ...target, 409: [taskConflict] };
const attachmentBatch = { ...scoped, 400: [decoded] };
const attachmentRead = {
  ...attachmentBatch,
  404: [profileNotFound, taskNotFound],
};
const attachmentWrite = { ...attachmentRead, 409: [taskConflict] };

export const errorBodies: Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
> = {
  "system.health": { 400: rawQuery },
  "signIn.signIn": {
    400: [...rawQuery, decoded],
    401: [unauthorized],
    429: [locked],
    500: [storage],
  },
  "credentials.signOut": { 400: rawQuery, ...owner },
  "credentials.whoami": { 400: rawQuery, 401: [unauthorized], 500: [storage] },
  "credentials.issueToken": { 400: [...rawQuery, decoded], ...owner },
  "credentials.listTokens": { 400: rawQuery, ...owner },
  "credentials.revokeToken": { 400: [...rawQuery, decoded], ...owner },
  "snapshots.list": { 400: rawQuery, ...owner, 422: [invalidTask] },
  "snapshots.create": {
    400: [...rawQuery, decoded],
    ...owner,
    422: [invalidTask],
  },
  "snapshots.show": {
    400: [...rawQuery, decoded],
    ...owner,
    404: [snapshotNotFound],
    422: [invalidTask],
  },
  "snapshots.restore": {
    400: [...rawQuery, decoded],
    ...owner,
    404: [snapshotNotFound],
    422: [invalidTask],
  },
  "snapshots.prune": {
    400: [...rawQuery, decoded],
    ...owner,
    422: [invalidTask],
  },
  "tasks.list": {
    ...scoped,
    400: [...rawQuery, decoded, blankTag],
    422: [broadSearch],
  },
  "tasks.show": target,
  "tasks.create": {
    ...scoped,
    409: [createConflict],
    422: [invalidTask, cycle, profileMismatch],
  },
  "tasks.createSeries": {
    ...scoped,
    409: [createConflict],
    422: [invalidTask, cycle, profileMismatch],
  },
  "tasks.setRecurrence": { ...write, 422: [invalidTask] },
  "tasks.editSeries": { ...write, 422: [invalidTask] },
  "tasks.skipOccurrence": { ...write, 422: [invalidTask] },
  "tasks.edit": { ...write, 422: [invalidTask] },
  "tasks.transition": { ...write, 422: [invalidTask, blocked, blocksDoneTask] },
  "tasks.delete": { ...write, 422: [hasDependencies, invalidTask] },
  "tasks.move": { ...attachmentWrite, 422: [transferCollision] },
  "tasks.copy": { ...attachmentWrite, 422: [invalidTask] },
  "tasks.revert": {
    ...attachmentWrite,
    422: [
      invalidTask,
      cycle,
      profileMismatch,
      tooMany,
      blocked,
      blocksDoneTask,
    ],
  },
  "tasks.purge": {
    ...attachmentWrite,
    422: [purgeRequiresDelete, purgeStoppedBySnapshot, invalidTask],
  },
  "tasks.depend": {
    ...scoped,
    409: [taskConflict],
    422: [invalidTask, profileMismatch, cycle, tooMany, blocked],
  },
  "tasks.undepend": {
    ...scoped,
    409: [taskConflict],
    422: [invalidTask, profileMismatch],
  },
  "tasks.batchDepend": scoped,
  "tasks.graph": target,
  "tasks.attach": { ...attachmentWrite, 422: [invalidTask] },
  "tasks.detach": attachmentWrite,
  "tasks.labelAttachment": attachmentWrite,
  "tasks.uploadAttachment": { ...attachmentWrite, 422: [invalidTask] },
  "tasks.attachmentImage": attachmentRead,
  "tasks.attachMany": attachmentBatch,
  "tasks.batchEdit": attachmentBatch,
  "tasks.importTasks": attachmentBatch,
  "reads.history": scoped,
  "reads.historyWithActors": scoped,
  "reads.projects": scoped,
  "reads.tags": scoped,
  "reads.catalog": {
    ...scoped,
    400: [...rawQuery, decoded, blankTag],
    422: [broadSearch],
  },
  "reads.view": { ...scoped, 400: [...rawQuery, decoded, blankTag] },
  "reads.quickAdd": { ...scoped, 422: [invalidTask] },
  "reads.profiles": {
    400: [...rawQuery, decoded],
    401: [unauthorized],
    500: [storage],
  },
  "reads.lookup": {
    400: [...rawQuery, decoded],
    401: [unauthorized],
    500: [storage],
  },
  "reads.deleteProfile": {
    400: [...rawQuery, decoded],
    401: [unauthorized],
    403: [forbidden],
    404: [profileNotFound],
    422: [profileDeleteRefused],
    500: [storage],
  },
  "changes.stream": scoped,
  "patches.stream": scoped,
  "diagnostics.read": { 400: [...rawQuery, decoded], ...owner },
  "diagnostics.authRejections": { 400: [...rawQuery, decoded], ...owner },
  "profiler.ingest": {
    400: [...rawQuery, decoded],
    ...owner,
    409: [recordingConflict],
    503: [serviceUnavailable],
  },
  "profiler.runs": {
    400: [...rawQuery, decoded],
    ...owner,
    503: [serviceUnavailable],
  },
  "profiler.show": {
    400: [...rawQuery, decoded],
    ...owner,
    404: [snapshotNotFound],
    409: [recordingConflict],
    503: [serviceUnavailable],
  },
  "profiler.export": {
    400: [...rawQuery, decoded, recordingBadRequest],
    ...owner,
    404: [snapshotNotFound],
    503: [serviceUnavailable],
  },
  "profiler.compare": {
    400: [...rawQuery, decoded, recordingBadRequest],
    ...owner,
    404: [snapshotNotFound],
    409: [recordingConflict],
    503: [serviceUnavailable],
  },
};
