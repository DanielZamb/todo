import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Schema } from "effect";
import { bindsSelector, matchesHttpOperation } from "./oracle-operation.ts";
import type { ScenarioStep } from "./scenario.ts";
import type { BuildRole } from "./scenario-task-bindings.ts";

export const batchEditScenario = "http-m62-batch-edit";
export const importScenario = "http-m62-import";
export const importBlocker =
  "/body/items/6/error/details/dependency_error/details/blockers/0";
const depError = "/body/items/6/error/details/dependency_error";
const createdAt = "/body/created_at";
const updatedAt = "/body/updated_at";
const reportClock = "/body/generated_at";
const profileClock = "/body/profiles/0/created_at";
const taskCreateVersion = "http.task-version.tasks-create.200.body";
const initialQuery = { now: "2026-11-21T15:00:00.000Z", time_zone: "UTC" };

export function isBulkScenario(id: string | undefined) {
  return id === batchEditScenario || id === importScenario;
}

const createInputs: Readonly<
  Record<string, { title: string; external_id?: string; priority?: string }>
> = {
  "add-accepted": { title: "Accepted" },
  "add-stale": { title: "Stale" },
  "add-before": { title: "Before", external_id: "existing" },
  "add-stable": { title: "Stable", external_id: "stable" },
  "add-adopt-me": { title: "Adopt me" },
  "add-cancel-me": { title: "Cancel me", external_id: "closing" },
  "add-stale-close": { title: "Stale close", external_id: "stale-close" },
  "collision-target": { title: "collision-target" },
  "distinct-first": { title: "distinct-first", priority: "P1" },
  "distinct-second": { title: "distinct-second" },
  "cap-target": { title: "cap-target" },
  ...Object.fromEntries(
    Array.from({ length: 14 }, (_, i) => {
      const name = `cap-b${i + 1}`;
      return [name, { title: name, external_id: name }];
    }),
  ),
};

function obj(value: Schema.Json | undefined): Schema.JsonObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Schema.JsonObject)
    : undefined;
}

function expects(step: ScenarioStep, path: string, value: Schema.Json) {
  return step.expect.some(
    (e) => e.path === path && "value" in e && e.value === value,
  );
}

function bound(
  step: ScenarioStep,
  destination: string,
  producer: string,
  path = "/body/id",
) {
  return (
    step.bindings?.some(
      (b) =>
        b.inputPath === destination && b.step === producer && b.path === path,
    ) === true
  );
}

function request(
  step: ScenarioStep,
  method: string,
  route: readonly (string | null)[],
  bearer: string,
) {
  const input = obj(step.input);
  return (
    input?.kind === "request" &&
    input.bearer === bearer &&
    !step.bindings?.some(
      (b) => b.inputPath === "/segments" || b.inputPath === "/bearer",
    ) &&
    matchesHttpOperation(step, method, route) &&
    expects(step, "/status", 200)
  );
}

function create(scenario: string, step: ScenarioStep) {
  const expected = createInputs[step.id];
  const batch = step.id === "add-accepted" || step.id === "add-stale";
  return (
    expected !== undefined &&
    batch === (scenario === batchEditScenario) &&
    request(step, "POST", ["profiles", "default", "tasks"], "writer") &&
    !step.bindings?.length &&
    isDeepStrictEqual(obj(step.input)?.json, expected)
  );
}

// Import's intervening Edit uses the ordinary batch endpoint.
const reports: Readonly<Record<string, readonly [string, boolean, number]>> = {
  "make-stale": ["batch-edit", false, 1],
  preview: ["batch-edit", true, 3],
  apply: ["batch-edit", false, 3],
  "absent-preview": ["import", true, 0],
  "adopt-without-version": ["import", true, 1],
  "mixed-preview": ["import", true, 7],
  "mixed-apply": ["import", false, 7],
  "close-preview-closing": ["import", true, 6],
  "close-preview-stale-close": ["import", true, 6],
  "intervening-edit": ["batch-edit", false, 1],
  "close-reviewed-apply": ["import", false, 5],
  "collision-preview": ["import", true, 3],
  "collision-apply": ["import", false, 3],
  "distinct-preview": ["import", true, 3],
  "distinct-apply": ["import", false, 3],
  "cap-preview": ["import", true, 2],
  "cap-apply": ["import", false, 2],
};

