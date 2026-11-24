import { Button } from "@ui-sdk/react/button";
import { useEffect, useRef } from "react";
import { conflictNotice } from "./conflict-guard.ts";
import { revealConflictNote } from "./conflict-scroll.ts";
import type { SeriesConflict } from "./series-recurrence.tsx";

// Press-safe: an aria-disabled button stays focusable and refuses the press.
export function press(allowed: boolean, act: (event: Event) => void) {
  return (event: { preventDefault(): void; nativeEvent: Event }) => {
    event.preventDefault();
    if (allowed) act(event.nativeEvent);
  };
}

// The conflict, said first in the dialog (under the title, ahead of the controls) with its one
// action beside it, so in Compact, where the dialog is a single scroll, neither sits below the
// fold. A refusal lands where the person was not looking (Save Series is at the bottom of a Compact
// dialog, the note at the top): bring the note into view and put focus on Review conflict, which
// opens the Conflict resolution view in the dialog (conflict-view.tsx).
export function SeriesConflictNotice({
  conflict,
  onReview,
}: {
  conflict: SeriesConflict;
  onReview: (event: Event) => void;
}) {
  const block = useRef<HTMLElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const version = conflict.latest.version;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new Version is a new note
  useEffect(() => {
    revealConflictNote(block.current);
    action.current?.focus({ preventScroll: true });
  }, [version]);
  return (
    <section
      className="series-conflict-block"
      aria-label="Conflict"
      ref={block}
    >
      <p className="series-alert" role="alert" id="series-conflict-reason">
        {conflictNotice(conflict.latest)}
      </p>
      <div className="series-conflict-actions">
        <Button ref={action} type="button" onClick={press(true, onReview)}>
          Review conflict
        </Button>
      </div>
    </section>
  );
}
