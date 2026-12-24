// Which rows of a long Task list are in the page (M9 c0a9ebb5). Building 480 rows is what a cleared search or filter spent its time
// on, and a person sees about ten of them. A long list draws the rows around what is on screen and the rows something still needs;
// a gap of the same height stands for the others, so the scroll bar and every row's place stay what they were.

/** A shorter list is always drawn whole. */
export const windowedFrom = 100;

/** Must agree with `--row-height`, the gap of `.task-group ul`, `--apart` and the group heading in the style sheets. */
export const rowMetrics = { row: 58, gap: 10, heading: 28, apart: 32 } as const;

const pitch = rowMetrics.row + rowMetrics.gap;
const margin = 8 * pitch;
const step = 4 * pitch;

/** The part of the list on screen in CSS pixels from its first group, widened and rounded so a short scroll changes nothing. */
export type ListSpan = { readonly from: number; readonly to: number };

/** Before the list has been measured: the top of it, for any ordinary window. */
export const firstSpan: ListSpan = { from: 0, to: 4 * step };

export const listSpan = (top: number, height: number): ListSpan => ({
  from: Math.max(0, Math.floor((top - margin) / step) * step),
  to: Math.max(step, Math.ceil((top + height + margin) / step) * step),
});

export type RowItem<Row> =
  | { readonly kind: "row"; readonly row: Row; readonly position: number }
  | { readonly kind: "gap"; readonly after: number; readonly height: number };

/** The rows and gaps of one group whose first row is `top` pixels into the list. */
export function windowRows<Row>(
  rows: readonly Row[],
  top: number,
  span: ListSpan,
  keep: (row: Row) => boolean,
): readonly RowItem<Row>[] {
  const items: RowItem<Row>[] = [];
  let skipped = 0;
  const closeGap = (after: number) => {
    if (skipped > 0)
      items.push({
        kind: "gap",
        after: after - skipped,
        height: skipped * pitch - rowMetrics.gap,
      });
    skipped = 0;
  };
  rows.forEach((row, index) => {
    const start = top + index * pitch;
    if ((start + rowMetrics.row > span.from && start < span.to) || keep(row)) {
      closeGap(index);
      items.push({ kind: "row", row, position: index + 1 });
    } else skipped += 1;
  });
  closeGap(rows.length);
  return items;
}

/** Where each group's first row starts, given how many rows each group shows. */
export function groupTops(shown: readonly number[]): readonly number[] {
  let next = 0;
  return shown.map((count) => {
    const top = next + rowMetrics.heading;
    next = top + Math.max(0, count * pitch - rowMetrics.gap) + rowMetrics.apart;
    return top;
  });
}
