import { dirname, isAbsolute, join, resolve } from "node:path";
import { Schema } from "effect";
import { matchesHttpOperation } from "./oracle-operation.ts";
import type { ScenarioStep } from "./scenario.ts";

export const attachmentScenario = "http-m61-attachments";
const tasks = ["profiles", "m61", "tasks"] as const;
const attachments = [...tasks, null, "attachments"] as const;
export const attachmentOperations = [
  ["attach", []],
  ["detach", ["detach"]],
  ["labelattachment", ["label"]],
  ["uploadattachment", ["upload"]],
] as const;

type Operation = (typeof attachmentOperations)[number][0];
type Single = readonly [Operation, number, string];
// The last field is the response that supplied this request's expected Version.
const singles: Readonly<Record<string, Single>> = {
  "attach-link": ["attach", 200, "create-a"],
  "attach-second-uri": ["attach", 200, "attach-link"],
  "attach-stale": ["attach", 409, "attach-link"],
  "attach-bad-input": ["attach", 400, "attach-second-uri"],
  label: ["labelattachment", 200, "attach-second-uri"],
  "clear-label": ["labelattachment", 200, "label"],
  "detach-missing": ["detach", 404, "clear-label"],
  "label-missing": ["labelattachment", 404, "clear-label"],
  "detach-missing-stale": ["detach", 409, "create-a"],
  "label-stale": ["labelattachment", 409, "create-a"],
  "upload-invalid": ["uploadattachment", 422, "create-a"],
  "upload-bad-base64": ["uploadattachment", 422, "clear-label"],
  upload: ["uploadattachment", 200, "clear-label"],
  "upload-stale": ["uploadattachment", 409, "clear-label"],
  "attach-read-only": ["attach", 403, "upload"],
  detach: ["detach", 200, "upload"],
  "attach-uri-edge": ["attach", 422, "detach"],
  "bad-credential-attach": ["attach", 401, "create-a"],
  "bad-credential-detach": ["detach", 401, "create-a"],
  "bad-credential-label": ["labelattachment", 401, "create-a"],
  "bad-credential-upload": ["uploadattachment", 401, "create-a"],
  "invalid-single-bad-credential": ["attach", 401, "create-a"],
};

function expects(
  step: ScenarioStep,
  path: string,
  value: string | number | boolean,
) {
  return step.expect.some(
    (e) => e.path === path && "value" in e && e.value === value,
  );
}

function request(
  step: ScenarioStep,
  method: string,
  route: readonly (string | null)[],
  status: number,
) {
  return (
    matchesHttpOperation(step, method, route) &&
    typeof step.input === "object" &&
    step.input !== null &&
    "kind" in step.input &&
    step.input.kind === "request" &&
    !step.bindings?.some((b) => b.inputPath === "/segments") &&
    expects(step, "/status", status)
  );
}

function taskIdFrom(step: ScenarioStep, create: string, path = "/segments/3") {
  return (
    step.bindings?.some(
      (b) => b.inputPath === path && b.step === create && b.path === "/body/id",
    ) === true
  );
}

function single(step: ScenarioStep) {
  const entry = singles[step.id];
  if (!entry) return undefined;
  const operation = attachmentOperations.find(([key]) => key === entry[0]);
  return operation &&
    request(step, "POST", [...attachments, ...operation[1]], entry[1]) &&
    taskIdFrom(step, "create-a")
    ? entry
    : undefined;
}

const batches: Readonly<Record<string, readonly [string, boolean, number]>> = {
  "batch-dry": ["m61", true, 7],
  batch: ["m61", false, 7],
  "batch-unchanged": ["m61", false, 1],
  "batch-empty": ["m61", false, 0],
  "missing-task-batch": ["m61", false, 1],
  "absent-empty": ["m61-absent", false, 0],
  "absent-empty-dry": ["m61-absent", true, 0],
};

const batchInput = Schema.decodeUnknownOption(
  Schema.Struct({
    json: Schema.Struct({
      dry_run: Schema.optionalKey(Schema.Boolean),
      items: Schema.Array(Schema.Json),
    }),
  }),
);

