import { isDeepStrictEqual } from "node:util";
import { Schema } from "effect";
import { attachmentOperations } from "../src/oracle-attachments.ts";
import { importBlocker, mixedImport } from "../src/oracle-bulk.ts";
import {
  bindsSelector,
  isResponseStep,
  matchesHttpOperation,
} from "../src/oracle-operation.ts";
import {
  matchesOccurrenceOperation,
  occurrenceVersions,
} from "../src/oracle-series.ts";
import type { Scenario, ScenarioStep } from "../src/scenario.ts";
import { JsonPointer, readPointer } from "../src/scenario-pointer.ts";
import type { ScenarioResult } from "../src/scenario-runner.ts";

type Witness = NonNullable<Scenario["differences"]>[number];
type Location = {
  readonly path: string;
  readonly candidate?: Witness["candidate"];
  readonly rewrite?: Witness["rewrite"];
};
type WitnessSpec = {
  readonly appliesTo: (step: ScenarioStep) => boolean;
  readonly locations: readonly Location[];
  readonly droppedRoute?: {
    readonly method: string;
    readonly pathname: string;
  };
  readonly taskVersions?: readonly TaskVersionSpec[];
};

type TaskVersionSpec = {
  readonly entityVersion: typeof JsonPointer.Type;
  readonly rowVersion: typeof JsonPointer.Type;
  readonly version: typeof JsonPointer.Type;
  readonly statusPath: typeof JsonPointer.Type;
  readonly status: number;
};

const pointer = Schema.decodeUnknownSync(JsonPointer);
const missing = { kind: "missing" } as const;

type TimingAuthority =
  | "verified-owner-session"
  | "token"
  | "denied"
  | "anonymous";
const timingMetric =
  /^(todo-(?:handler|auth|queue|domain|db|encode));dur=(\d+(?:\.\d{1,3})?)$/u;

// Raw wire review supplies the authority established for this request on each build.
export const serverTimingWitness = {
  ruling: "0009-profiler-first-class.md",
  path: pointer("/headers/server-timing"),
  accepts(authority: TimingAuthority, response: Pick<Response, "headers">) {
    const value = response.headers.get("server-timing");
    if (value === null) return true;
    if (authority !== "verified-owner-session") return false;
    const phases = new Set<string>();
    for (const entry of value.split(",")) {
      const [, phase, duration] = timingMetric.exec(entry.trim()) ?? [];
      if (!phase || phases.has(phase) || !Number.isFinite(Number(duration)))
        return false;
      phases.add(phase);
    }
    return phases.has("todo-handler");
  },
};

function taskVersionSpec(
  appliesTo: WitnessSpec["appliesTo"],
  roots: string | readonly string[],
  statusPath: "/status" | "/exitCode",
  status: number,
): WitnessSpec {
  const taskVersions = (typeof roots === "string" ? [roots] : roots).map(
    (task) => ({
      entityVersion: pointer(`${task}/entity_version`),
      rowVersion: pointer(`${task}/row_version`),
      version: pointer(`${task}/version`),
      statusPath: pointer(statusPath),
      status,
    }),
  );
  return {
    appliesTo,
    taskVersions,
    locations: taskVersions.flatMap(
      ({ entityVersion, rowVersion, version }): Location[] => [
        {
          path: entityVersion,
          candidate: { kind: "value", value: 1 },
          rewrite: missing,
        },
        { path: rowVersion, rewrite: missing },
        { path: version, candidate: missing },
      ],
    ),
  };
}

const taskList = ["profiles", null, "tasks"] as const;
const taskDetail = [...taskList, null] as const;
const taskVersionHttp = (
  method: string,
  path: readonly (string | null)[],
  status: 200 | 409,
  body: string | readonly string[] = "/body",
) =>
  taskVersionSpec(
    (step) => matchesHttpOperation(step, method, path),
    body,
    "/status",
    status,
  );

