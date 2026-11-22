import { isDeepStrictEqual } from "node:util";
import { Schema } from "effect";
import {
  type AttachmentCaptureContext,
  attachmentBatchClock,
  attachmentCapture,
  attachmentScenario,
  matchesAttachmentSetup,
} from "./oracle-attachments.ts";
import {
  bulkCapture,
  bulkReceiptClock,
  isBulkScenario,
  matchesBulkSetup,
} from "./oracle-bulk.ts";
import { matchesCatalogStamp } from "./oracle-catalog.ts";
import {
  m56Accepts,
  m56Capture,
  m56Equality,
  m56Normalization,
  m56Scenario,
} from "./oracle-m56.ts";
import {
  isM63Scenario,
  m63Accepts,
  m63Capture,
  m63Equality,
  m63Normalization,
} from "./oracle-m63.ts";
import { isM66Scenario, m66Normalization } from "./oracle-m66.ts";
import { bindsSelector, matchesHttpOperation } from "./oracle-operation.ts";
import { quickAddReceiptExit } from "./oracle-quick-add.ts";
import {
  matchesSetRecurrenceStep,
  setRecurrenceCaptureType,
  setRecurrenceEquality,
  setRecurrenceScenario,
} from "./oracle-recurrence-cli.ts";
import { isOccurrenceStep, occurrenceScenario } from "./oracle-series.ts";
import type { ScenarioStep } from "./scenario.ts";
import type { BuildRole } from "./scenario-task-bindings.ts";

const utcInstant = Schema.String.check(
  Schema.isPattern(
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/u,
  ),
  Schema.makeFilter((value) => {
    const date = value.slice(0, 10);
    const millis = Date.parse(date);
    return (
      Number.isFinite(millis) &&
      new Date(millis).toISOString().slice(0, 10) === date
    );
  }),
);
const receiptClocks = {
  init: "The CLI reads the wall clock for each init receipt. No earlier operation returns that receipt's timestamp.",
  add: "The CLI reads the clock when printing the Add receipt, after the Task's creation time has been assigned.",
  list: "Each List samples the CLI clock when it renders its reply. Its Tasks keep the timestamps from their earlier writes.",
  edit: "The CLI reads the clock when printing the Edit receipt, after the Task's updated time has been assigned.",
  conflict:
    "The CLI reads the clock when printing the rejected Edit. The latest Task carries its earlier update time.",
  done: "The CLI reads the clock when printing the Done receipt, after the Task's completion time has been assigned.",
  quickAddRefused:
    "The CLI samples an independent clock when it renders the Quick add refusal.",
};

const readInit = Schema.decodeUnknownOption(
  Schema.Struct({
    output: Schema.Literal("json"),
    argv: Schema.Tuple([
      Schema.Literal("init"),
      Schema.Literal("--profile"),
      Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/u)),
      Schema.Literal("--password-stdin"),
      Schema.Literal("--format"),
      Schema.Literal("json"),
    ]),
  }),
);

const title = Schema.String.check(Schema.isPattern(/^[^-\s].*$/su));
const profile = Schema.NonEmptyString;
const taskArg = Schema.NullOr(Schema.NonEmptyString);
const expected = [
  Schema.Literal("--expected-version"),
  Schema.String.check(Schema.isPattern(/^[1-9]\d*$/u)),
] as const;
const format = [
  Schema.Literal("--profile"),
  profile,
  Schema.Literal("--format"),
  Schema.Literal("json"),
] as const;
const taskReceipt = Schema.decodeUnknownOption(
  Schema.Struct({
    output: Schema.Literal("json"),
    argv: Schema.Union([
      Schema.Tuple([Schema.Literal("add"), title, ...format]),
      Schema.Tuple([
        Schema.Literal("edit"),
        taskArg,
        Schema.Literal("--title"),
        title,
        ...expected,
        ...format,
      ]),
      Schema.Tuple([Schema.Literal("done"), taskArg, ...expected, ...format]),
    ]),
  }),
);

