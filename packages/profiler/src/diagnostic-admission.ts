/** An item that may be put into a Diagnostics list, with how much it matters. */
export interface DiagnosticCandidate<A> {
  readonly value: A;
  readonly important: boolean;
  readonly order: number;
}

/**
 * Ranks items for a list that has a byte quota: the important ones first, then
 * the highest `order` (the newest, the largest id). Candidate 15
 * `diagnostic-admission.ts`.
 */
export function rankDiagnosticItems<A>(
  items: readonly A[],
  important: (value: A) => boolean,
  order: (value: A, index: number) => number,
): DiagnosticCandidate<A>[] {
  return items
    .map((value, index) => ({
      value,
      important: important(value),
      order: order(value, index),
    }))
    .sort(
      (a, b) => Number(b.important) - Number(a.important) || b.order - a.order,
    );
}

/** A response or a Span counts as important when it is slow (20 ms, the Budget's median) or failed. */
export const importantDiagnosticDuration = (duration: number, failed = false) =>
  duration >= 20 || failed;
