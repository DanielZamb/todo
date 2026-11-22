import type { EngineMetadata, SpanSample, WalPhase } from "@todo/profiler";
import { isSqliteBusy } from "./ownership.ts";

export type StorageOperation = "read" | "write" | "checkpoint" | "snapshot";
type WalSample = Extract<SpanSample, { stage: WalPhase | "wal.checkpoint" }>;
type ReadMetadata<Operation extends "tasks.show" | "history"> = {
  readonly operation: Operation;
  readonly statement: "store.read";
};

export type PointReadPhase =
  | {
      readonly stage: "database";
      readonly metadata: ReadMetadata<"tasks.show" | "history">;
    }
  | {
      readonly stage: "task_materialization";
      readonly metadata: ReadMetadata<"tasks.show">;
    }
  | {
      readonly stage: "history_decode";
      readonly metadata: ReadMetadata<"history">;
    };

type ListReadPhase =
  | {
      readonly stage: "database" | "task_materialization";
      readonly metadata: {
        readonly operation: "tasks.list";
        readonly statement: "store.read";
      };
    }
  | {
      readonly stage: "graph";
      readonly metadata: {
        readonly operation: "tasks.list";
        readonly statement: "store.graph";
      };
    }
  | {
      readonly stage: "search_preparation" | "search_evaluation";
      readonly metadata: { readonly operation: "tasks.list" };
    }
  | {
      readonly stage: "search_meter";
      readonly metadata: {
        readonly operation: "tasks.list";
        readonly work_units: number;
      };
    };

type FeedReadPhase =
  | {
      readonly stage: "database";
      readonly metadata: {
        readonly operation: "stream";
        readonly statement: "store.read";
      };
    }
  | {
      readonly stage: "database" | "history_decode";
      readonly metadata: {
        readonly operation: "stream";
        readonly statement: "stream.tail";
      };
    };

type ProfileReadPhase = {
  readonly stage: "database" | "task_materialization";
  readonly metadata: {
    readonly operation: "profiles" | "profiles.lookup";
    readonly statement: "store.read";
  };
};

type CatalogReadPhase = {
  readonly stage: "database" | "task_materialization";
  readonly metadata: {
    readonly operation:
      | "reads.projects"
      | "reads.tags"
      | "reads.catalog"
      | "reads.view"
      | "tasks.graph";
    readonly statement: "store.read";
  };
};

export type ReadPhase =
  | PointReadPhase
  | ListReadPhase
  | FeedReadPhase
  | ProfileReadPhase
  | CatalogReadPhase;

type ReadSample = ReadPhase & {
  readonly outcome: "completed" | "failed";
  readonly start_ms: number;
  readonly duration_ms: number;
};
type StorageSample = WalSample | ReadSample;
export type StorageObservation = StorageSample & {
  readonly operation: StorageOperation;
  readonly engine: EngineMetadata;
};
export type StorageObserver = (sample: StorageObservation) => void;

export function storageMeasurements(
  engine: EngineMetadata,
  defaultObserver?: StorageObserver,
) {
  const pending: { sample: StorageObservation; observer: StorageObserver }[] =
    [];
  let observer: StorageObserver | undefined;
  let depth = 0;
  let delivering = false;

  function record(operation: StorageOperation, sample: StorageSample) {
    if (observer && !delivering)
      pending.push({ sample: { ...sample, engine, operation }, observer });
  }

  return {
    record,
    operation<A>(body: () => A, observe = defaultObserver): A {
      const previous = observer;
      observer = observe;
      depth++;
      try {
        return body();
      } finally {
        observer = previous;
        if (--depth === 0 && pending.length && !delivering) {
          delivering = true;
          try {
            for (const { sample, observer } of pending) {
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
    readPhase<A>(phase: ReadPhase, body: () => A): A {
      if (!observer) return body();
      const start_ms = performance.now();
      let outcome: ReadSample["outcome"] = "completed";
      try {
        return body();
      } catch (error) {
        outcome = "failed";
        throw error;
      } finally {
        record("read", {
          ...phase,
          outcome,
          start_ms,
          duration_ms: performance.now() - start_ms,
        });
      }
    },
    phase<A>(operation: StorageOperation, stage: WalPhase, body: () => A): A {
      const start_ms = performance.now();
      let busy_count = 0;
      let outcome: WalSample["outcome"] = "completed";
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