export function attachmentBatchClock(step: ScenarioStep, path: string) {
  const spec = batches[step.id];
  const input = batchInput(step.input);
  return (
    spec !== undefined &&
    path === "/body/generated_at" &&
    request(step, "POST", ["profiles", spec[0], "attachments", "batch"], 200) &&
    input._tag === "Some" &&
    (input.value.json.dry_run ?? false) === spec[1] &&
    input.value.json.items.length === spec[2] &&
    !step.bindings?.some(({ inputPath }) =>
      ["/json", "/json/dry_run", "/json/items"].includes(inputPath),
    ) &&
    expects(step, "/body/dry_run", spec[1]) &&
    step.expect.some(
      (e) =>
        e.path === "/body/items" &&
        "arrayLength" in e &&
        e.arrayLength === spec[2],
    )
  );
}

function createTask(step: ScenarioStep) {
  return (
    ["create-a", "create-b", "create-c"].includes(step.id) &&
    request(step, "POST", tasks, 200)
  );
}

export function attachmentVersionInput(
  source: ScenarioStep,
  target: ScenarioStep,
  row: string,
  path: string,
) {
  const operation = createTask(source) ? "create" : single(source)?.[0];
  if (
    !operation ||
    !expects(source, "/status", 200) ||
    row !== `http.task-version.tasks-${operation}.200.body`
  )
    return false;
  if (path === "/json/from_version") return single(target)?.[2] === source.id;
  const badCredential = target.id === "bad-credential-batch";
  if (
    !(badCredential || target.id === "batch" || target.id === "batch-dry") ||
    !request(
      target,
      "POST",
      ["profiles", "m61", "attachments", "batch"],
      badCredential ? 401 : 200,
    )
  )
    return false;
  const items = badCredential
    ? ([[0, "create-a"]] as const)
    : ([
        [0, "create-b"],
        [1, "create-c"],
        [2, "create-c"],
        [4, "create-b"],
      ] as const);
  return items.some(
    ([i, id]) =>
      source.id === id &&
      path === `/json/items/${i}/from_version` &&
      taskIdFrom(target, id, `/json/items/${i}/task_id`),
  );
}

const histories: Readonly<
  Record<
    string,
    {
      task: string;
      rejected: readonly number[];
      added: readonly (readonly [number, number])[];
    }
  >
> = {
  "history-a": {
    task: "create-a",
    rejected: [3, 4, 7, 8, 9, 10, 11, 12, 14, 16],
    added: [],
  },
  "history-b": {
    task: "create-b",
    rejected: [3, 4],
    added: [
      [1, 0],
      [2, 1],
    ],
  },
  "history-c": { task: "create-c", rejected: [1], added: [[2, 0]] },
};

type Capture = "instant" | "uuid" | "writer" | "managed";
type CaptureField = { path: string; kind: Capture; equal?: readonly string[] };
const updated = "/body/updated_at";
const attemptedAttachment =
  "/body/16/event/violations/0/received/after/attachments/2";

function historyFields(step: ScenarioStep): CaptureField[] {
  const record = histories[step.id];
  if (
    !record ||
    !request(step, "GET", [...tasks, null, "history"], 200) ||
    !taskIdFrom(step, record.task)
  )
    return [];
  const fields: CaptureField[] = [];
  for (const i of record.rejected) {
    const row = `/body/${i}`;
    if (
      !expects(step, row + "/event/kind", "TaskAttemptRejected") ||
      !expects(step, row + "/outcome", "rejected")
    )
      continue;
    const received = row + "/event/violations/0/received";
    const equal = [received + "/occurred_at"];
    if (step.id === "history-a" && i === 16) {
      equal.push(
        attemptedAttachment + "/added_at",
        received + "/after/updated_at",
      );
      fields.push({ path: attemptedAttachment + "/id", kind: "uuid" });
    }
    fields.push({ path: row + "/event/occurred_at", kind: "instant", equal });
  }
  for (const [i, index] of record.added) {
    const row = `/body/${i}`;
    if (
      !expects(step, row + "/event/kind", "AttachmentAdded") ||
      !expects(step, row + "/outcome", "committed")
    )
      continue;
    const item = `${row}/event/after/attachments/${index}`;
    const clockEqual = [item + "/added_at", row + "/event/after/updated_at"];
    const idEqual: string[] = [];
    if (
      step.id === "history-b" &&
      i === 1 &&
      expects(step, "/body/2/event/kind", "AttachmentAdded")
    ) {
      const next = "/body/2/event/";
      clockEqual.push(
        next + "before/attachments/0/added_at",
        next + "before/updated_at",
        next + "after/attachments/0/added_at",
      );
      idEqual.push(
        next + "before/attachments/0/id",
        next + "after/attachments/0/id",
      );
    }
    fields.push(
      { path: row + "/event/occurred_at", kind: "instant", equal: clockEqual },
      { path: item + "/id", kind: "uuid", equal: idEqual },
    );
  }
  return fields;
}

