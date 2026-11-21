import type { Cursor, Patch, Through } from "@todo/contract";
import type { OpLogEntry } from "@todo/domain/history";
import {
  deriveProfile,
  type ProfileCut,
  type ProfileFacts,
} from "../projection/derive.ts";
import { type ReplayBoundary, replayOperation } from "../replay/replay.ts";
import { buildPatch, type CutPosition } from "./build.ts";

export type ProfileAdvance =
  | ReplayBoundary
  | {
      readonly kind: "patch";
      readonly facts: ProfileFacts;
      readonly patch: Patch;
    };

/** Advance an authorized cut. The feed owns Cursor binding and authorization. */
export function advanceProfile({
  cut,
  position,
  entry,
  generation,
  cursor,
}: {
  readonly cut: ProfileCut;
  readonly position: CutPosition;
  readonly entry: OpLogEntry;
  readonly generation: Through["generation"];
  readonly cursor: Cursor;
}): ProfileAdvance {
  if (generation !== position.through.generation)
    return { kind: "generation_changed" };
  const { view_clock, ...facts } = cut;
  const step = replayOperation(facts, entry);
  if (step.kind !== "applied") return step;
  const before = deriveProfile(cut);
  const after = deriveProfile({ ...step.facts, view_clock });
  return {
    kind: "patch",
    facts: step.facts,
    patch: buildPatch({
      before: { ...before, cursor: position.cursor, through: position.through },
      after: { ...after, cursor, through: { generation, seq: step.seq } },
    }),
  };
}
