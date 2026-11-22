import { expect, it } from "@effect/vitest";
import { AdditionRefusal } from "@todo/contract";
import { Schema } from "effect";
import { dependencyRefusal } from "../src/index.ts";

// P1 8ee817a3: the Dependency dialog says why an add was refused from the body of the 422. This reads exactly the four reasons
// an add can meet (and the profile mismatch a removal can), through the contract, and nothing else.
const status = { exit_code: 2, exit_meaning: "validation or usage" };
const stamp = "2030-01-01T00:00:00.000Z";
const a = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111";
const b = "5c1f3a7e-0b1c-4d2e-9a3b-222222222222";
const advice =
  "This Task depends on 14 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.";
const bodies = {
  cycle: {
    ...status,
    generated_at: stamp,
    code: "dependency_cycle",
    message: "This Dependency would create a loop.",
    details: { dependent_id: a, blocker_id: b, path: [a, b, a] },
  },
  tooMany: {
    ...status,
    generated_at: stamp,
    code: "too_many_dependencies",
    message: advice,
    details: { dependent_id: a, count: 14, limit: 13 },
  },
  mismatch: {
    ...status,
    generated_at: stamp,
    code: "dependency_profile_mismatch",
    message: "A Dependency must stay inside one Profile.",
    details: { dependent_id: a, blocker_id: b, profile_id: "work" },
  },
};

it.each(Object.entries(bodies))(
  "reads the %s refusal through the contract",
  (_name, body) => {
    expect(dependencyRefusal(body)).toEqual(
      Schema.decodeUnknownSync(AdditionRefusal)(body),
    );
    expect(dependencyRefusal(body)?.code).toBe(body.code);
  },
);

it.each([
  [
    "a Conflict",
    { _tag: "Conflict", exit_code: 4, exit_meaning: "Conflict", latest: null },
  ],
  [
    "a missing Task",
    { _tag: "NotFound", message: "Task not found", ...status },
  ],
  ["an invalid request", { _tag: "InvalidTask", message: "bad", ...status }],
  [
    "a refusal of a code an add cannot meet",
    { ...bodies.cycle, code: "has_dependencies" },
  ],
  [
    "a cycle without its path",
    { ...bodies.cycle, details: { dependent_id: a } },
  ],
  ["null", null],
  ["a string", "refused"],
  ["an empty object", {}],
])("reads no reason from %s", (_name, body) => {
  expect(dependencyRefusal(body)).toBeUndefined();
});
