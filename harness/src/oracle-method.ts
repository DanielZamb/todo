import type { Schema } from "effect";
import { isPositionPointer, pointerSegments } from "./position-key.ts";
import { childPointer, isJsonArray, isJsonScalar } from "./scenario-pointer.ts";

type Json = Schema.Json;
type Steps = readonly { readonly id: string; readonly observed: Json }[];

/**
 * Operation-log positions by order (owner, 2026-11-22 12:30; ADR-0010, addendum). Two builds may number their log differently (one writes an
 * extra row, one takes its first Snapshot a row earlier) and still show a client the same thing: what binds is that the same position on one
 * build is the same on the other, and that the order is the same.
 *
 * A POSITION LEAF is a scalar in a step's observed output whose pointer holds a segment `isPositionKey` accepts, with a non-negative integer value
 * (a decimal string under `lastEventId` counts too). It is PAIRED when the same step shows one at the same pointer on both builds, in the same
 * generation, outside a refusal row. Only paired leaves are ranked: a leaf one build lacks is its own difference and must not move a rank.
 *
 * RANKS are per build and per generation: the paired values of one generation, ascending and distinct, numbered from 1. A generation is the
 * first, second, ... distinct `generation` string a run shows, in step order and document order; a leaf belongs to the nearest one at or before
 * it (a leaf before the first belongs to the first), and a Restore's new generation therefore opens a new space on both builds. Generation strings themselves are not compared here.
 *
 * A REFUSAL ROW is the object holding the leaf when it says `outcome: "rejected"` or an `event.kind` that ends in `AttemptRejected` or
 * `DeletionRejected`. Its positions stay compared exactly: a build that writes a refusal row the other does not would shift every rank.
 */
export type RankedLeaf = {
  readonly step: string;
  readonly path: string;
  readonly candidate: number;
  readonly rewrite: number;
  readonly candidateRank: number;
  readonly rewriteRank: number;
};

type Leaf = {
  readonly key: string;
  readonly value: number;
  readonly generation: number;
};

const key = (step: string, path: string) => `${step}\u0000${path}`;

const refusalEvent = /(?:AttemptRejected|DeletionRejected)$/u;

function isRefusalRow(row: { readonly [key: string]: Json } | undefined) {
  if (row === undefined) return false;
  if (row.outcome === "rejected") return true;
  const event = row.event;
  return (
    typeof event === "object" &&
    event !== null &&
    !isJsonArray(event) &&
    typeof event.kind === "string" &&
    refusalEvent.test(event.kind)
  );
}

function integer(path: string, value: Json): number | undefined {
  if (typeof value === "number")
    return Number.isInteger(value) && value >= 0 ? value : undefined;
  return typeof value === "string" &&
    pointerSegments(path).at(-1) === "lastEventId" &&
    /^\d+$/u.test(value)
    ? Number(value)
    : undefined;
}

/** Every position leaf of one run, in step order, keyed by step and pointer, with its generation index; refusal rows are left out. */
function leavesOf(steps: Steps) {
  const generations = new Map<string, number>();
  let current = 0;
  const found = new Map<string, Leaf>();
  const walk = (
    step: string,
    path: string,
    value: Json,
    parent: { readonly [key: string]: Json } | undefined,
  ) => {
    if (value !== null && typeof value === "object") {
      if (isJsonArray(value)) {
        value.forEach((each, index) => {
          walk(step, childPointer(path, String(index)), each, undefined);
        });
        return;
      }
      for (const [name, each] of Object.entries(value))
        walk(step, childPointer(path, name), each, value);
      return;
    }
    if (!isJsonScalar(value)) return;
    const last = pointerSegments(path).at(-1);
    if (last === "generation" && typeof value === "string") {
      let index = generations.get(value);
      if (index === undefined) {
        index = generations.size + 1;
        generations.set(value, index);
      }
      current = index;
      return;
    }
    if (!isPositionPointer(path) || isRefusalRow(parent)) return;
    const number = integer(path, value);
    if (number !== undefined)
      found.set(key(step, path), {
        key: key(step, path),
        value: number,
        generation: current,
      });
  };
  for (const { id, observed } of steps) walk(id, "", observed, undefined);
  // A leaf before the run's first `generation` leaf (a listing read before any write) is in that first generation.
  if (generations.size === 0) return found;
  return new Map(
    [...found].map(([name, leaf]) => [
      name,
      leaf.generation === 0 ? { ...leaf, generation: 1 } : leaf,
    ]),
  );
}

function ranksOf(leaves: readonly Leaf[]) {
  const byGeneration = new Map<number, Set<number>>();
  for (const leaf of leaves) {
    const values = byGeneration.get(leaf.generation) ?? new Set<number>();
    values.add(leaf.value);
    byGeneration.set(leaf.generation, values);
  }
  const rank = new Map<number, Map<number, number>>();
  for (const [generation, values] of byGeneration)
    rank.set(
      generation,
      new Map([...values].sort((a, b) => a - b).map((v, i) => [v, i + 1])),
    );
  return rank;
}

/**
 * The ranks of the paired position leaves of two completed runs. `at(step, path)` answers the two ranks of a paired leaf, or undefined for any
 * other leaf, which the Oracle then compares as it always did.
 */
export function positionRanks(candidate: Steps, rewrite: Steps) {
  const left = leavesOf(candidate);
  const right = leavesOf(rewrite);
  const paired: [Leaf, Leaf][] = [];
  for (const [name, one] of left) {
    const other = right.get(name);
    if (other !== undefined && other.generation === one.generation)
      paired.push([one, other]);
  }
  const candidateRanks = ranksOf(paired.map(([one]) => one));
  const rewriteRanks = ranksOf(paired.map(([, other]) => other));
  const ranked = new Map<string, RankedLeaf>();
  for (const [one, other] of paired) {
    const candidateRank = candidateRanks.get(one.generation)?.get(one.value);
    const rewriteRank = rewriteRanks.get(other.generation)?.get(other.value);
    if (candidateRank !== undefined && rewriteRank !== undefined) {
      const [step, path] = one.key.split("\u0000");
      ranked.set(one.key, {
        step: step ?? "",
        path: path ?? "",
        candidate: one.value,
        rewrite: other.value,
        candidateRank,
        rewriteRank,
      });
    }
  }
  return {
    at: (step: string, path: string): RankedLeaf | undefined =>
      ranked.get(key(step, path)),
    /**
     * The paired leaves that show the same raw value on both builds at different ranks. The Oracle's walk never reaches them when their step is
     * deep-equal, and they are the one way an equality or an order can break with no raw difference at the leaf itself: M and L are 3 and 5 on the
     * candidate and both 5 on the rewrite, so L's ranks are 2 and 1.
     */
    violations: () =>
      [...ranked.values()].filter(
        (leaf) =>
          leaf.candidate === leaf.rewrite &&
          leaf.candidateRank !== leaf.rewriteRank,
      ),
    size: ranked.size,
  };
}
