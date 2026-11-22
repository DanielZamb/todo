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

/**
 * The `id` of a stream frame (`/frame/id`, as the sse surface shows it): the decimal Operation position the frame carries, the same number as its `data.seq`.
 * Only that pair of segments, never an `id` elsewhere in a frame (`/frame/data/id` is a Task's).
 */
export const isFrameIdPointer = (pointer: string) => {
  const parts = pointerSegments(pointer);
  return parts.length >= 2 && parts.at(-2) === "frame" && parts.at(-1) === "id";
};

/** Whether a pointer holds a segment that names a position, or is a stream frame's id. */
export const isPositionPointer = (pointer: string) =>
  pointerSegments(pointer).some(isPositionKey) || isFrameIdPointer(pointer);

/**
 * The position a leaf holds, or undefined for any other leaf: a non-negative integer, or a decimal string under `lastEventId` or at a frame's id. A
 * string anywhere else (a `generation`, a name, an empty `lastEventId`) is not a position, whatever its pointer says.
 */
export function positionValue(
  pointer: string,
  value: unknown,
): number | undefined {
  if (typeof value === "number")
    return Number.isInteger(value) && value >= 0 ? value : undefined;
  return typeof value === "string" &&
    /^\d+$/u.test(value) &&
    (pointerSegments(pointer).at(-1) === "lastEventId" ||
      isFrameIdPointer(pointer))
    ? Number(value)
    : undefined;
}
