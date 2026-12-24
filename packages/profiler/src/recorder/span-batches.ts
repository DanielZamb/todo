import type { RecordingBatch, RecordingLimits } from "./metadata.ts";
import type { CommandResult } from "./protocol.ts";

/** How long the first Span of a batch waits for others. */
export const spanBatchMs = 100;

/**
 * Collects the server's own Spans, so that those of one request, which arrive
 * together, are one message to the worker and one transaction with one fsync,
 * not one of each per Span. An edit records about thirty. `flush` submits what
 * is waiting at once: whoever reads the recordings calls it first and so finds
 * every Span observed before the read.
 */
export function spanBatches(
  limits: Pick<RecordingLimits, "batchEvents" | "batchBytes">,
  submit: (batch: RecordingBatch) => Promise<CommandResult>,
) {
  type Waiting = {
    readonly batch: RecordingBatch;
    readonly events: RecordingBatch["events"][number][];
    readonly result: ReturnType<typeof Promise.withResolvers<CommandResult>>;
    readonly timer: ReturnType<typeof setTimeout>;
    bytes: number;
  };
  let waiting: Waiting | undefined;

  function flush() {
    if (!waiting) return;
    const { batch, events, result, timer } = waiting;
    waiting = undefined;
    clearTimeout(timer);
    submit({ ...batch, events }).then(result.resolve, result.reject);
  }

  return {
    flush,
    /** Resolves with what became of the batch the events went into. */
    add(batch: RecordingBatch, bytes: number): Promise<CommandResult> {
      if (
        waiting &&
        (waiting.events.length + batch.events.length > limits.batchEvents ||
          waiting.bytes + bytes > limits.batchBytes)
      )
        flush();
      if (waiting) {
        waiting.events.push(...batch.events);
        waiting.bytes += bytes;
        return waiting.result.promise;
      }
      const timer = setTimeout(flush, spanBatchMs);
      timer.unref();
      const result = Promise.withResolvers<CommandResult>();
      waiting = { batch, events: [...batch.events], result, timer, bytes };
      return result.promise;
    },
  };
}
