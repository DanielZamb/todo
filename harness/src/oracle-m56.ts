import { realpathSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { m56Files } from "./m56-driver.ts";
import {
  m56First,
  m56Plan,
  m56Roles,
  m56Scenario,
  matchesM56Step,
} from "./oracle-m56-steps.ts";
import type { ScenarioStep } from "./scenario.ts";
import { JsonPointer, readPointer } from "./scenario-pointer.ts";

export { m56Scenario };

/**
 * What the M5-6 Scenario may normalize, capture or tie together. Every rule
 * applies only to a step that is exactly one planned command (see
 * matchesM56Step), at the exact path named here.
 */
export type M56CaptureKind =
  | "uuid"
  | "instant"
  | "actor"
  | "planning"
  | "root"
  | "refused"
  | "scope";

const pointer = Schema.decodeUnknownSync(JsonPointer);
const task = "/output/value/task";
const clock = "/output/value/generated_at";
const stamp = (role: "defaultNote" | "existingNote") =>
  `/m56/files/${role}/after/parts/lastSynced`;
const planningKeys = [
  "before",
  "today",
  "weekEnd",
  "afterWeek",
  "honoluluInput",
  "honoluluStored",
  "honoluluStoredMs",
];
const planningPath = new RegExp(`^/planning/(${planningKeys.join("|")})$`, "u");
const planned = (id: string) => m56Roles.some((role) => `add-${role}` === id);
const updates = ["complete-closed", "delete-task", "version-two-edit"];

export function m56Normalization(step: ScenarioStep, path: string) {
  if (!matchesM56Step(step)) return undefined;
  if (path === clock && m56Plan(step.id)?.output === "json")
    return "The CLI samples this receipt clock when it prints the reply. The driver proves it lies inside the process interval.";
  if (
    (step.id === "obsidian-dependent" && path === stamp("defaultNote")) ||
    (step.id === "obsidian-existing-again" && path === stamp("existingNote"))
  )
    return "The CLI writes the sync stamp from its own clock. The driver proves it lies inside the process interval and not past the receipt clock. No later step reads this note.";
  if (step.id === "version-two-confirm" && path === `${task}/updated_at`)
    return "The CLI assigns the update time on this write. No later reply shows it.";
  return undefined;
}

export function m56Capture(
  step: ScenarioStep,
  path: string,
): { kind: M56CaptureKind } | undefined {
  if (!matchesM56Step(step)) return undefined;
  const kind = ((): M56CaptureKind | undefined => {
    if (step.id === m56First) {
      if (planningPath.test(path)) return "planning";
      if (path === "/fixture/root") return "root";
      if (path === "/fixture/refusedDestination") return "refused";
      return undefined;
    }
    if (planned(step.id)) {
      if (path === `${task}/id`) return "uuid";
      if (path === `${task}/created_at`) return "instant";
      if (step.id === "add-due" && path === "/m56/exportScope") return "scope";
      return undefined;
    }
    if (updates.includes(step.id) && path === `${task}/updated_at`)
      return "instant";
    if (step.id === "pre-history" && path === "/output/value/entries/0/actor")
      return "actor";
    if (
      (step.id === "obsidian-empty" && path === stamp("defaultNote")) ||
      (step.id === "obsidian-existing-first" && path === stamp("existingNote"))
    )
      return "instant";
    return undefined;
  })();
  return kind && { kind };
}

export function m56Equality(step: ScenarioStep, path: string, from: string) {
  if (!matchesM56Step(step)) return false;
  if (step.id === m56First)
    return path === "/m56/day" && from === "/planning/today";
  if (planned(step.id))
    return from === `${task}/created_at` && path === `${task}/updated_at`;
  if (step.id === "complete-closed")
    return from === `${task}/updated_at` && path === `${task}/completed_at`;
  if (step.id === "delete-task")
    return from === `${task}/updated_at` && path === `${task}/deleted_at`;
  return false;
}

const Planned = Schema.Struct({
  before: Schema.String,
  today: Schema.String,
  weekEnd: Schema.String,
  afterWeek: Schema.String,
  honoluluInput: Schema.String,
  honoluluStored: Schema.String,
  honoluluStoredMs: Schema.String,
});
const readSession = Schema.decodeUnknownOption(
  Schema.Struct({
    m56: Schema.Struct({ planning: Planned, root: Schema.String }),
  }),
);

/** True when a captured value is the one this run's caller derived or owns. */
export function m56Accepts(
  kind: M56CaptureKind,
  path: string,
  value: unknown,
  context?: { readonly session: unknown; readonly observed: Schema.Json },
) {
  if (kind === "actor")
    return typeof value === "string" && /^[a-f0-9]{32}$/u.test(value);
  if (kind === "scope") {
    const id = context && readPointer(context.observed, pointer(`${task}/id`));
    return typeof id === "string" && value === `id:${id}`;
  }
  const session = readSession(context?.session);
  if (session._tag === "None") return false;
  const { planning, root } = session.value.m56;
  if (kind === "planning") {
    const key = planningPath.exec(path)?.[1];
    return (
      key !== undefined &&
      Object.hasOwn(planning, key) &&
      value === planning[key as keyof typeof planning]
    );
  }
  if (kind === "root") return value === realpathSync(root);
  if (kind === "refused")
    return value === join(realpathSync(root), m56Files.refusedDestination);
  return false;
}