const tagFlag = [Schema.Literal("--tag"), title] as const;
const projectFlag = [Schema.Literal("--project"), title] as const;
const textFlag = [Schema.Literal("--text"), title] as const;
const dueFlag = [
  Schema.Literal("--due"),
  Schema.Literal("2026-11-21"),
] as const;
const priorityFlag = [
  Schema.Literal("--priority"),
  Schema.Literals(["P1", "P4"]),
] as const;
const searchReceipt = Schema.decodeUnknownOption(
  Schema.Struct({
    output: Schema.Literal("json"),
    argv: Schema.Union([
      Schema.Tuple([
        Schema.Literal("add"),
        title,
        ...priorityFlag,
        ...tagFlag,
        ...format,
      ]),
      Schema.Tuple([
        Schema.Literal("add"),
        title,
        Schema.Literal("--desc"),
        title,
        ...priorityFlag,
        ...tagFlag,
        ...projectFlag,
        ...dueFlag,
        ...format,
      ]),
      Schema.Tuple([Schema.Literal("list"), ...textFlag, ...format]),
      Schema.Tuple([
        Schema.Literal("list"),
        ...projectFlag,
        Schema.Literal("--tag"),
        Schema.Literal(" OPS "),
        ...dueFlag,
        ...textFlag,
        ...format,
      ]),
    ]),
  }),
);

function cliTaskReceipt(step: ScenarioStep, scenarioId?: string) {
  if (
    step.surface !== "cli" ||
    step.bindings?.some(({ inputPath }) => inputPath !== "/argv/1")
  )
    return undefined;
  const input = taskReceipt(step.input);
  if (input._tag !== "Some") {
    if (scenarioId === "cli-m53-quick-add" && !step.bindings?.length) {
      const exitCode = quickAddReceiptExit(step);
      if (exitCode === 0 && expectsValue(step, "/exitCode", 0)) return "add";
      if (
        exitCode === 2 &&
        expectsValue(step, "/exitCode", 2) &&
        expectsValue(step, "/output/value/code", "invalid_args")
      )
        return "quickAddRefused";
    }
    if (
      scenarioId === "m52-cli-legacy-search" &&
      !step.bindings?.length &&
      expectsValue(step, "/exitCode", 0)
    ) {
      const search = searchReceipt(step.input);
      if (search._tag === "Some") return search.value.argv[0];
    }
    return undefined;
  }
  const [command] = input.value.argv;
  if (command === "add" && step.bindings?.length) return undefined;
  if (expectsValue(step, "/exitCode", 0)) return command;
  if (
    command === "edit" &&
    expectsValue(step, "/exitCode", 4) &&
    expectsValue(step, "/output/value/code", "occ_conflict")
  )
    return "conflict";
  return undefined;
}

const dependencyRoutes = {
  depend: ["POST", ["profiles", null, "tasks", null, "dependencies"]],
  undepend: [
    "POST",
    ["profiles", null, "tasks", null, "dependencies", "remove"],
  ],
  graph: ["GET", ["profiles", null, "tasks", null, "graph"]],
  batch: ["POST", ["profiles", null, "dependencies", "batch"]],
} as const;

const responseClock = "/body/generated_at";
const reportItem = (index: number, member: "result" | "error") =>
  `/body/results/${index}/${member}/generated_at`;
const batch0 = reportItem(0, "result");
const batch1 = reportItem(1, "result");
const batch2 = reportItem(2, "error");
const batch4 = reportItem(4, "error");
const batch5 = reportItem(5, "result");
const positionSeq = "/body/operation_position/seq";
const resultSeq = "/body/seq";

type DependencyFields = {
  operation: keyof typeof dependencyRoutes;
  status: number;
  branch: readonly [string, boolean | string];
  normalized?: readonly string[];
  captured?: readonly string[];
  sameClock?: string;
  seqOffsets?: Readonly<Record<string, number>>;
  itemClocks?: Readonly<Record<string, readonly [string, string]>>;
};

const mixedItems = {
  [batch0]: ["/body/results/0/result/outcome", "added"],
  [batch1]: ["/body/results/1/result/outcome", "unchanged"],
  [batch2]: ["/body/results/2/error/code", "dependency_cycle"],
  [reportItem(3, "error")]: ["/body/results/3/error/code", "occ_conflict"],
  [batch4]: ["/body/results/4/error/code", "dependency_profile_mismatch"],
  [batch5]: ["/body/results/5/result/outcome", "added"],
} as const;
const absentItem = reportItem(0, "error");
const absentItems = {
  [absentItem]: ["/body/results/0/error/code", "runtime"],
} as const;
const mixedSeq = {
  "/body/results/0/result/seq": 3,
  "/body/results/5/result/seq": 7,
};
const singleSeq = (offset: number) => ({
  [positionSeq]: offset,
  [resultSeq]: offset,
});

