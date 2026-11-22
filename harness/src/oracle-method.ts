import type { Schema } from "effect";
import {
  isPositionPointer,
  pointerSegments,
  positionValue,
} from "./position-key.ts";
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
 * WHAT STAYS OUT OF THE DOMAIN (P1 79f92716, D0b; the L2 and the L3, 2026-11-22 16:53). The rows of an audit read (`auditReads`, unit B's class R: the rows of refused
 * authorizations, their number and labels the builds' own) and any row whose `event.kind` is `AuthAttemptRejected`, wherever it appears: authentication refusals
 * are deduplicated per minute, so their count is free and an extra one would shift every later rank into a false `unexpected`. EVERYTHING ELSE IS IN, a Task's
 * History rows included, those of a refused attempt (`outcome: "rejected"`, `TaskAttemptRejected`) too: a History is output a client reads, and the order of its rows
 * binds. Such a row pairs by pointer, so a build that wrote one more shifts the pointers after it and the pairs no longer rank alike: `unexpected`, the conservative side.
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

/** A row of an authentication refusal, whichever step shows it: deduplicated per minute by the builds, so its count (and its place among the positions) is the build's own. */
function isAuthRefusalRow(row: { readonly [key: string]: Json } | undefined) {
  const event = row?.event;
  return (
    typeof event === "object" &&
    event !== null &&
    !isJsonArray(event) &&
    event.kind === "AuthAttemptRejected"
  );
}

/**
 * Every position leaf of one run, in step order, keyed by step and pointer, with its generation index. The leaves of the steps in `skip` (the audit reads) and of an
 * authentication refusal row are left out; a skipped step still tells which generation the leaves after it belong to.
 */
function leavesOf(steps: Steps, skip: ReadonlySet<string>) {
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
    if (!isPositionPointer(path) || isAuthRefusalRow(parent) || skip.has(step))
      return;
    const number = positionValue(path, value);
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
export function positionRanks(
  candidate: Steps,
  rewrite: Steps,
  skip: ReadonlySet<string> = new Set(),
) {
  const left = leavesOf(candidate, skip);
  const right = leavesOf(rewrite, skip);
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