function matchesReport(scenario: string, step: ScenarioStep) {
  const spec = reports[step.id];
  if (!spec) return false;
  const [route, dry, length] = spec;
  const batch = route === "batch-edit" && step.id !== "intervening-edit";
  if (batch !== (scenario === batchEditScenario)) return false;
  const absent = step.id === "absent-preview";
  const payload = obj(obj(step.input)?.json);
  return (
    request(
      step,
      "POST",
      ["profiles", absent ? "never-present" : "default", route],
      absent ? "owner" : "writer",
    ) &&
    (payload?.dry_run ?? false) === dry &&
    Array.isArray(payload?.items) &&
    payload.items.length === length &&
    !step.bindings?.some(({ inputPath }) =>
      ["/json", "/json/items", "/json/dry_run", "/json/close_missing"].includes(
        inputPath,
      ),
    ) &&
    expects(step, "/body/dry_run", dry)
  );
}

export function mixedImport(step: ScenarioStep) {
  const payload = obj(obj(step.input)?.json);
  if (
    (step.id !== "mixed-preview" && step.id !== "mixed-apply") ||
    !matchesReport(importScenario, step) ||
    payload?.close_missing !== true ||
    !Array.isArray(payload.items)
  )
    return false;
  const atomic = obj(payload.items[6]);
  return (
    obj(payload.items[4])?.external_id === "prerequisite" &&
    atomic?.external_id === "atomic" &&
    atomic.priority === "P1" &&
    isDeepStrictEqual(atomic.depends_on, ["prerequisite"]) &&
    expects(step, "/body/items/6/outcome", "rejected")
  );
}

export function adoptionReport(step: ScenarioStep) {
  if (
    !/^(?:collision|distinct)-(?:preview|apply)$/.test(step.id) ||
    !matchesReport(importScenario, step)
  )
    return false;
  const group = step.id.startsWith("collision") ? "collision" : "control";
  const tasks =
    group === "collision"
      ? ["collision-target", "collision-target"]
      : ["distinct-first", "distinct-second"];
  const items = obj(obj(step.input)?.json)?.items;
  return (
    Array.isArray(items) &&
    tasks.every((id, i) => bound(step, `/json/items/${i}/task_id`, id)) &&
    isDeepStrictEqual(obj(items[2])?.depends_on, [
      group + "-alpha",
      group + "-beta",
    ]) &&
    expects(step, "/body/items/2/outcome", "rejected")
  );
}

export function capReport(step: ScenarioStep) {
  return (
    (step.id === "cap-preview" || step.id === "cap-apply") &&
    matchesReport(importScenario, step) &&
    bound(step, "/json/items/0/task_id", "cap-target") &&
    bound(step, "/json/items/1/task_id", "cap-target") &&
    expects(
      step,
      "/body/items/0/error/details/dependency_error/details/count",
      14,
    ) &&
    expects(
      step,
      "/body/items/0/error/details/dependency_error/details/limit",
      13,
    )
  );
}

export function capHistory(step: ScenarioStep) {
  return (
    step.id === "cap-apply-history" &&
    request(
      step,
      "GET",
      ["profiles", "default", "tasks", null, "history"],
      "writer",
    ) &&
    bound(step, "/segments/3", "cap-target")
  );
}

export function capGraphRead(step: ScenarioStep) {
  return (
    (step.id === "cap-preview-graph" || step.id === "cap-apply-graph") &&
    bound(step, "/segments/3", "cap-target") &&
    request(
      step,
      "GET",
      ["profiles", "default", "tasks", null, "graph"],
      "writer",
    )
  );
}

const adoptionError = "/body/items/2/error/details/dependency_error";
const capError = "/body/items/0/error/details/dependency_error";
export const adoptionBlockers = [0, 1].map(
  (i) => `${adoptionError}/details/blockers/${i}`,
);

export function bulkReceiptClock(
  scenario: string,
  step: ScenarioStep,
  path: string,
) {
  if (scenario === importScenario) {
    if (path === adoptionError + "/generated_at" && adoptionReport(step))
      return true;
    if (
      path === capError + "/generated_at" &&
      step.id === "cap-preview" &&
      capReport(step)
    )
      return true;
    if (path === reportClock && capGraphRead(step)) return true;
  }
  return (
    path === reportClock &&
    matchesReport(scenario, step) &&
    (scenario === importScenario || step.id === "make-stale")
  );
}