function graphRead(shape: string): DependencyFields {
  return {
    operation: "graph",
    status: 200,
    branch: ["/body/shape", shape],
    normalized: [responseClock],
  };
}
function edgeWrite(
  operation: "depend" | "undepend",
  outcome: string,
): DependencyFields {
  return { operation, status: 200, branch: ["/body/outcome", outcome] };
}
function refusedEdge(
  operation: "depend" | "undepend",
  code: string,
): DependencyFields {
  return {
    operation,
    status: 422,
    branch: ["/body/code", code],
    normalized: [responseClock],
  };
}
function batchReport(preview: boolean): DependencyFields {
  return {
    operation: "batch",
    status: 200,
    branch: ["/body/dry_run", preview],
  };
}

// A receipt clock reused by a later Task or an error in its own reply is a
// capture. Independent per-item commands can share a millisecond by chance.
const dependencySteps: Readonly<Record<string, DependencyFields>> = {
  "single-graph": graphRead("single"),
  added: {
    ...edgeWrite("depend", "added"),
    captured: [responseClock, positionSeq],
  },
  "stale-noop": {
    ...edgeWrite("depend", "unchanged"),
    normalized: [responseClock],
  },
  "chain-graph": graphRead("chain"),
  "cycle-current": refusedEdge("depend", "dependency_cycle"),
  preview: {
    ...batchReport(true),
    captured: [responseClock],
    normalized: [batch0, batch1, batch2, batch4, batch5],
    sameClock: reportItem(3, "error"),
    itemClocks: mixedItems,
    seqOffsets: mixedSeq,
  },
  "after-preview": graphRead("chain"),
  "mixed-batch": {
    ...batchReport(false),
    captured: [responseClock, batch0, batch5],
    normalized: [batch1, batch2, batch4],
    sameClock: reportItem(3, "error"),
    itemClocks: mixedItems,
    seqOffsets: { ...mixedSeq, [positionSeq]: 7 },
  },
  "dag-graph": graphRead("dag"),
  "remove-redundant": {
    ...edgeWrite("undepend", "removed"),
    normalized: [responseClock],
    seqOffsets: singleSeq(8),
  },
  "add-redundant": {
    ...edgeWrite("depend", "added"),
    captured: [responseClock],
    seqOffsets: singleSeq(9),
  },
  removed: {
    ...edgeWrite("undepend", "removed"),
    captured: [responseClock],
    seqOffsets: singleSeq(10),
  },
  "tree-graph": graphRead("tree"),
  "remove-noop": {
    ...edgeWrite("undepend", "unchanged"),
    normalized: [responseClock],
  },
  "all-unchanged-batch": {
    ...batchReport(false),
    normalized: [responseClock, batch0],
    itemClocks: { [batch0]: ["/body/results/0/result/outcome", "unchanged"] },
  },
  "missing-blocker-add": refusedEdge("depend", "dependency_profile_mismatch"),
  "missing-blocker-remove": refusedEdge(
    "undepend",
    "dependency_profile_mismatch",
  ),
  "unknown-profile-batch": {
    ...batchReport(false),
    captured: [responseClock],
    sameClock: absentItem,
    itemClocks: absentItems,
  },
  "unknown-profile-preview": {
    ...batchReport(true),
    captured: [responseClock],
    sameClock: absentItem,
    itemClocks: absentItems,
  },
};

function dependencyFields(
  scenarioId: string | undefined,
  step: ScenarioStep,
  path: string,
) {
  if (
    scenarioId !== "http-m55-dependencies" ||
    !Object.hasOwn(dependencySteps, step.id)
  )
    return undefined;
  const spec = dependencySteps[step.id];
  if (!spec) return undefined;
  const [method, segments] = dependencyRoutes[spec.operation];
  const item = spec.itemClocks?.[path];
  if (
    !matchesHttpOperation(step, method, segments) ||
    !expectsValue(step, "/status", spec.status) ||
    !expectsValue(step, ...spec.branch) ||
    (item && !expectsValue(step, ...item))
  )
    return undefined;
  return spec;
}

const dependencyClockReason = {
  graph:
    "The graph reader takes a fresh UTC clock for each report after reading its component. No earlier output exposes that read time.",
  depend:
    "The Dependency command takes its own UTC clock for this response. No event or later Task in this Scenario reuses the instant.",
  undepend:
    "The Dependency removal takes its own UTC clock for this response. No event or later Task in this Scenario reuses the instant.",
  batch:
    "The batch receipt samples its own UTC clock. No other observation in this Scenario exposes this receipt time.",
};

