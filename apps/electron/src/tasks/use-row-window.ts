import {
  type FocusEvent,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Task } from "./commands.ts";
import {
  firstSpan,
  groupTops,
  type ListSpan,
  listSpan,
  type RowItem,
  windowedFrom,
  windowRows,
} from "./row-window.ts";

type Group = { readonly name: string; readonly rows: readonly Task[] };

/**
 * The rows of each group to draw. The list is drawn whole when it is short, or when nothing it stands in scrolls. The row that last
 * had the keyboard is always drawn, so moving the window never takes focus away and focus can always go back to it.
 */
export function useRowWindow(
  groups: readonly Group[],
  collapsed: ReadonlySet<string>,
  end: RefObject<HTMLElement | null>,
  kept: readonly (Task["id"] | string | undefined)[],
) {
  const total = groups.reduce(
    (sum, { name, rows }) => sum + (collapsed.has(name) ? 0 : rows.length),
    0,
  );
  const long = total > windowedFrom;
  const [span, setSpan] = useState<ListSpan | "whole">(firstSpan);
  const [focused, setFocused] = useState<string>();
  const measure = useRef<() => void>(undefined);

  useLayoutEffect(() => {
    if (!long) return;
    const scroller = end.current?.closest<HTMLElement>(".task-search-result");
    if (!scroller) {
      setSpan("whole");
      return;
    }
    const update = () => {
      const first = scroller.querySelector(".task-group");
      // A hidden list has no size; it is measured again when it is shown.
      if (!first || scroller.clientHeight === 0) return;
      const next = listSpan(
        scroller.getBoundingClientRect().top -
          first.getBoundingClientRect().top,
        scroller.clientHeight,
      );
      setSpan((now) =>
        now !== "whole" && now.from === next.from && now.to === next.to
          ? now
          : next,
      );
    };
    measure.current = update;
    const resized = new ResizeObserver(update);
    resized.observe(scroller);
    scroller.addEventListener("scroll", update, { passive: true });
    return () => {
      measure.current = undefined;
      resized.disconnect();
      scroller.removeEventListener("scroll", update);
    };
  }, [long, end]);

  // Another result, or a group folded or opened, can move the list under the person without a scroll.
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is drawn, not what is read here, is what moves the list
  useLayoutEffect(() => measure.current?.(), [groups, collapsed]);

  const onFocus = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      if (!long) return;
      const row = event.target.closest("[data-task-id]");
      setFocused(row?.getAttribute("data-task-id") ?? undefined);
    },
    [long],
  );

  const whole = !long || span === "whole";
  const tops = whole
    ? []
    : groupTops(
        groups.map(({ name, rows }) => (collapsed.has(name) ? 0 : rows.length)),
      );
  const keep = new Set<string | undefined>([focused, ...kept]);
  return {
    onFocus,
    itemsOf(index: number): readonly RowItem<Task>[] | undefined {
      const top = tops[index];
      const group = groups[index];
      return whole || top === undefined || !group
        ? undefined
        : windowRows(group.rows, top, span, ({ id }) => keep.has(id));
    },
  };
}
