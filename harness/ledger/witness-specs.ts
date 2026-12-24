import { isDeepStrictEqual } from "node:util";
import { Schema } from "effect";
import { attachmentOperations } from "../src/oracle-attachments.ts";
import {
  adoptionBlockers,
  adoptionReport,
  capGraphRead,
  capHistory,
  capReport,
  importApply,
  importBlocker,
  mixedImport,
} from "../src/oracle-bulk.ts";
import {
  expectsTasks,
  expectsValue,
  m56ListRead,
} from "../src/oracle-m56-reads.ts";
import { matchesM63Step } from "../src/oracle-m63-steps.ts";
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
import { m63CliSpecs } from "./witness-specs-snapshots.ts";

type Witness = NonNullable<Scenario["differences"]>[number];
type Location = {
  readonly path: string;
  readonly appliesTo?: (step: ScenarioStep) => boolean;
  readonly candidate?: Witness["candidate"];
  readonly rewrite?: Witness["rewrite"];
};
export type WitnessSpec = {
  readonly appliesTo: (step: ScenarioStep) => boolean;
  readonly locations: readonly Location[];
  readonly droppedRoute?: {
    readonly method: string;
    readonly pathname: string;
  };
  /** A route only the rewrite serves: the candidate answers 404 with no operation. */
  readonly addedRoute?: {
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
  status: 0 | 2 | 4,
  path: string | readonly string[] = "/output/value/task",
  prefix: readonly string[] = [command],
) =>
  taskVersionSpec(
    (step) => {
      if (
        step.surface !== "cli" ||
        bindsSelector(
          step,
          ...prefix.map((_, index) => `/argv/${index}`),
          "/output",
        ) ||
        step.bindings?.some(({ inputPath }) => inputPath === "/argv")
      )
        return false;
      const input = cliJsonCommand(step.input);
      return (
        input._tag === "Some" &&
        prefix.every((word, index) => input.value.argv[index] === word)
      );
    },
    path,
    "/exitCode",
    status,
  );

// A JSON read of Tasks: exit 0, and only the indices its Scenario says exist.
const taskReadIndices = [0, 1, 2, 3, 4, 5, 6] as const;
const taskRead = (command: string, prefix: readonly string[]) =>
  versionCases(
    ...taskReadIndices.map((index) => {
      const spec = taskVersionCli(
        command,
        0,
        `/output/value/tasks/${index}`,
        prefix,
      );
      return {
        ...spec,
        appliesTo: (step: ScenarioStep) =>
          spec.appliesTo(step) &&
          expectsValue(step, "/exitCode", 0) &&
          expectsTasks(step, index + 1),
      };
    }),
  );

function versionCases(...cases: WitnessSpec[]): WitnessSpec {
  return {
    appliesTo: (step) => cases.some((spec) => spec.appliesTo(step)),
    taskVersions: cases.flatMap((spec) => spec.taskVersions ?? []),
    locations: cases.flatMap((spec) =>
      spec.locations.map((location) => ({
        ...location,
        appliesTo: spec.appliesTo,
      })),
    ),
  };
}

const advicePrefix =
  "This Task depends on 14 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer ";
const adviceLiterals = {
  candidate: {
    kind: "value",
    value: advicePrefix + "split under a few more parent Tasks.",
  },
  rewrite: {
    kind: "value",
    value:
      advicePrefix +
      "to add a few intermediate Tasks that each depend on part of this work.",
  },
} as const;

const cliLatest = "/output/value/details/latest";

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
  ...["move", "copy", "revert"].flatMap((operation) => {
    const route = [...taskDetail, operation];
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
    versionCases(
      taskVersionHttp("GET", [...taskDetail, "graph"], 200, [
        "/body/nodes/0/task",
        "/body/nodes/1/task",
        "/body/nodes/2/task",
      ]),
      taskVersionSpec(
        (step) =>
          step.id === "cap-apply-graph" &&
          capGraphRead(step) &&
          step.expect.some(
            (e) =>
              e.path === "/body/nodes" &&
              "arrayLength" in e &&
              e.arrayLength === 14,
          ),
        Array.from({ length: 11 }, (_, i) => `/body/nodes/${i + 3}/task`),
        "/status",
        200,
      ),
    ),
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
    versionCases(
      taskVersionSpec(mixedImport, importBlocker, "/status", 200),
      taskVersionSpec(adoptionReport, adoptionBlockers, "/status", 200),
    ),
  ],
  [
    "http.operation.tasks.importtasks",
    {
      appliesTo: importApply,
      locations: [
        {
          path: "/body/snapshot_id",
          candidate: missing,
          rewrite: { kind: "import-snapshot-id" },
        },
      ],
    },
  ],
  [
    "http.import.dependency-advice-wording",
    {
      appliesTo: (step) => capReport(step) || capHistory(step),
      locations: [
        ...[
          "/body/items/0/error/message",
          "/body/items/0/error/details/dependency_error/message",
        ].map((path) => ({ path, appliesTo: capReport, ...adviceLiterals })),
        {
          path: "/body/1/event/details/witness/message",
          appliesTo: capHistory,
          ...adviceLiterals,
        },
        {
          path: "/body/1/event/details/total",
          appliesTo: capHistory,
          candidate: { kind: "value", value: 372 },
          rewrite: { kind: "value", value: 406 },
        },
      ],
    },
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
    versionCases(
      taskVersionCli("list", 0, [
        "/output/value/tasks/0",
        "/output/value/tasks/1",
      ]),
      // M5-6 reads all seven Tasks, twice. Only those two steps reach 2 to 6.
      taskVersionSpec(
        m56ListRead,
        taskReadIndices.slice(2).map((index) => `/output/value/tasks/${index}`),
        "/exitCode",
        0,
      ),
    ),
  ],
  [
    "cli.task-version.review-daily.tasks.item",
    taskRead("review", ["review", "daily"]),
  ],
  [
    "cli.task-version.review-weekly.tasks.item",
    taskRead("review", ["review", "weekly"]),
  ],
  ["cli.task-version.export.tasks.item", taskRead("export", ["export"])],
  [
    "cli.task-error-version.edit.latest",
    taskVersionCli("edit", 4, "/output/value/details/latest"),
  ],
  [
    "cli.error.auth_required",
    {
      appliesTo: (step) => step.surface === "cli" && matchesM63Step(step),
      locations: [
        {
          path: "/output/value/message",
          appliesTo: (step) => step.id === "force-no-credential",
          candidate: {
            kind: "value",
            value:
              'No stored credential for credential Profile "m63-missing". Run todo login with --credential-profile.',
          },
          rewrite: {
            kind: "value",
            value:
              'No stored credential for credential Profile "m63-missing". Run todo login --profile m63-a --credential-profile m63-missing.',
          },
        },
        {
          path: "/output/value/message",
          appliesTo: (step) =>
            step.id === "force-read-only" || step.id === "revert-reader",
          candidate: { kind: "value", value: "invalid or expired session" },
          rewrite: {
            kind: "value",
            value:
              "invalid or expired session; run todo login --profile m63-a --credential-profile m63-reader",
          },
        },
      ],
    },
  ],
  ...m63CliSpecs,
  ["cli.task-version.revert.task", taskVersionCli("revert", 0)],
  // The Task a refused Revert, Move, Copy or Purge shows. A Purge shows it at
  // exit 4 (stale Version) and at exit 2 (a live Task, or no Version given).
  ...(
    [
      ["cli.task-error-version.revert.latest", "revert", [4]],
      ["cli.task-version.move.details.latest", "move", [4]],
      ["cli.task-version.copy.details.latest", "copy", [4]],
      ["cli.task-error-version.rm.latest", "rm", [4, 2]],
    ] as const
  ).map(([row, command, statuses]): [string, WitnessSpec] => [
    row,
    versionCases(
      ...statuses.map((status) => taskVersionCli(command, status, cliLatest)),
    ),
  ]),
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
    "http.tasks.purge",
    {
      appliesTo: (step) =>
        matchesHttpOperation(step, "POST", [
          "profiles",
          "m63-a",
          "tasks",
          "m63-absent-task",
          "purge",
        ]),
      addedRoute: {
        method: "POST",
        pathname: "/profiles/m63-a/tasks/m63-absent-task/purge",
      },
      locations: [
        { path: "/contentType", candidate: { kind: "value", value: null } },
        { path: "/body", candidate: { kind: "value", value: null } },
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
  // A row may place one pointer at several steps, each with its own literals.
  const places = spec.locations.filter(
    ({ path, appliesTo }) =>
      path === witness.path && (!appliesTo || appliesTo(step)),
  );
  if (places.length === 0 || !spec.appliesTo(step))
    return "witness is outside the Ledger operation or pointer";
  const fixed = places.some(
    ({ candidate, rewrite }) =>
      (!candidate || isDeepStrictEqual(candidate, witness.candidate)) &&
      (!rewrite || isDeepStrictEqual(rewrite, witness.rewrite)),
  );
  return fixed ? undefined : "witness differs from the Ledger's fixed literals";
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
  if (
    witness.row === "http.import.dependency-advice-wording" &&
    witness.path === "/body/1/event/details/total"
  ) {
    return [candidate, rewrite].every((run) => {
      const history = run.steps.find(({ id }) => id === witness.step);
      if (!history) return false;
      const detail = readPointer(
        history.observed,
        pointer("/body/1/event/details/witness"),
      );
      return (
        detail != null &&
        Buffer.byteLength(JSON.stringify(detail), "utf8") ===
          readPointer(history.observed, witness.path)
      );
    });
  }
  const spec = specs.get(witness.row);
  if (spec?.taskVersions) {
    const versions = spec.taskVersions.filter(
      (entry) =>
        witness.path === entry.entityVersion ||
        witness.path === entry.rowVersion ||
        witness.path === entry.version,
    );
    const left = candidate.steps.find(({ id }) => id === witness.step);
    const right = rewrite.steps.find(({ id }) => id === witness.step);
    if (!left || !right) return false;
    // Cases of one row may read the same pointer at different statuses; the
    // step's own status picks the one that applies.
    return versions.some((version) => {
      const previous = observedTaskVersion(left.observed, version, "candidate");
      return (
        previous !== undefined &&
        previous === observedTaskVersion(right.observed, version, "rewrite")
      );
    });
  }
  const route = spec?.droppedRoute ?? spec?.addedRoute;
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
  return spec?.addedRoute
    ? observed(candidate, false) && observed(rewrite, true)
    : observed(candidate, true) && observed(rewrite, false);
}