const cliJsonCommand = Schema.decodeUnknownOption(
  Schema.Struct({
    argv: Schema.Array(Schema.NullOr(Schema.String)),
    output: Schema.Literal("json"),
  }),
);
const taskVersionCli = (
  command: string,
  status: 0 | 4,
  path: string | readonly string[] = "/output/value/task",
) =>
  taskVersionSpec(
    (step) => {
      if (
        step.surface !== "cli" ||
        bindsSelector(step, "/argv/0", "/output") ||
        step.bindings?.some(({ inputPath }) => inputPath === "/argv")
      )
        return false;
      const input = cliJsonCommand(step.input);
      return input._tag === "Some" && input.value.argv[0] === command;
    },
    path,
    "/exitCode",
    status,
  );

const specs: ReadonlyMap<string, WitnessSpec> = new Map<string, WitnessSpec>([
  ...attachmentOperations.flatMap(([operation, suffix]) => {
    const route = [...taskDetail, "attachments", ...suffix];
    return [
      [
        `http.task-version.tasks-${operation}.200.body`,
        taskVersionHttp("POST", route, 200),
      ],
      [
        `http.task-version.tasks-${operation}.409.latest`,
        taskVersionHttp("POST", route, 409, "/body/latest"),
      ],
    ] satisfies [string, WitnessSpec][];
  }),
  ...occurrenceVersions.map(([operation, row, root]): [string, WitnessSpec] => [
    row,
    taskVersionSpec(
      (step) => matchesOccurrenceOperation(step, operation),
      root,
      "/status",
      200,
    ),
  ]),
  [
    "http.task-version.tasks-graph.200.nodes.item.task",
    taskVersionHttp("GET", [...taskDetail, "graph"], 200, [
      "/body/nodes/0/task",
      "/body/nodes/1/task",
      "/body/nodes/2/task",
    ]),
  ],
  [
    "http.task-version.tasks-depend.409.latest",
    taskVersionHttp(
      "POST",
      [...taskDetail, "dependencies"],
      409,
      "/body/latest",
    ),
  ],
  [
    "http.task-version.reads-catalog.200.tasks.item",
    taskVersionHttp("GET", ["profiles", null, "catalog"], 200, [
      "/body/tasks/0",
      "/body/tasks/1",
    ]),
  ],
  [
    "http.task-version.tasks-importtasks.200.items.item.error.details.dependency-error.details.blockers.item",
    taskVersionSpec(mixedImport, importBlocker, "/status", 200),
  ],
  [
    "http.task-version.reads-view.200.groups.item.tasks.item",
    taskVersionHttp("GET", ["profiles", null, "views", "today"], 200, [
      "/body/groups/0/tasks/0",
      "/body/groups/2/tasks/0",
    ]),
  ],
  [
    "http.task-version.tasks-create.200.body",
    taskVersionHttp("POST", taskList, 200),
  ],
  [
    "http.task-version.tasks-show.200.body",
    taskVersionHttp("GET", taskDetail, 200),
  ],
  [
    "http.task-version.tasks-edit.200.body",
    taskVersionHttp("PATCH", taskDetail, 200),
  ],
  [
    "http.task-version.tasks-edit.409.latest",
    taskVersionHttp("PATCH", taskDetail, 409, "/body/latest"),
  ],
  [
    "http.task-version.tasks-transition.200.body",
    taskVersionHttp("POST", [...taskDetail, "transition"], 200),
  ],
  [
    "http.task-version.tasks-delete.200.body",
    taskVersionHttp("DELETE", taskDetail, 200),
  ],
  [
    "http.task-version.tasks-delete.409.latest",
    taskVersionHttp("DELETE", taskDetail, 409, "/body/latest"),
  ],
  ...["add", "show", "edit", "done", "reopen", "cancel", "rm"].map(
    (command): [string, WitnessSpec] => [
      `cli.task-version.${command}.task`,
      taskVersionCli(command, 0),
    ],
  ),
  [
    "cli.task-version.list.tasks.item",
    taskVersionCli("list", 0, [
      "/output/value/tasks/0",
      "/output/value/tasks/1",
    ]),
  ],
  [
    "cli.task-error-version.edit.latest",
    taskVersionCli("edit", 4, "/output/value/details/latest"),
  ],
  [
    "http.health.contract-major",
    {
      appliesTo: (step) => matchesHttpOperation(step, "GET", ["health"]),
      locations: [
        {
          path: "/body/contract_major",
          candidate: { kind: "missing" },
          rewrite: { kind: "value", value: 1 },
        },
      ],
    },
  ],
  [
    "http.header.contract-major",
    {
      appliesTo: isResponseStep,
      locations: [
        {
          path: "/headers/x-todo-contract-major",
          candidate: { kind: "missing" },
          rewrite: { kind: "value", value: "1" },
        },
      ],
    },
  ],
  [
    "http.operation.local.nudge",
    {
      appliesTo: (step) =>
        matchesHttpOperation(step, "POST", ["local", "nudge"], true),
      droppedRoute: { method: "POST", pathname: "/local/nudge" },
      locations: [
        { path: "/status", rewrite: { kind: "value", value: 404 } },
        { path: "/contentType" },
        { path: "/body" },
      ],
    },
  ],
]);

