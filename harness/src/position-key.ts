/**
 * The keys of a field that is an Operation-log position, as a CLOSED list (P1 79f92716, D0c). Each is a key some reply, input or Scenario literal shows, and the
 * census (`docs/units/P1-79f92716.md`, D0c) found no other: `seq` and the three named for a position by what they are for, `operation_position`, a catalog's `position`
 * and `known_generation`, and a stream's `lastEventId`. A key that merely contains a `seq` segment is NOT a position unless it is named here: a new field with a seq segment in the middle of its name fails
 * `position-key.test.ts` until someone decides which list it belongs to.
 */
export const seqKeys: ReadonlySet<string> = new Set([
  "seq",
  "seq_before",
  "seq_after",
  "original_seq",
  "known_seq",
]);
export const positionKeys: ReadonlySet<string> = new Set([
  ...seqKeys,
  "operation_position",
  "position",
  "known_generation",
  "lastEventId",
]);
/**
 * The keys that look like a position and are not, each with why. `seq_delta` is the difference of two positions: it is zero or positive when a Restore changes nothing or
 * goes forward, and a delta read as a position was ranked against the true ones and equalled one (the daily Snapshot at 0 on candidate 15 and at 1 on the rewrite). A delta
 * is compared exactly, like any other number.
 */
export const notPositionKeys: ReadonlyMap<string, string> = new Map([
  [
    "seq_delta",
    "the difference of two positions, not a position: zero or positive, it equals one and breaks the ranks (P1 79f92716, D0c)",
  ],
]);

/** A key that names an Operation-log position: one of `positionKeys`, and no other, whatever segments it contains. */
export const isPositionKey = (key: string) => positionKeys.has(key);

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
