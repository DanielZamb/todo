import {
  type UIEvent,
  useCallback,
  useState,
  useSyncExternalStore,
} from "react";

// A long list of rows whose heights are not known (M9 f3c93e6d): it starts with the first rows and takes more as its end comes near,
// by scrolling or by the keyboard, which scrolls. A Dependency toggle holds every row, and holding 480 of them took ten times as long
// as holding the ones on screen, and 60 of them still took twice as long as the 20 or so a window shows.

export const growingStep = 60;
const nearEnd = 800;
/** The least a Dependency row measures (dependency-dialog.css). */
const leastRowHeight = 44;

/**
 * How many rows a list starts with in a window this high. They are always
 * taller together than the window, so there is an end to scroll towards.
 */
export const rowsToFill = (windowHeight: number) =>
  Math.min(growingStep, Math.ceil(windowHeight / leastRowHeight) + 1);

const onResize = (changed: () => void) => {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
};
const firstRows = () => rowsToFill(window.innerHeight);
const firstRowsOnServer = () => growingStep;

/** How many rows to draw now that the list is scrolled to `end` of `height` pixels. */
export const grownTo = (
  shown: number,
  total: number,
  end: number,
  height: number,
) => (shown < total && height - end < nearEnd ? shown + growingStep : shown);

/** `list` names what is listed: another list starts from its first rows again. */
export function useGrowingList(total: number, list: string) {
  const first = useSyncExternalStore(onResize, firstRows, firstRowsOnServer);
  const [grown, setGrown] = useState({ list, shown: 0 });
  const shown = grown.list === list ? Math.max(grown.shown, first) : first;
  const onScroll = useCallback(
    ({ currentTarget }: UIEvent<HTMLElement>) => {
      const { scrollTop, clientHeight, scrollHeight } = currentTarget;
      const next = grownTo(
        shown,
        total,
        scrollTop + clientHeight,
        scrollHeight,
      );
      if (next !== shown) setGrown({ list, shown: next });
    },
    [list, shown, total],
  );
  return { shown: Math.min(shown, total), onScroll };
}
