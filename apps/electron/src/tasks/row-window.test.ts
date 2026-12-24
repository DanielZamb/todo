import { expect, it } from "@effect/vitest";
import {
  firstSpan,
  groupTops,
  listSpan,
  type RowItem,
  rowMetrics,
  windowRows,
} from "./row-window.ts";

const rows = Array.from({ length: 480 }, (_, index) => index);
const pitch = rowMetrics.row + rowMetrics.gap;
const none = () => false;
const drawn = (items: readonly RowItem<number>[]) =>
  items.flatMap((item) => (item.kind === "row" ? [item.row] : []));
/** What a grid of these items is high: each item and the gaps between them. */
const height = (items: readonly RowItem<number>[]) =>
  items.reduce(
    (sum, item) => sum + (item.kind === "row" ? rowMetrics.row : item.height),
    Math.max(0, items.length - 1) * rowMetrics.gap,
  );

it("draws the rows on screen and keeps the list as high as if it drew them all", () => {
  const whole = rows.length * pitch - rowMetrics.gap;
  for (const top of [0, 1, 900, 12_345, whole - 700, whole + 5000]) {
    const items = windowRows(rows, 0, listSpan(top, 700), none);
    expect(height(items)).toBe(whole);
    expect(items.length).toBeLessThan(45);
    const seen = new Set(drawn(items));
    for (const row of rows)
      if (row * pitch < top + 700 && row * pitch + rowMetrics.row > top)
        expect(seen.has(row)).toBe(true);
  }
});

it("puts every drawn row where the whole list has it", () => {
  const items = windowRows(rows, 0, listSpan(9000, 700), (row) => row === 400);
  let next = 0;
  for (const item of items) {
    if (item.kind === "row") {
      expect(next).toBe(item.row * pitch);
      expect(item.position).toBe(item.row + 1);
      next += pitch;
    } else next += item.height + rowMetrics.gap;
  }
});

it("draws a row that is still needed, wherever it is", () => {
  const items = windowRows(rows, 0, firstSpan, (row) => row === 300);
  expect(drawn(items)).toContain(300);
  expect(drawn(items)).not.toContain(299);
  expect(items.filter(({ kind }) => kind === "gap")).toHaveLength(2);
});

it("does not change what is drawn for a short scroll", () => {
  expect(listSpan(2050, 700)).toEqual(listSpan(2080, 700));
  expect(listSpan(2050, 700)).not.toEqual(listSpan(2400, 700));
});

it("starts a group after the rows of the groups before it, and a folded one is only its heading", () => {
  const { heading, apart, gap } = rowMetrics;
  expect(groupTops([2, 0, 1])).toEqual([
    heading,
    heading + 2 * pitch - gap + apart + heading,
    heading + 2 * pitch - gap + apart + heading + apart + heading,
  ]);
});