function fields(step: ScenarioStep): readonly CaptureField[] {
  if (createTask(step))
    return [
      { path: "/body/id", kind: "uuid" },
      { path: "/body/created_at", kind: "instant", equal: [updated] },
    ];
  if (
    step.id === "history-after-dry-b" &&
    request(step, "GET", [...tasks, null, "history"], 200) &&
    taskIdFrom(step, "create-b") &&
    expects(step, "/body/0/event/kind", "TaskCreated")
  )
    return [{ path: "/body/0/actor", kind: "writer" }];
  if (!single(step) || !expects(step, "/status", 200))
    return historyFields(step);
  if (step.id === "attach-link" || step.id === "attach-second-uri") {
    const base = `/body/attachments/${step.id === "attach-link" ? 0 : 1}`;
    return [
      { path: base + "/id", kind: "uuid" },
      { path: base + "/added_at", kind: "instant", equal: [updated] },
    ];
  }
  if (step.id === "upload")
    return [
      { path: "/body/attachments/2/id", kind: "uuid" },
      { path: "/body/attachments/2/added_at", kind: "instant" },
      { path: "/body/attachments/2/path", kind: "managed" },
      { path: updated, kind: "instant" },
    ];
  return [{ path: updated, kind: "instant" }];
}

export function attachmentCapture(step: ScenarioStep, path: string) {
  return fields(step).find((field) => field.path === path);
}

export type AttachmentCaptureContext = {
  readonly session: unknown;
  readonly observed: Schema.Json;
  readonly input: Schema.Json;
};

const pathSession = Schema.decodeUnknownOption(
  Schema.Struct({ database: Schema.String }),
);
const uploadInput = Schema.decodeUnknownOption(
  Schema.Struct({
    segments: Schema.Tuple([
      Schema.Literal("profiles"),
      Schema.Literal("m61"),
      Schema.Literal("tasks"),
      Schema.String.check(Schema.isUUID()),
      Schema.Literal("attachments"),
      Schema.Literal("upload"),
    ]),
    json: Schema.Struct({ mime_type: Schema.Literal("image/png") }),
  }),
);
const uploadedTask = Schema.decodeUnknownOption(
  Schema.Struct({
    body: Schema.Struct({
      attachments: Schema.Array(
        Schema.Struct({ id: Schema.String.check(Schema.isUUID()) }),
      ),
    }),
  }),
);
const writerSession = Schema.decodeUnknownOption(
  Schema.Struct({
    attachmentWriter: Schema.Struct({
      id: Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/u)),
      name: Schema.Literal("writer"),
      kind: Schema.Literal("token"),
      profile: Schema.Literal("m61"),
      scope: Schema.Literal("read-write"),
    }),
  }),
);

export function matchesAttachmentSetup(
  kind: "managed" | "writer",
  value: unknown,
  context?: AttachmentCaptureContext,
) {
  if (!context) return false;
  if (kind === "writer") {
    const session = writerSession(context.session);
    return (
      session._tag === "Some" && value === session.value.attachmentWriter.id
    );
  }
  const session = pathSession(context.session),
    input = uploadInput(context.input),
    task = uploadedTask(context.observed);
  if (
    session._tag === "None" ||
    !isAbsolute(session.value.database) ||
    input._tag === "None" ||
    task._tag === "None"
  )
    return false;
  const attachment = task.value.body.attachments[2];
  if (!attachment) return false;
  const segments = input.value.segments;
  const hex = (s: string) => Buffer.from(s, "utf8").toString("hex");
  return (
    value ===
    join(
      dirname(resolve(session.value.database)),
      "attachments",
      hex(segments[1]),
      hex(segments[3]),
      hex(attachment.id) + ".png",
    )
  );
}
