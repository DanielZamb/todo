import { Schema } from "effect";
import type { ScenarioStep } from "./scenario.ts";

const readHttpTarget = Schema.decodeUnknownOption(
  Schema.Struct({
    kind: Schema.Literals(["request", "probe", "absent"]),
    method: Schema.String,
    path: Schema.optionalKey(Schema.String),
    segments: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.String))),
  }),
);

export function bindsSelector(step: ScenarioStep, ...fields: string[]) {
  return step.bindings?.some(
    ({ inputPath }) =>
      inputPath === "" ||
      fields.some(
        (field) => inputPath === field || inputPath.startsWith(`${field}/`),
      ),
  );
}

export function matchesHttpOperation(
  step: ScenarioStep,
  method: string,
  segments: readonly (string | null)[],
  includeAbsent = false,
) {
  const fixedSegments = segments.flatMap((segment, index) =>
    segment === null ? [] : [`/segments/${index}`],
  );
  if (
    step.surface !== "http" ||
    bindsSelector(step, "/kind", "/method", "/path", ...fixedSegments)
  )
    return false;
  const target = readHttpTarget(step.input);
  if (
    target._tag !== "Some" ||
    target.value.method !== method ||
    (target.value.kind === "absent" && !includeAbsent)
  )
    return false;
  const { path, segments: actual } = target.value;
  if (path !== undefined) {
    if (actual !== undefined) return false;
    const pathname = path.split("?", 1)[0];
    if (!pathname?.startsWith("/")) return false;
    const tokens = pathname.slice(1).split("/");
    return (
      tokens.length === segments.length &&
      segments.every((segment, index) =>
        segment === null ? Boolean(tokens[index]) : segment === tokens[index],
      )
    );
  }
  return (
    actual?.length === segments.length &&
    segments.every(
      (segment, index) => segment === null || segment === actual[index],
    )
  );
}

export function isResponseStep(step: ScenarioStep) {
  const { input, surface } = step;
  if (
    typeof input !== "object" ||
    !input ||
    !("kind" in input) ||
    bindsSelector(step, "/kind")
  )
    return false;
  if (surface === "http")
    return (
      input.kind === "request" ||
      input.kind === "probe" ||
      input.kind === "absent" ||
      input.kind === "openapi"
    );
  return surface === "sse" && input.kind === "open";
}