export function registeredNormalization(
  step: ScenarioStep,
  path: string,
  scenarioId?: string,
) {
  if (scenarioId && isBulkScenario(scenarioId))
    return bulkReceiptClock(scenarioId, step, path)
      ? {
          valueType: "RFC 3339 UTC instant",
          accepts: instant,
          reason:
            "This bulk report takes an independent UTC clock with no consumer in a later response.",
        }
      : undefined;
  if (scenarioId === attachmentScenario)
    return attachmentBatchClock(step, path)
      ? {
          valueType: "RFC 3339 UTC instant",
          accepts: instant,
          reason:
            "The Attachment batch samples this UTC clock for its receipt. Later observations expose the individual writes.",
        }
      : undefined;
  if (scenarioId === m56Scenario) {
    const reason = m56Normalization(step, path);
    return reason
      ? { valueType: "RFC 3339 UTC instant", accepts: instant, reason }
      : undefined;
  }
  if (isM63Scenario(scenarioId)) {
    const rule = m63Normalization(step, path);
    return (
      rule && {
        valueType: rule.valueType,
        reason: rule.reason,
        accepts: (value: unknown) => m63Accepts(rule.kind, value),
      }
    );
  }
  if (isM66Scenario(scenarioId)) {
    const reason = m66Normalization(step, path);
    return reason
      ? { valueType: "RFC 3339 UTC instant", accepts: instant, reason }
      : undefined;
  }
  if (scenarioId === setRecurrenceScenario) {
    if (
      path !== "/output/value/generated_at" ||
      !matchesSetRecurrenceStep(step)
    )
      return undefined;
    return {
      valueType: "RFC 3339 UTC instant",
      accepts: instant,
      reason:
        "The CLI samples the receipt clock when printing each mutation or History reply.",
    };
  }
  const spec = dependencyFields(scenarioId, step, path);
  if (spec?.normalized?.includes(path)) {
    return {
      valueType: "RFC 3339 UTC instant",
      accepts: instant,
      reason:
        spec.operation === "batch" && path !== responseClock
          ? "This item takes its own command clock. The batch clock and adjacent results cannot supply it."
          : dependencyClockReason[spec.operation],
    };
  }
  if (step.surface !== "cli" || path !== "/output/value/generated_at")
    return undefined;
  const kind =
    !bindsSelector(step, "/argv", "/output") &&
    readInit(step.input)._tag === "Some"
      ? "init"
      : cliTaskReceipt(step, scenarioId);
  if (!kind) return undefined;
  return {
    valueType: "RFC 3339 UTC instant",
    reason: receiptClocks[kind],
    accepts: instant,
  };
}

const list = ["profiles", null, "tasks"] as const;
const detail = [...list, null] as const;
const history = [...detail, "history"] as const;
const created = "/body/created_at";
const updated = "/body/updated_at";
const seq = "/body/operation_position/seq";
const historyInstants = new Map<string, string>(
  [0, 1, 2, 3, 4].map(
    (row) =>
      [
        `/body/${row}/event/occurred_at`,
        `/body/${row}/event/violations/0/received/occurred_at`,
      ] as const,
  ),
);
const nonEmpty = Schema.is(Schema.NonEmptyString);
const instant = Schema.is(utcInstant);
const uuid = Schema.is(Schema.String.check(Schema.isUUID()));
const positive = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const cliTask = "/output/value/task";

function expectsValue(
  step: ScenarioStep,
  path: string,
  value: string | number | boolean,
) {
  return step.expect.some(
    (check) => check.path === path && "value" in check && check.value === value,
  );
}

function receivedInstant(scenarioId: string, step: ScenarioStep, from: string) {
  if (
    step.id !== "history" ||
    !matchesHttpOperation(step, "GET", history) ||
    !expectsValue(step, "/status", 200)
  )
    return undefined;
  if (scenarioId === "m7-9-missing-targets") return historyInstants.get(from);
  if (scenarioId === "m2-9-task-core" && from === "/body/2/event/occurred_at")
    return historyInstants.get(from);
  if (
    scenarioId === "m7-9-refused-delete" &&
    from === "/body/4/event/occurred_at"
  )
    return historyInstants.get(from);
  return undefined;
}

