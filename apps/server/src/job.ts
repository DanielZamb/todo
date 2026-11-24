import type { DiagnosticJobOperation, SpanSample } from "@todo/profiler";
import { Effect } from "effect";
import { traceJob } from "./http/tracing.ts";
import {
  classifyFailure,
  type JobFailureKind,
  recordsFailure,
} from "./job-failure.ts";

/** Time as a job sees it, so a test moves it without waiting. */
export interface JobClock {
  readonly now: () => number;
  readonly sleep: (ms: number) => Effect.Effect<void>;
}

export const systemClock: JobClock = {
  now: Date.now,
  sleep: (ms) => Effect.sleep(ms),
};

const second = 1_000;

/**
 * How long a polling job waits after a pass: until `next`, the time it next
 * has work, at least a millisecond and at most a second. With no work ahead it
 * waits the second.
 */
export function waitUpTo(next: number | null, now: number): number {
  return Math.max(1, Math.min(second, next === null ? second : next - now));
}

export interface JobOptions {
  /** The `operation` of the job's Spans. */
  readonly operation: typeof DiagnosticJobOperation.Type;
  readonly observe: (sample: SpanSample) => void;
  readonly clock?: JobClock;
  /** One pass of the work. True when it wrote something worth a `completed` Span. */
  readonly run: () => boolean;
  /** Called after a recorded write. A throw is contained. */
  readonly wrote?: () => void;
  /** Milliseconds to wait after a pass that did not throw. */
  readonly wait: () => number;
  /** Milliseconds to wait after a pass that threw. */
  readonly retry: number;
}

/**
 * A background job of the server: the clock, the Span recording and the loop
 * the three jobs share. `tick` runs one pass and returns how long to wait
 * before the next; it never throws.
 *
 * A pass that wrote records one `completed` Span, every time. A pass that
 * threw records one `failed` Span with the error's kind, never its message,
 * and the same kind from this job is not recorded again for a minute of the
 * job's clock (see `recordsFailure`). A pass that did not throw ends the run of
 * failures. Diagnostics cannot change what the job did: an observer that throws
 * is ignored.
 */
export function job(options: JobOptions) {
  const { operation, observe, run, wrote, wait, retry } = options;
  const clock = options.clock ?? systemClock;
  // When each kind of failure was last recorded since the last good pass.
  const recorded = new Map<JobFailureKind, number>();
  // When the job will next run, as its last pass planned it.
  let wakeAt: number | null = null;
  function planned(delay: number) {
    const now = readClock(clock);
    wakeAt = now === undefined ? null : now + delay;
    return delay;
  }

  function tick(): number {
    return traceJob(() => {
      const start_ms = performance.now();
      const record = (
        outcome: "completed" | "failed",
        error?: JobFailureKind,
      ) => {
        try {
          observe({
            stage: "job",
            start_ms,
            duration_ms: performance.now() - start_ms,
            outcome,
            metadata:
              error === undefined ? { operation } : { operation, error },
          });
        } catch {
          // Diagnostics cannot change what the job did.
        }
      };
      try {
        if (run()) {
          record("completed");
          try {
            wrote?.();
          } catch {
            // What the write tells is also learned another way.
          }
        }
        const next = wait();
        recorded.clear();
        return planned(next);
      } catch (error) {
        const kind = classifyFailure(error);
        const now = readClock(clock);
        if (now === undefined || recordsFailure(recorded.get(kind), now)) {
          if (now !== undefined) recorded.set(kind, now);
          record("failed", kind);
        }
        return planned(retry);
      }
    });
  }

  /** Waits `delay`, then ticks, and again after each delay it returns. */
  const follow = (delay: number) =>
    Effect.gen(function* () {
      let wait = delay;
      for (;;) {
        yield* clock.sleep(wait);
        wait = tick();
      }
    });

  return {
    tick,
    follow,
    /**
     * When the job will next run, in the clock's milliseconds: the time of its
     * last pass plus the wait that pass returned (the retry after a failed
     * one). Null before the first pass. Diagnostics reads it as the scheduler's
     * next wake; the earliest across the jobs is candidate 15's `next_wake_at`.
     */
    nextWakeAt: () => wakeAt,
  };
}

function readClock(clock: JobClock): number | undefined {
  try {
    return clock.now();
  } catch {
    // A clock that fails records the failure, as a pass with no history.
    return undefined;
  }
}
