import { Ring } from "./rings.ts";

/** How many one-second readings the throughput list keeps. */
export const throughputSlots = 60;

/**
 * The throughput the Operation log showed each second, the last 60 of them.
 * `sample` is told the log's newest `seq` once a second; the first call only
 * sets the starting point. Candidate 15 `store/diagnostics.ts:187-202`.
 */
export class Throughput {
  private readonly ring = new Ring<number>(throughputSlots);
  private previousSeq: number | null = null;
  private previousAt = 0;
  sample(seq: number, now: number) {
    if (this.previousSeq !== null)
      this.ring.push(
        Math.max(0, seq - this.previousSeq) /
          Math.max(0.001, (now - this.previousAt) / 1000),
      );
    this.previousAt = now;
    this.previousSeq = seq;
  }
  /** A restore replaced the database: the readings and the starting point go. */
  clear() {
    this.ring.clear();
    this.previousSeq = null;
    this.previousAt = 0;
  }
  values() {
    return this.ring.values();
  }
}