type Capture = {
  readonly path: string;
  readonly kind: "instant" | "uuid" | "writer" | "stamp";
  readonly equal?: readonly string[];
};
const taskCreated: Capture = {
  path: createdAt,
  kind: "instant",
  equal: [updatedAt],
};
const publicWriter: Capture = { path: "/body/0/actor", kind: "writer" };
const taskEdited: Capture = { path: updatedAt, kind: "instant" };
const eventClock = (index: number, rejected: boolean): Capture => ({
  path: `/body/${index}/event/occurred_at`,
  kind: "instant",
  equal: [
    `/body/${index}/event/${rejected ? "violations/0/received/occurred_at" : "after/updated_at"}`,
  ],
});
const reads: Readonly<Record<string, readonly [string, readonly Capture[]]>> = {
  "preview-accepted-history": ["add-accepted", [publicWriter]],
  "apply-stale-history": ["add-stale", [eventClock(2, true)]],
  "apply-accepted-show": ["add-accepted", [taskEdited]],
  "collision-apply-show": ["collision-target", [taskEdited]],
  "collision-apply-history": ["collision-target", [eventClock(2, true)]],
  "distinct-apply-first-show": ["distinct-first", [taskEdited]],
  "distinct-apply-second-show": ["distinct-second", [taskEdited]],
  "cap-apply-show": ["cap-target", [taskEdited]],
  "after-preview-update-history": ["add-before", [publicWriter]],
  "child-show": [
    "mixed-apply",
    [
      {
        path: createdAt,
        kind: "instant",
        equal: [updatedAt, "/body/attachments/0/added_at"],
      },
      { path: "/body/attachments/0/id", kind: "uuid" },
    ],
  ],
  "apply-update": ["add-before", [taskEdited]],
  "apply-adopt-history": ["add-adopt-me", [eventClock(1, false)]],
  "close-accepted-history": ["add-cancel-me", [eventClock(1, false)]],
  "close-conflict-history": [
    "add-stale-close",
    [
      eventClock(1, false),
      eventClock(2, true),
      {
        path: "/body/2/event/violations/0/received/next_task_id",
        kind: "uuid",
      },
      {
        path: "/body/2/event/violations/0/received/next_occurrence_id",
        kind: "uuid",
      },
    ],
  ],
};

function fields(scenario: string, step: ScenarioStep): readonly Capture[] {
  const batch = scenario === batchEditScenario;
  if (create(scenario, step))
    return [{ path: "/body/id", kind: "uuid" }, taskCreated];
  if (!batch && adoptionReport(step))
    return [{ path: adoptionError + "/details/task_id", kind: "uuid" }];
  if (!batch && step.id === "cap-apply" && capReport(step))
    return [{ path: capError + "/generated_at", kind: "instant" }];
  if (!batch && capHistory(step))
    return [
      eventClock(1, true),
      eventClock(2, false),
      ...Array.from({ length: 12 }, (_, i) => ({
        path: `/body/${i + 3}/event/occurred_at`,
        kind: "instant" as const,
      })),
    ];
  if (step.id === "before-cut") {
    const query = batch
      ? initialQuery
      : { ...initialQuery, view: "overdue", tasks: "matching" };
    if (
      !request(step, "GET", ["profiles", "default", "catalog"], "writer") ||
      step.bindings?.length ||
      !isDeepStrictEqual(obj(step.input)?.query, query)
    )
      return [];
    const fields: Capture[] = [
      { path: "/body/stamp", kind: "stamp" },
      {
        path: profileClock,
        kind: "instant",
        equal: ["/body/profiles/0/updated_at"],
      },
    ];
    if (batch)
      fields.push({ path: "/body/tasks/1/updated_at", kind: "instant" });
    return fields;
  }
  if (
    batch &&
    (step.id === "preview" || step.id === "apply") &&
    matchesReport(scenario, step)
  )
    return [
      {
        path: reportClock,
        kind: "instant",
        equal: [
          "/body/items/1/error/generated_at",
          "/body/items/2/error/generated_at",
        ],
      },
    ];
  if (!batch && mixedImport(step)) {
    const fields: Capture[] = [
      {
        path: `${depError}/generated_at`,
        kind: "instant",
        equal: [`${importBlocker}/created_at`, `${importBlocker}/updated_at`],
      },
      { path: `${depError}/details/task_id`, kind: "uuid" },
    ];
    if (step.id === "mixed-preview")
      fields.push({ path: `${importBlocker}/id`, kind: "uuid" });
    else
      fields.push(
        { path: "/body/items/0/task_id", kind: "uuid" },
        {
          path: "/body/items/4/task_id",
          kind: "uuid",
          equal: [`${importBlocker}/id`],
        },
      );
    return fields;
  }
  const read = reads[step.id];
  if (!read) return [];
  const [producer, captures] = read;
  const fromBatch = producer === "add-accepted" || producer === "add-stale";
  const route = [
    "profiles",
    "default",
    "tasks",
    null,
    ...(step.id.endsWith("-history") ? ["history"] : []),
  ];
  return batch === fromBatch &&
    request(step, "GET", route, "writer") &&
    bound(
      step,
      "/segments/3",
      producer,
      producer === "mixed-apply" ? "/body/items/0/task_id" : "/body/id",
    )
    ? captures
    : [];
}

