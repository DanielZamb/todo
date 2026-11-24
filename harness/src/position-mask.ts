import type { Schema } from "effect";
import { isPositionPointer, positionValue } from "./position-key.ts";
import { childPointer, isJsonArray } from "./scenario-pointer.ts";

type Json = Schema.Json;

/**
 * The position leaves inside a literal expectation (unit D0 of the Oracle's method parity, P1 79f92716; owner decision 2026-11-22 12:30). A Scenario that writes a
 * whole reply or one row of a History out as a literal (`/body/0`: `{ seq: 12, kind: ..., ... }`) pins the candidate's absolute positions inside it. Under
 * `parity: "outcome"` the rewrite is not held to them, but it is held to everything else in the object: `defersPosition` cannot say so, because it asks
 * about the expectation's own pointer, so this asks about each leaf.
 *
 * A LEAF IS MASKED when its full pointer (the expectation's plus its place in the literal) is a position pointer AND its value is a position (`positionValue`: a
 * non-negative integer, or a decimal string at `lastEventId` or a frame's id). Any other leaf stays: a `generation`, a kind, a name, a leaf that holds a
 * position key but no number. A leaf that a binding ties to another step's value with no offset (`exact`) is a relation both builds keep, and stays too.
 */
export function maskedLeaves(
  pointer: string,
  literal: Json,
  exact: readonly string[] = [],
): string[] {
  const found: string[] = [];
  const walk = (value: Json, relative: string) => {
    if (value !== null && typeof value === "object") {
      if (isJsonArray(value))
        value.forEach((each, index) => {
          walk(each, childPointer(relative, String(index)));
        });
      else
        for (const [key, each] of Object.entries(value))
          walk(each, childPointer(relative, key));
      return;
    }
    if (relative === "") return;
    const full = `${pointer}${relative}`;
    if (
      isPositionPointer(full) &&
      positionValue(full, value) !== undefined &&
      !exact.some(
        (each) => relative === each || relative.startsWith(`${each}/`),
      )
    )
      found.push(relative);
  };
  walk(literal, "");
  return found;
}

/**
 * `value` with each leaf at a pointer of `leaves` (relative to it) replaced by `masked`: the same call on the expectation and on what a build showed compares the
 * two with the position leaves left out. A pointer that leads nowhere is left alone, so a leaf the build did not show is not made up. Any other part of the
 * value, an extra key or a shorter array included, still differs. `only` decides, for what a build showed, whether a leaf is a position (`positionValue`): one
 * that is not, a string where a number belongs, stays and so differs from the null the expectation has there.
 */
export function withoutLeaves(
  value: Json | undefined,
  leaves: readonly string[],
  only: (leaf: string, found: Json) => boolean = () => true,
): Json | undefined {
  if (value === undefined || leaves.length === 0) return value;
  type Mutable =
    | null
    | boolean
    | number
    | string
    | Mutable[]
    | { [key: string]: Mutable };
  const copy = structuredClone(value) as Mutable;
  for (const leaf of leaves) {
    const parts = leaf
      .split("/")
      .slice(1)
      .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));
    let node: Mutable | undefined = copy;
    for (const part of parts.slice(0, -1)) {
      if (node === null || typeof node !== "object") {
        node = undefined;
        break;
      }
      node = Array.isArray(node) ? node[Number(part)] : node[part];
    }
    const last = parts.at(-1);
    if (
      node === undefined ||
      node === null ||
      typeof node !== "object" ||
      last === undefined
    )
      continue;
    if (Array.isArray(node)) {
      const found = node[Number(last)];
      if (
        Number(last) < node.length &&
        found !== undefined &&
        only(leaf, found as Json)
      )
        node[Number(last)] = masked;
    } else if (Object.hasOwn(node, last) && only(leaf, node[last] as Json))
      node[last] = masked;
  }
  return copy as Json;
}

/** What a left-out leaf is replaced with. A string no reply carries, so that a build which really shows `null` there still differs from the expectation. */
export const masked = "\u0000position";

/** `value` as a failure prints it: each sentinel of a left-out leaf shown as `<position>`. Never used to compare. */
export function displayMasked(value: Json): Json {
  if (value === masked) return "<position>";
  if (value === null || typeof value !== "object") return value;
  if (isJsonArray(value)) return value.map(displayMasked);
  return Object.fromEntries(
    Object.entries(value).map(([key, each]) => [key, displayMasked(each)]),
  );
}

/**
 * The leaves of an expectation's literal to leave out, or none. Only on the rewrite, only under `parity: "outcome"`, and only inside an object or an array (a scalar at a
 * position pointer is `defersPosition`'s, and has no leaf of its own here). A leaf that a binding with no offset ties to another step's value (`exact`: the binding's `valuePath`) is kept.
 */
export function leavesToMask(
  parity: "outcome" | undefined,
  role: "candidate" | "rewrite" | undefined,
  expectation: {
    readonly path: string;
    readonly bindings?: readonly {
      readonly valuePath: string;
      readonly seqOffset?: number | undefined;
    }[];
  },
  resolved: Json,
): string[] {
  if (parity !== "outcome" || role !== "rewrite") return [];
  return maskedLeaves(
    expectation.path,
    resolved,
    (expectation.bindings ?? [])
      .filter((binding) => binding.seqOffset === undefined)
      .map((binding) => binding.valuePath),
  );
}

/** The literal at a pointer relative to `value`, or undefined. */
export function leafAt(value: Json, leaf: string): Json | undefined {
  let node: Json | undefined = value;
  for (const part of leaf
    .split("/")
    .slice(1)
    .map((each) => each.replaceAll("~1", "/").replaceAll("~0", "~"))) {
    if (node === null || typeof node !== "object") return undefined;
    node = isJsonArray(node) ? node[Number(part)] : node[part];
  }
  return node;
}
