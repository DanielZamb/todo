import { Button } from "@ui-sdk/react/button";
import { type Ref, useEffect, useRef } from "react";
import type { ShellProfiler } from "../shell/interaction.ts";
import { ConflictRows } from "./conflict-fields.tsx";
import {
  type ConflictReference,
  type ConflictRule,
  conflictNotice,
  startLabel,
} from "./conflict-guard.ts";
import type { SeriesConflict } from "./series-recurrence.tsx";

// Press-safe: an aria-disabled button stays focusable and refuses the press.
export function press(allowed: boolean, act: (event: Event) => void) {
  return (event: { preventDefault(): void; nativeEvent: Event }) => {
    event.preventDefault();
    if (allowed) act(event.nativeEvent);
  };
}

// The block's one action: Review conflict, then once reviewed Start from Version N. It holds no
// state, so a press is read straight off the element it returns (series-dialog.test.tsx).
export function ConflictActions({
  conflict,
  onStart,
  actionRef,
}: {
  conflict: SeriesConflict;
  onStart: () => void;
  actionRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <div className="series-conflict-actions">
      {conflict.reviewed ? (
        <Button
          ref={actionRef}
          type="button"
          data-variant="solid"
          onClick={press(true, onStart)}
        >
          {startLabel(conflict)}
        </Button>
      ) : (
        <Button
          ref={actionRef}
          type="button"
          onClick={press(true, () => conflict.review())}
        >
          Review conflict
        </Button>
      )}
    </div>
  );
}

// The conflict, said first in the dialog (under the title, ahead of the controls) with its one
// action beside it, so in Compact, where the dialog is a single scroll, neither sits below the
// fold. A refusal that named a newer accepted Version shows what happened and Review conflict;
// once reviewed it shows the comparison and Start from Version N, which sends nothing; after
// Start it keeps the earlier draft, read only, as the reference.
export function SeriesConflictBlock({
  conflict,
  reference,
  rule,
  onStart,
  profiler,
}: {
  conflict: SeriesConflict | undefined;
  reference: ConflictReference | undefined;
  // The draft's rule against the latest accepted one; a new Series has none.
  rule: ConflictRule | undefined;
  onStart: () => void;
  profiler?: ShellProfiler | undefined;
}) {
  const block = useRef<HTMLElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const version = conflict?.version;
  const reviewed = conflict?.reviewed;
  const started = reference !== undefined && conflict === undefined;
  // A refusal lands where the person was not looking (Save Series is at the bottom of a Compact
  // dialog, the note at the top): bring the note into view and put focus on its one action, Review
  // conflict and then Start from Version N. After Start, focus the reference's heading.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new Version or a review is a new note
  useEffect(() => {
    if (version === undefined) return;
    block.current?.scrollIntoView({ block: "nearest" });
    action.current?.focus({ preventScroll: true });
  }, [version, reviewed]);
  useEffect(() => {
    if (!started) return;
    block.current?.scrollIntoView({ block: "nearest" });
    heading.current?.focus({ preventScroll: true });
  }, [started]);
  if (conflict)
    return (
      <section
        className="series-conflict-block"
        aria-label="Conflict"
        ref={block}
      >
        <p className="series-alert" role="alert" id="series-conflict-reason">
          {conflictNotice(conflict, conflict.reviewed)}
        </p>
        <ConflictActions
          conflict={conflict}
          onStart={onStart}
          actionRef={action}
        />
        {conflict.reviewed && (
          <ConflictRows
            label="Conflict comparison"
            version={conflict.version}
            fields={conflict.fields}
            rule={rule}
            profiler={profiler}
          />
        )}
      </section>
    );
  if (!reference) return null;
  return (
    <section
      className="series-conflict-block"
      data-started=""
      aria-label="Your earlier changes"
      ref={block}
    >
      <h3 ref={heading} tabIndex={-1}>
        Started from Version {reference.version}
      </h3>
      <p>
        The form now holds Version {reference.version}. Your earlier changes
        stay here for reference and are not sent.
      </p>
      <ConflictRows
        label="Your earlier changes"
        version={reference.version}
        fields={reference.fields}
        rule={reference.rule}
        earlier
        profiler={profiler}
      />
    </section>
  );
}
