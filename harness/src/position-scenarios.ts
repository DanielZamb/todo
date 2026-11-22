import { readdirSync, readFileSync } from "node:fs";
import { isFrameIdPointer, isPositionKey, seqKeys } from "./position-key.ts";

export { isPositionKey };

/**
 * Which Scenarios compare an Operation-log position, and in which steps.
 *
 * A unit that changes which audit or History rows get written moves the positions of everything after them, so it reruns every
 * merged two-sided Scenario that compares one (L3, decisions.md 09:15), not only the ones in its own area. This is the one place
 * that says which those are. It reads `harness/scenarios/*.json` as plain JSON, so a Scenario that the schema would reject for
 * another reason is still listed, and it decides by the shape of what a step compares, not by a hand-kept list.
 */

/** One rule per way a step can pin or compare a position. The names are what `--why` prints. */
export const positionRules = [
  /** A pointer with a segment `operation_position`: the position a write answers with. */
  "operation-position",
  /** A pointer with one of the closed `seq` keys (`seq`, `seq_before`, `seq_after`, `original_seq`, `known_seq`; never `seq_delta`, which is a difference): a row, an event or a frame of the Operation log. */
  "seq-field",
  /** A pointer with a `position` or `known_generation` segment: the catalog's position and the generation it was read at. */
  "position-field",
  /** A `lastEventId` in an answer, or a `lastEventId` or Last-Event-ID in what a step sends: a stream's resume position. */
  "last-event-id",
  /** A stream frame's `id` (`/frame/id`): the decimal position of the Operation the frame carries (P1 79f92716, D0). */
  "frame-id",
  /** An expected value bound to another step's position, plus an offset. */
  "seq-offset",
  /** A binding into `since`: the rows after a position. */
  "position-input",
  /** `auth-rejections` or `rejections` rows, which carry `seq` unless the step leaves it out and names no `since`. */
  "rejection-rows",
  /** An expected literal that holds a position key at any depth: a whole reply written out, whose position leaves no pointer names. */
  "literal-position",
] as const;
export type PositionRule = (typeof positionRules)[number];

/**
 * The Scenarios with no candidate 15 side, which therefore are not two-sided, each with why. A Scenario that is not named here is
 * two-sided, so a new one is listed until someone says otherwise on purpose.
 */
export const oneSided: ReadonlyMap<string, string> = new Map([
  [
    "http-m63-purge-contract",
    "Single-build regression of the Purge contract, run on the rewrite alone: candidate 15 has no Purge route (its boundary says so).",
  ],
  [
    "http-m54-catalog-stamp-upgrade",
    "Reads the catalog on one populated work database right after its v7-to-v8 migration: there is no candidate 15 database to compare.",
  ],
  [
    "http-m63-catalog-stamp-upgrade",
    "Reads the catalog on one populated work database right after its v8-to-v9 migration: there is no candidate 15 database to compare.",
  ],
  [
    "http-m66-catalog-stamp-upgrade",
    "Reads the catalog on one populated work database right after its v9-to-v10 migration: there is no candidate 15 database to compare.",
  ],
  [
    "m48-electron-task-history",
    "The rewrite's Electron harness test mode, stock main, preload and renderer: a one-build journey, not an opposed pair.",
  ],
]);

type Json = unknown;
const record = (value: Json): Record<string, Json> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, Json>)
    : undefined;
const list = (value: Json): readonly Json[] =>
  Array.isArray(value) ? value : [];
const text = (value: Json): string | undefined =>
  typeof value === "string" ? value : undefined;

const segments = (pointer: string) =>
  pointer
    .split("/")
    .slice(1)
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));

/** Whether an expected literal holds a position key, at any depth, in an object or in an array. */
function holdsPosition(value: Json): boolean {
  if (Array.isArray(value)) return value.some(holdsPosition);
  const object = record(value);
  return (
    object !== undefined &&
    Object.entries(object).some(
      ([key, each]) => isPositionKey(key) || holdsPosition(each),
    )
  );
}

