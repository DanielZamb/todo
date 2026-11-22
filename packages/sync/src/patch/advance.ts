import type { Cursor, Patch, Through } from "@todo/contract";
import type { OpLogEntry } from "@todo/domain/history";
import {
  deriveProfile,
  type ProfileCut,
  type ProfileFacts,
} from "../projection/derive.ts";
import { visibleSeries } from "../projection/visible-series.ts";
import { type ReplayBoundary, replayOperation } from "../replay/replay.ts";
import { buildPatch, type CutPosition, operationPatch } from "./build.ts";
import { ruleEditTasks } from "./rule-edit.ts";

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
  cutSequence,
}: {
  readonly cut: ProfileCut;
  readonly position: CutPosition;
  readonly entry: OpLogEntry;
  readonly generation: Through["generation"];
  readonly cursor: Cursor;
  readonly cutSequence?: number;
}): ProfileAdvance {
  if (generation !== position.through.generation)
    return { kind: "generation_changed" };
  const { view_clock, ...facts } = cut;
  const step = replayOperation(facts, entry);
  if (step.kind !== "applied") return step;
  const next = {
    cursor,
    through: { generation, seq: cutSequence ?? step.seq },
  };
  const edited = ruleEditTasks(entry, facts, step.facts);
  if (edited) {
    const profile_id = facts.profile.id;
    const unchanged = { profile_id, view_clock, dependencies: [], graph: [] };
    return {
      kind: "patch",
      facts: step.facts,
      patch: operationPatch(
        {
          ...unchanged,
          ...position,
          tasks: [edited.before],
          series: visibleSeries(profile_id, facts.tasks, facts.series),
        },
        {
          ...unchanged,
          ...next,
          tasks: [edited.after],
          series: visibleSeries(
            profile_id,
            step.facts.tasks,
            step.facts.series,
          ),
        },
      ),
    };
  }
  const before = deriveProfile(cut);
  const after = deriveProfile({ ...step.facts, view_clock });
  return {
    kind: "patch",
    facts: step.facts,
    patch: buildPatch({
      before: { ...before, cursor: position.cursor, through: position.through },
      after: { ...after, ...next },
    }),
  };
}
