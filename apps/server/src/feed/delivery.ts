import { randomUUID } from "node:crypto";
import type { readTraceJoins } from "@todo/profiler";
import type { StreamDeliveryEvent } from "@todo/profiler/recorder";

const defaultReceiptCapacity = 512;

export type StreamDeliveryObserver = (
  event: StreamDeliveryEvent,
  joins: ReturnType<typeof readTraceJoins>,
) => void;

export type StreamDeliveryFrame = {
  readonly onEnqueue: (bytes: number) => void;
};

export type StreamDeliveryHandle = {
  readonly streamId: string;
  readonly track: (generation: string, seq: number) => StreamDeliveryFrame;
};

/**
 * Tracks SSE stream delivery from commit observation to ReadableStream handoff,
 * mapping `(generation, seq)` pairs to shared `commit_receipt` UUIDs in a
 * bounded LRU cache so concurrent streams correlate on the same receipt.
 */
export class StreamDeliveryTracker {
  private readonly receipts = new Map<string, string>();
  private readonly capacity: number;
  private readonly observe: StreamDeliveryObserver | undefined;

  constructor(
    observe?: StreamDeliveryObserver,
    capacity = defaultReceiptCapacity,
  ) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) {
      throw new RangeError(
        `StreamDeliveryTracker capacity must be a positive integer, got ${capacity}`,
      );
    }
    this.observe = observe;
    this.capacity = capacity;
  }

  get cacheSize(): number {
    return this.receipts.size;
  }

  receiptFor(generation: string, seq: number): string {
    const key = `${generation}\0${seq}`;
    const existing = this.receipts.get(key);
    if (existing !== undefined) {
      // Refresh LRU recency so hot entries stay pinned near the tail.
      this.receipts.delete(key);
      this.receipts.set(key, existing);
      return existing;
    }
    const receipt = randomUUID();
    if (this.receipts.size >= this.capacity) {
      const oldest = this.receipts.keys().next().value;
      if (oldest !== undefined) {
        this.receipts.delete(oldest);
      }
    }
    this.receipts.set(key, receipt);
    return receipt;
  }

  openStream(
    joins: ReturnType<typeof readTraceJoins> = {},
  ): StreamDeliveryHandle {
    const streamId = randomUUID();
    const emit = (event: StreamDeliveryEvent) => {
      try {
        this.observe?.(event, joins);
      } catch {
        // Diagnostics failures must never interrupt live SSE delivery.
      }
    };

    return {
      streamId,
      track: (generation, seq) => {
        const frameId = randomUUID();
        const commitReceipt = this.receiptFor(generation, seq);
        emit({
          name: "stream.delivery",
          stream_id: streamId,
          frame_id: frameId,
          commit_receipt: commitReceipt,
          stage: "commit_seen",
          bytes: null,
        });
        let handedOff = false;
        return {
          onEnqueue: (bytes) => {
            if (handedOff) return;
            handedOff = true;
            emit({
              name: "stream.delivery",
              stream_id: streamId,
              frame_id: frameId,
              commit_receipt: commitReceipt,
              stage: "transport_handoff",
              bytes: Math.max(0, Math.trunc(bytes)),
            });
          },
        };
      },
    };
  }
}
