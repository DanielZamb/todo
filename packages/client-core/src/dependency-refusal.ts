import { AdditionRefusal } from "@todo/contract";
import { Schema } from "effect";

const decode = Schema.decodeUnknownOption(AdditionRefusal);

/**
 * The Dependency reason in the body of a refused `depend` or `undepend` (HTTP 422): a cycle, too many Dependencies, a blocker
 * that is not done, or a Task of another Profile. A removal can meet only the last, which this names too. `undefined` for any
 * other body (a Conflict, a missing Task, a malformed reply), so a renderer never reads a reason that is not there.
 */
export function dependencyRefusal(body: unknown): AdditionRefusal | undefined {
  const refusal = decode(body);
  return refusal._tag === "Some" ? refusal.value : undefined;
}
