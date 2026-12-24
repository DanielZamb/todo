import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { Schema } from "effect";

// A long Task list keeps in the page only the rows near the screen; an `aria-hidden` list item as high as the rows it stands for
// takes their place. Whoever checks the whole list, or opens a row far down it, scrolls to it first, as a person does.

export type ListRow = {
  readonly id: string;
  readonly title: string;
  readonly status: string;
};
export type ListPage = {
  readonly busy: string | null;
  readonly alert: string | null;
  readonly top: number;
  /** `at` is in pixels from the start of the list, as are the two ends of a gap. */
  readonly rows: readonly (ListRow & { readonly at: number })[];
  readonly gaps: readonly { readonly from: number; readonly to: number }[];
};
export type ListWindow = {
  readonly page: () => Promise<ListPage>;
  readonly scroll: (top: number) => Promise<unknown>;
};

const region = `document.querySelector(".task-search-result")`;

const pageExpression = (rows: string) => `(() => {
  const region = ${region};
  const view = ${rows};
  if (!region) return { ...view, top: 0, gaps: [] };
  const start = region.getBoundingClientRect().top - region.scrollTop;
  const drawn = Array.from(region.querySelectorAll(".task-row"));
  return {
    ...view,
    top: region.scrollTop,
    rows: view.rows.map((row, index) => ({
      ...row, at: Math.round(drawn[index].getBoundingClientRect().top - start),
    })),
    gaps: Array.from(region.querySelectorAll('.task-group li[aria-hidden="true"]'), gap => {
      const { top, bottom } = gap.getBoundingClientRect();
      return { from: Math.round(top - start), to: Math.round(bottom - start) };
    }),
  };
})()`;

/** `rows` is the page expression that reads the rows drawn now. */
export const listWindow = (
  query: (expression: string) => Promise<Schema.Json>,
  rows: string,
): ListWindow => ({
  page: async () => (await query(pageExpression(rows))) as unknown as ListPage,
  scroll: (top) =>
    query(`(() => { ${region}.scrollTop = ${top}; return null; })()`),
});

/** The page once nothing is missing at `at`: the window follows a scroll within a frame or two. */
async function drawnAt(list: ListWindow, at: number) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const page = await list.page();
    if (!page.gaps.some(({ from, to }) => from <= at && at < to)) return page;
    await delay(20);
  }
  assert.fail(`The Task list drew nothing at ${at}px.`);
}

/** Scrolls the list from its start until `visit` has seen enough or everything. */
async function sweep(
  list: ListWindow,
  first: ListPage,
  visit: (page: ListPage) => boolean,
) {
  if (visit(first) || first.gaps.length === 0) return;
  let seen = 0;
  if (first.top > 0) await list.scroll(0);
  for (;;) {
    const page = await drawnAt(list, seen);
    if (visit(page)) return;
    const next = page.gaps.find(({ to }) => to > seen);
    if (!next) return;
    seen = next.from;
    await list.scroll(seen);
  }
}

/** Every row of the list in order, however many of them are in the page. The list is left where it was. */
export async function readWholeList(list: ListWindow) {
  const first = await list.page();
  const { busy, alert, top } = first;
  const found = new Map<number, ListRow>();
  await sweep(list, first, ({ rows }) => {
    for (const { at, id, title, status } of rows)
      found.set(at, { id, title, status });
    return false;
  });
  if (first.gaps.length > 0) await list.scroll(top);
  return {
    busy,
    alert,
    rows: [...found].sort(([a], [b]) => a - b).map(([, row]) => row),
  };
}

/** Scrolls until the row of the Task with this title is in the page; false when the list has none. */
export async function revealRow(list: ListWindow, title: string) {
  let found = false;
  await sweep(list, await list.page(), ({ rows }) => {
    found = rows.some((row) => row.title === title);
    return found;
  });
  return found;
}