export function witnessSpecProblem(step: ScenarioStep, witness: Witness) {
  const spec = specs.get(witness.row);
  if (!spec) return "row has no witness spec";
  const location = spec.locations.find(({ path }) => path === witness.path);
  if (!location || !spec.appliesTo(step))
    return "witness is outside the Ledger operation or pointer";
  if (
    (location.candidate &&
      !isDeepStrictEqual(location.candidate, witness.candidate)) ||
    (location.rewrite && !isDeepStrictEqual(location.rewrite, witness.rewrite))
  )
    return "witness differs from the Ledger's fixed literals";
  return undefined;
}

export function taskVersionSource(row: string, step: ScenarioStep) {
  const spec = specs.get(row);
  return spec?.appliesTo(step) && spec.taskVersions?.length === 1
    ? spec.taskVersions[0]
    : undefined;
}

export function observedTaskVersion(
  observation: typeof Schema.Json.Type,
  spec: TaskVersionSpec,
  role: "candidate" | "rewrite",
) {
  if (readPointer(observation, spec.statusPath) !== spec.status)
    return undefined;
  const entity = readPointer(observation, spec.entityVersion);
  const previous = readPointer(observation, spec.rowVersion);
  const current = readPointer(observation, spec.version);
  const value = role === "candidate" ? previous : current;
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value <= 0 ||
    (role === "candidate"
      ? entity !== 1 || current !== undefined
      : entity !== undefined || previous !== undefined)
  )
    return undefined;
  return value;
}

const isProbe = Schema.is(
  Schema.Struct({
    kind: Schema.Literal("http-probe"),
    method: Schema.String,
    pathname: Schema.String,
    declared: Schema.Boolean,
    status: Schema.Number,
  }),
);

export function witnessHasEvidence(
  witness: Witness,
  candidate: ScenarioResult,
  rewrite: ScenarioResult,
) {
  const spec = specs.get(witness.row);
  if (spec?.taskVersions) {
    const version = spec.taskVersions.find(
      (entry) =>
        witness.path === entry.entityVersion ||
        witness.path === entry.rowVersion ||
        witness.path === entry.version,
    );
    if (!version) return false;
    const left = candidate.steps.find(({ id }) => id === witness.step);
    const right = rewrite.steps.find(({ id }) => id === witness.step);
    if (!left || !right) return false;
    const previous = observedTaskVersion(left.observed, version, "candidate");
    return (
      previous !== undefined &&
      previous === observedTaskVersion(right.observed, version, "rewrite")
    );
  }
  const route = spec?.droppedRoute;
  if (!route) return true;
  const { method, pathname } = route;
  function observed(run: ScenarioResult, declared: boolean) {
    return run.evidence?.some(
      ({ step, raw }) =>
        step === witness.step &&
        isProbe(raw) &&
        raw.method === method &&
        raw.pathname === pathname &&
        raw.declared === declared &&
        (declared || raw.status === 404),
    );
  }
  return observed(candidate, true) && observed(rewrite, false);
}
