import type { EngineMetadata, SpanSample, WalPhase } from "@todo/profiler";
import { isSqliteBusy } from "./ownership.ts";

export type StorageOperation = "read" | "write" | "checkpoint" | "snapshot";
type StorageSample = Extract<
  SpanSample,
  { stage: WalPhase | "wal.checkpoint" }
>;
export type StorageObservation = StorageSample & {
  readonly operation: StorageOperation;
  readonly engine: EngineMetadata;
};
export type StorageObserver = (sample: StorageObservation) => void;

export function storageMeasurements(
  engine: EngineMetadata,
  observer?: StorageObserver,
) {
  const pending: StorageObservation[] = [];
  let depth = 0;
  let delivering = false;

  function record(operation: StorageOperation, sample: StorageSample) {
    if (observer && !delivering) pending.push({ ...sample, engine, operation });
  }

  return {
    record,
    operation<A>(body: () => A): A {
      depth++;
      try {
        return body();
      } finally {
        if (--depth === 0 && observer && !delivering) {
          delivering = true;
          try {
            for (const sample of pending) {
              try {
                const result: unknown = observer(sample);
                if (result instanceof Promise)
                  void result.catch(() => undefined);
              } catch {
                // An observer runs after the lease and cannot change its result.
              }
            }
          } finally {
            pending.length = 0;
            delivering = false;
          }
        }
      }
    },
    phase<A>(operation: StorageOperation, stage: WalPhase, body: () => A): A {
      const start_ms = performance.now();
      let busy_count = 0;
      let outcome: StorageSample["outcome"] = "completed";
      try {
        return body();
      } catch (error) {
        if (isSqliteBusy(error)) busy_count = 1;
        outcome = "failed";
        throw error;
      } finally {
        record(operation, {
          stage,
          outcome,
          start_ms,
          duration_ms: performance.now() - start_ms,
          metadata: { busy_count },
        });
      }
    },
  };
}

export type StorageMeasurements = ReturnType<typeof storageMeasurements>;
