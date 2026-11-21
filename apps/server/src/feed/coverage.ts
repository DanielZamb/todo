import type { ViewClock } from "@todo/contract";
import type { ProfileId } from "@todo/domain";
import { measureSpan } from "@todo/profiler";
import type { CutPosition, ProfileFacts } from "@todo/sync";
import type { HttpSpans } from "../http/tracing.ts";

export type CoveredCut = CutPosition & {
  readonly generation: number;
  readonly facts: ProfileFacts;
  readonly view_clock: ViewClock;
};

export const maxReplayBytes = 32 * 1024 * 1024;
export const maxReplayCuts = 64;

export function replayCoverage(observe: HttpSpans["observe"]) {
  const cuts = new Map<string, { cut: CoveredCut; bytes: number }>();
  let retained = 0;
  return {
    get(profile: ProfileId, cursor: string) {
      const cut = cuts.get(cursor)?.cut;
      return cut?.facts.profile.id === profile ? cut : undefined;
    },
    retain(cut: CoveredCut, prior?: CoveredCut): () => void {
      if (cuts.has(cut.cursor)) return () => undefined;
      const previous = prior && cuts.get(prior.cursor);
      const bytes =
        previous?.cut.facts === cut.facts
          ? previous.bytes
          : measureSpan(
              () => Buffer.byteLength(JSON.stringify(cut.facts)),
              (interval, bytes) =>
                observe({
                  stage: "task_materialization",
                  ...interval,
                  outcome: "completed",
                  metadata: {
                    operation: "stream",
                    bytes,
                    rows: cut.facts.tasks.length,
                  },
                }),
            );
      return () => {
        if (bytes > maxReplayBytes || cuts.has(cut.cursor)) return;
        cuts.set(cut.cursor, { cut, bytes });
        retained += bytes;
        for (const [cursor, entry] of cuts) {
          if (cuts.size <= maxReplayCuts && retained <= maxReplayBytes) break;
          cuts.delete(cursor);
          retained -= entry.bytes;
        }
      };
    },
  };
}

export type ReplayCoverage = ReturnType<typeof replayCoverage>;