const ordinaryCatalogInput = {
  kind: "request",
  method: "GET",
  segments: ["profiles", "work", "catalog"],
  bearer: "ordinary-read",
  query: {
    view: "today",
    tasks: "matching",
    now: "2026-06-01T12:00:00Z",
    time_zone: "UTC",
  },
};

export function registeredCapture(
  scenarioId: string,
  step: ScenarioStep,
  path: string,
  _role?: BuildRole,
  context?: AttachmentCaptureContext,
) {
  if (isBulkScenario(scenarioId)) {
    const kind = bulkCapture(scenarioId, step, path)?.kind;
    if (kind === "uuid") return uuid;
    if (kind === "instant") return instant;
    if (kind === "stamp" || kind === "writer")
      return (value: unknown) =>
        matchesBulkSetup(scenarioId, kind, value, context);
    return undefined;
  }
  if (scenarioId === attachmentScenario) {
    const kind = attachmentCapture(step, path)?.kind;
    if (kind === "instant") return instant;
    if (kind === "uuid") return uuid;
    if (kind === "managed" || kind === "writer")
      return (value: unknown) => matchesAttachmentSetup(kind, value, context);
    return undefined;
  }
  if (scenarioId === m56Scenario) {
    const kind = m56Capture(step, path)?.kind;
    if (kind === "uuid") return uuid;
    if (kind === "instant") return instant;
    return kind
      ? (value: unknown) => m56Accepts(kind, path, value, context)
      : undefined;
  }
  if (isM63Scenario(scenarioId)) {
    const kind = m63Capture(step, path)?.kind;
    return kind
      ? (value: unknown) => m63Accepts(kind, value, context)
      : undefined;
  }
  if (scenarioId === setRecurrenceScenario) {
    if (!matchesSetRecurrenceStep(step)) return undefined;
    switch (setRecurrenceCaptureType(step.id, path)) {
      case "uuid":
        return uuid;
      case "instant":
        return instant;
      case "actor":
        return (value: unknown) =>
          typeof value === "string" && /^[a-f0-9]{32}$/u.test(value);
      default:
        return undefined;
    }
  }
  if (
    path === "/body/stamp" &&
    matchesHttpOperation(step, "GET", ["profiles", null, "catalog"]) &&
    typeof step.input === "object" &&
    step.input !== null &&
    "kind" in step.input &&
    step.input.kind === "request" &&
    expectsValue(step, "/status", 200) &&
    expectsValue(step, "/body/unchanged", false)
  ) {
    if (
      scenarioId === "http-m51-catalog-views-ordinary" &&
      (step.id !== "catalog" ||
        step.bindings?.length ||
        !isDeepStrictEqual(step.input, ordinaryCatalogInput) ||
        !expectsValue(step, "/body/day", "2026-06-01"))
    )
      return undefined;
    return (value: unknown) => matchesCatalogStamp(value, context);
  }
  if (scenarioId === occurrenceScenario) {
    if (isOccurrenceStep(scenarioId, step, "create-series")) {
      if (
        path === "/body/id" ||
        path === "/body/occurrence/id" ||
        path === "/body/occurrence/series_id"
      )
        return uuid;
      if (path === created) return instant;
      if (path === seq) return positive;
    }
    if (
      path === updated &&
      (isOccurrenceStep(scenarioId, step, "edit-series") ||
        isOccurrenceStep(scenarioId, step, "skip-occurrence"))
    )
      return instant;
    if (
      (path === "/body/0/id" || path === "/body/0/occurrence/id") &&
      isOccurrenceStep(scenarioId, step, "list-open")
    )
      return uuid;
    return undefined;
  }
  const dependency = dependencyFields(scenarioId, step, path);
  if (dependency?.captured?.includes(path))
    return path === positionSeq ? positive : instant;
  const receipt = cliTaskReceipt(step, scenarioId);
  if (receipt === "add") {
    if (path === `${cliTask}/id`) return nonEmpty;
    if (path === `${cliTask}/created_at`) return instant;
  }
  if (
    (receipt === "edit" || receipt === "done") &&
    path === `${cliTask}/updated_at`
  )
    return instant;
  if (matchesHttpOperation(step, "POST", list)) {
    if (path === "/body/id") return nonEmpty;
    if (path === created) return instant;
    if (path === seq) return positive;
  }
  if (path === updated && matchesHttpOperation(step, "PATCH", detail))
    return instant;
  if (
    scenarioId === "m7-9-refused-delete" &&
    step.id === "delete-unapproved" &&
    path === "/body/generated_at" &&
    matchesHttpOperation(step, "DELETE", detail) &&
    expectsValue(step, "/status", 422) &&
    expectsValue(step, "/body/code", "has_dependencies")
  )
    return instant;
  if (receivedInstant(scenarioId, step, path)) return instant;
  if (matchesHttpOperation(step, "GET", ["auth", "tokens"])) {
    if (path === "/body/0/id") return nonEmpty;
    if (path === "/body/0/created_at" || path === "/body/0/expires_at")
      return instant;
  }
  if (path === "/body/build" && matchesHttpOperation(step, "GET", ["health"]))
    return nonEmpty;
  if (
    path === "/body/generation" &&
    matchesHttpOperation(step, "POST", ["snapshots", null, "restore"])
  )
    return nonEmpty;
  return undefined;
}

