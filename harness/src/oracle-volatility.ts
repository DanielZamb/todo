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
import {
  matchesSetRecurrenceStep,
  setRecurrenceCaptureType,
  setRecurrenceEquality,
  setRecurrenceScenario,
} from "./oracle-recurrence-cli.ts";
import { isOccurrenceStep, occurrenceScenario } from "./oracle-series.ts";
import {
  cliTaskReceipt,
  readInit,
  receiptClocks,
  utcInstant,
} from "./oracle-volatility-cli.ts";
import {
  dependencyClockReason,
  dependencyFields,
  positionSeq,
  responseClock,
} from "./oracle-volatility-dependencies.ts";
import { expectsValue } from "./oracle-volatility-shared.ts";
import type { ScenarioStep } from "./scenario.ts";
import type { BuildRole } from "./scenario-task-bindings.ts";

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
