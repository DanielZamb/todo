import { Button } from "@ui-sdk/react/button";
import { type ReactNode, useState } from "react";

/** How many more rows one press shows: a list of thousands never draws whole. */
const moreRows = 50;

/** What a list of `total` rows shows, and what its button does next; no button when everything fits. */
export function moreListView(total: number, first: number, extra: number) {
  // One row over is shown rather than hidden behind a button of the same height.
  if (total <= first + 1) return { shown: total, label: undefined };
  const shown = Math.min(total, first + extra);
  const left = total - shown;
  return {
    shown,
    label:
      left === 0
        ? "Show fewer"
        : left <= moreRows
          ? `Show all ${total}`
          : `Show ${moreRows} more of ${total}`,
  };
}

/** A list that starts with its first rows and shows the rest on request. */
export function MoreList<Item>({
  items,
  first,
  name,
  ordered = false,
  className,
  children,
}: {
  readonly items: readonly Item[];
  readonly first: number;
  /** What the list holds, for the button's accessible name. */
  readonly name: string;
  readonly ordered?: boolean;
  readonly className?: string;
  readonly children: (item: Item, index: number) => ReactNode;
}) {
  const [extra, setExtra] = useState(0);
  const { shown, label } = moreListView(items.length, first, extra);
  const List = ordered ? "ol" : "ul";
  return (
    <>
      <List className={className}>{items.slice(0, shown).map(children)}</List>
      {label && (
        <Button
          type="button"
          className="more-list-toggle"
          aria-expanded={shown === items.length}
          aria-label={`${label}: ${name}`}
          onClick={() =>
            setExtra(shown === items.length ? 0 : extra + moreRows)
          }
        >
          {label}
        </Button>
      )}
    </>
  );
}