export function isCaptureEquality(
  scenarioId: string,
  step: ScenarioStep,
  path: string,
  from: string,
) {
  if (isBulkScenario(scenarioId))
    return (
      step.capture?.some((capture) => capture === from) === true &&
      bulkCapture(scenarioId, step, from)?.equal?.includes(path) === true
    );
  if (scenarioId === attachmentScenario)
    return (
      step.capture?.some((capture) => capture === from) === true &&
      attachmentCapture(step, from)?.equal?.includes(path) === true
    );
  if (scenarioId === m56Scenario)
    return (
      step.capture?.some((capture) => capture === from) === true &&
      m56Equality(step, path, from)
    );
  if (isM63Scenario(scenarioId))
    return (
      step.capture?.some((capture) => capture === from) === true &&
      m63Equality(step, path, from)
    );
  if (scenarioId === setRecurrenceScenario)
    return (
      matchesSetRecurrenceStep(step) &&
      step.capture?.some((path) => path === from) === true &&
      setRecurrenceEquality(step.id, path, from)
    );
  if (
    from === responseClock &&
    step.capture?.some((capture) => capture === from) &&
    dependencyFields(scenarioId, step, path)?.sameClock === path
  )
    return true;
  const receipt = cliTaskReceipt(step, scenarioId);
  return (
    step.capture?.some((capture) => capture === from) &&
    ((from === created &&
      path === updated &&
      (matchesHttpOperation(step, "POST", list) ||
        isOccurrenceStep(scenarioId, step, "create-series"))) ||
      (receipt === "add" &&
        from === `${cliTask}/created_at` &&
        path === `${cliTask}/updated_at`) ||
      (receipt === "done" &&
        from === `${cliTask}/updated_at` &&
        path === `${cliTask}/completed_at`) ||
      receivedInstant(scenarioId, step, from) === path)
  );
}

export function isSequenceBinding(
  scenarioId: string,
  source: ScenarioStep,
  from: string,
  target: ScenarioStep,
  path: string,
  offset?: number,
) {
  if (scenarioId === occurrenceScenario) {
    return (
      from === seq &&
      path === seq &&
      source.capture?.some((capture) => capture === from) === true &&
      isOccurrenceStep(scenarioId, source, "create-series") &&
      ((offset === 1 && isOccurrenceStep(scenarioId, target, "edit-series")) ||
        (offset === 2 &&
          isOccurrenceStep(scenarioId, target, "skip-occurrence")))
    );
  }
  if (scenarioId === "http-m55-dependencies") {
    return (
      from === positionSeq &&
      source.id === "added" &&
      Boolean(source.capture?.some((capture) => capture === from)) &&
      Boolean(
        dependencyFields(scenarioId, source, from)?.captured?.includes(from),
      ) &&
      offset !== undefined &&
      dependencyFields(scenarioId, target, path)?.seqOffsets?.[path] === offset
    );
  }
  if (
    from !== seq ||
    !source.capture?.some((capture) => capture === from) ||
    !matchesHttpOperation(source, "POST", list)
  )
    return false;
  if (path !== seq)
    return (
      /^\/body\/(?:0|[1-9]\d*)\/seq$/u.test(path) &&
      matchesHttpOperation(target, "GET", history)
    );
  if (matchesHttpOperation(target, "PATCH", detail)) return true;
  return (
    scenarioId === "m7-9-refused-delete" &&
    source.id === "create-blocker" &&
    target.id === "create-dependent" &&
    expectsValue(source, "/status", 200) &&
    expectsValue(target, "/status", 200) &&
    matchesHttpOperation(target, "POST", list)
  );
}
