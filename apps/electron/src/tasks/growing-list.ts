import { type UIEvent, useCallback, useState } from "react";

// A long list of rows whose heights are not known (M9 f3c93e6d): it starts with the first rows and takes more as its end comes near,
// by scrolling or by the keyboard, which scrolls. A Dependency toggle holds every row, and holding 480 of them took ten times as long
// as holding the ones on screen.

export const growingStep = 60;
const nearEnd = 800;

/** How many rows to draw now that the list is scrolled to `end` of `height` pixels. */
export const grownTo = (
  shown: number,
  total: number,
  end: number,
  height: number,
) => (shown < total && height - end < nearEnd ? shown + growingStep : shown);

/** `list` names what is listed: another list starts from its first rows again. */
export function useGrowingList(total: number, list: string) {
  const [grown, setGrown] = useState({ list, shown: growingStep });
  const shown = grown.list === list ? grown.shown : growingStep;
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