export function bulkCapture(
  scenario: string,
  step: ScenarioStep,
  path: string,
) {
  return fields(scenario, step).find((field) => field.path === path);
}

const setup = Schema.decodeUnknownOption(
  Schema.Struct({
    storeUserVersion: Schema.Literals([7, 8]),
    bulkWriter: Schema.Struct({
      id: Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/u)),
      kind: Schema.Literal("token"),
      scope: Schema.Literal("read-write"),
      profile: Schema.Literal("default"),
      name: Schema.String,
    }),
  }),
);
const profileTuples = Schema.decodeUnknownOption(
  Schema.Struct({
    body: Schema.Struct({
      profiles: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          name: Schema.String,
          created_at: Schema.String,
          updated_at: Schema.String,
        }),
      ),
    }),
  }),
);

export function matchesBulkSetup(
  scenario: string,
  kind: "stamp" | "writer",
  value: unknown,
  role: BuildRole | undefined,
  context?: { readonly session: unknown; readonly observed: Schema.Json },
) {
  if (!context) return false;
  const session = setup(context.session);
  if (
    session._tag === "None" ||
    (role === "candidate" && session.value.storeUserVersion !== 7) ||
    (role === "rewrite" && session.value.storeUserVersion !== 8)
  )
    return false;
  const writer = session.value.bulkWriter;
  if (
    writer.name !==
    (scenario === batchEditScenario ? "batch-read-write" : "import-read-write")
  )
    return false;
  if (kind === "writer") return value === writer.id;
  const view = profileTuples(context.observed);
  if (view._tag === "None") return false;
  const tuples = view.value.body.profiles.map((p) => [
    p.id,
    p.name,
    p.created_at,
    p.updated_at,
  ]);
  return (
    value ===
    createHash("sha256")
      .update(JSON.stringify([session.value.storeUserVersion, tuples]))
      .digest("hex")
  );
}

export function bulkVersionInput(
  scenario: string,
  source: ScenarioStep,
  target: ScenarioStep,
  row: string,
  inputPath: string,
) {
  const match = /^\/json\/items\/(0|[1-9]\d*)\/from_version$/u.exec(inputPath);
  if (
    row !== taskCreateVersion ||
    !match ||
    !create(scenario, source) ||
    bindsSelector(target, "/method", "/segments") ||
    obj(target.input)?.kind !== "request"
  )
    return false;
  const profile = target.id.startsWith("absent-") ? "never-present" : "default";
  const endpoint =
    scenario === batchEditScenario || target.id === "intervening-edit"
      ? "batch-edit"
      : "import";
  if (!matchesHttpOperation(target, "POST", ["profiles", profile, endpoint]))
    return false;
  const index = match[1];
  if (bound(target, `/json/items/${index}/task_id`, source.id)) return true;
  const items = obj(obj(target.input)?.json)?.items;
  return (
    endpoint === "import" &&
    source.id === "add-before" &&
    index === "1" &&
    Array.isArray(items) &&
    obj(items[1])?.external_id === "existing" &&
    !bindsSelector(target, "/json/items/1/external_id")
  );
}