/** The rules that one JSON pointer, into a reply or into an input, brings. */
export function pointerRules(pointer: string): PositionRule[] {
  const parts = segments(pointer);
  const rules: PositionRule[] = [];
  if (parts.includes("operation_position")) rules.push("operation-position");
  if (parts.some((part) => seqKeys.has(part))) rules.push("seq-field");
  if (parts.includes("position") || parts.includes("known_generation"))
    rules.push("position-field");
  if (parts.includes("lastEventId")) rules.push("last-event-id");
  if (isFrameIdPointer(pointer)) rules.push("frame-id");
  return rules;
}

/** The rules a step brings, in the order of `positionRules`. */
export function stepRules(step: Json): PositionRule[] {
  const found = new Set<PositionRule>();
  const pointers: string[] = [];
  const add = (value: Json) => {
    const pointer = text(value);
    if (pointer?.startsWith("/")) pointers.push(pointer);
  };
  const body = record(step) ?? {};
  for (const expectation of list(body.expect)) {
    const entry = record(expectation) ?? {};
    add(entry.path);
    // An expectation whose pointer already names a position is covered by that rule; the literal rule is for the whole reply written out.
    if (
      pointerRules(text(entry.path) ?? "").length === 0 &&
      holdsPosition(entry.value)
    )
      found.add("literal-position");
    for (const bound of list(entry.bindings)) {
      const binding = record(bound) ?? {};
      add(binding.valuePath);
      add(binding.path);
      if (binding.seqOffset !== undefined) found.add("seq-offset");
    }
  }
  for (const path of list(body.capture)) add(path);
  for (const tie of list(body.equalsCapture)) {
    const entry = record(tie) ?? {};
    add(entry.path);
    add(entry.from);
  }
  let bindsSince = false;
  for (const bound of list(body.bindings)) {
    const binding = record(bound) ?? {};
    add(binding.inputPath);
    add(binding.path);
    const inputPath = text(binding.inputPath);
    if (inputPath !== undefined && segments(inputPath).at(-1) === "since") {
      found.add("position-input");
      bindsSince = true;
    }
  }
  for (const pointer of pointers)
    for (const rule of pointerRules(pointer)) found.add(rule);
  const input = record(body.input) ?? {};
  const kind = text(input.kind);
  if (
    (kind === "auth-rejections" || kind === "rejections") &&
    (input.bare !== true || input.since !== undefined || bindsSince)
  )
    found.add("rejection-rows");
  if (input.since !== undefined) found.add("position-input");
  if (
    "lastEventId" in input ||
    Object.keys(record(input.headers) ?? {}).some(
      (name) => name.toLowerCase() === "last-event-id",
    )
  )
    found.add("last-event-id");
  return positionRules.filter((rule) => found.has(rule));
}

export type PositionStep = {
  readonly id: string;
  readonly rules: readonly PositionRule[];
};
export type PositionScenario = {
  readonly scenario: string;
  readonly steps: readonly PositionStep[];
};

/** The steps of one decoded Scenario that compare a position, in order. */
export function positionSteps(document: Json): PositionStep[] {
  const steps: PositionStep[] = [];
  for (const step of list(record(document)?.steps)) {
    const id = text(record(step)?.id);
    const rules = stepRules(step);
    if (id !== undefined && rules.length > 0) steps.push({ id, rules });
  }
  return steps;
}

export const scenariosDirectory = new URL("../scenarios/", import.meta.url);

/** Every two-sided Scenario in `directory` that compares a position, sorted by id; the one-sided ones are left out. */
export function listPositionScenarios(
  directory: URL = scenariosDirectory,
): PositionScenario[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -".json".length))
    .sort()
    .filter((scenario) => !oneSided.has(scenario))
    .map((scenario) => ({
      scenario,
      steps: positionSteps(
        JSON.parse(
          readFileSync(new URL(`${scenario}.json`, directory), "utf8"),
        ),
      ),
    }))
    .filter(({ steps }) => steps.length > 0);
}

/** The listing: one line per Scenario, `id<TAB>step,step,...`; with `why`, one line per step, `id<TAB>step<TAB>rule,rule`. */
export function formatPositionScenarios(
  scenarios: readonly PositionScenario[],
  why = false,
): string {
  const lines = scenarios.flatMap(({ scenario, steps }) =>
    why
      ? steps.map(({ id, rules }) => `${scenario}\t${id}\t${rules.join(",")}`)
      : [`${scenario}\t${steps.map(({ id }) => id).join(",")}`],
  );
  return `${lines.join("\n")}\n`;
}
