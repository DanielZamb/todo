/** A segment that is a `seq` or ends or starts one by an underscore (`seq`, `original_seq`, `seq_before`), never `sequence` or `seqs`. */
export const seqSegment = /(?:^|_)seq(?:_|$)/u;

/**
 * A key that names an Operation-log position, by the same segments everywhere: the position list (`position-scenarios.ts`), a pointer into a reply or
 * an input, an expected literal, and the Oracle's rank rule (`oracle-method.ts`). One definition, so a widened key set changes all of them at once.
 */
export const isPositionKey = (key: string) =>
  key === "operation_position" ||
  seqSegment.test(key) ||
  key === "position" ||
  key === "known_generation" ||
  key === "lastEventId";

/** The segments of a JSON pointer, unescaped. */
export const pointerSegments = (pointer: string) =>
  pointer
    .split("/")
    .slice(1)
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));

/** Whether a pointer holds a segment that names a position. */
export const isPositionPointer = (pointer: string) =>
  pointerSegments(pointer).some(isPositionKey);
