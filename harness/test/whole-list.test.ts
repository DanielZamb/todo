import { expect, it } from "vitest";
import {
  type ListPage,
  type ListWindow,
  readWholeList,
  revealRow,
} from "../scripts/electron/whole-list.ts";

const titles = Array.from({ length: 480 }, (_, index) => `Bench ${index}`);

/** A list that draws only the rows near where it is scrolled to and, a read late, those of `kept`. */
function windowed(kept: readonly number[] = []) {
  let top = 1700;
  let drawn = top;
  const scrolls: number[] = [];
  const list: ListWindow = {
    async page() {
      const shown = (index: number) =>
        kept.includes(index) || Math.abs(index * 68 - drawn) < 700;
      drawn = top;
      const rows = titles.flatMap((title, index) =>
        shown(index)
          ? [{ id: String(index), title, status: "open", at: index * 68 }]
          : [],
      );
      const gaps: { from: number; to: number }[] = [];
      titles.forEach((_, index) => {
        if (shown(index)) return;
        const last = gaps.at(-1);
        if (last?.to === index * 68) last.to += 68;
        else gaps.push({ from: index * 68, to: (index + 1) * 68 });
      });
      return { busy: "false", alert: null, top, rows, gaps } satisfies ListPage;
    },
    async scroll(next) {
      top = next;
      scrolls.push(next);
    },
  };
  return { list, scrolls, at: () => top };
}

it("reads every row once and in order, and leaves the list where it was", async () => {
  const { list, at } = windowed([3, 200, 479]);
  const { busy, alert, rows } = await readWholeList(list);
  expect({ busy, alert }).toEqual({ busy: "false", alert: null });
  expect(rows.map(({ title }) => title)).toEqual(titles);
  expect(rows[0]).toEqual({ id: "0", title: "Bench 0", status: "open" });
  expect(at()).toBe(1700);
});

it("does not scroll a list that is drawn whole", async () => {
  const scrolls: number[] = [];
  const rows = [{ id: "1", title: "One", status: "open", at: 0 }];
  const list: ListWindow = {
    page: async () => ({ busy: "false", alert: null, top: 0, rows, gaps: [] }),
    scroll: async (top) => scrolls.push(top),
  };
  expect((await readWholeList(list)).rows).toEqual([
    { id: "1", title: "One", status: "open" },
  ]);
  expect(await revealRow(list, "Two")).toBe(false);
  expect(scrolls).toEqual([]);
});

it("scrolls to a row that is not in the page, and says when there is none", async () => {
  const { list, scrolls } = windowed();
  expect(await revealRow(list, "Bench 25")).toBe(true);
  expect(scrolls).toEqual([]);
  expect(await revealRow(list, "Bench 400")).toBe(true);
  expect((await list.page()).rows.map(({ title }) => title)).toContain(
    "Bench 400",
  );
  expect(await revealRow(list, "Bench 480")).toBe(false);
});
