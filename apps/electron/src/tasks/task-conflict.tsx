import { Button } from "@ui-sdk/react/button";
import { type Ref, useEffect, useRef } from "react";
import { Icon } from "../shell/icons.tsx";
import type { Task } from "./commands.ts";
import { conflictNotice } from "./conflict-guard.ts";
import { revealConflictNote } from "./conflict-scroll.ts";
import { type Resolution, resolvedTail } from "./conflict-view-model.ts";

// The Current Task section of the editor while a refusal named a newer accepted Version. It says what
// happened and that the draft was not sent, and its one action, Review conflict, opens the Conflict
// resolution view (conflict-view.tsx). A refusal lands where the person was not looking: bring the
// section into view and put focus on the action.
export function TaskConflict({
  latest,
  reviewRef,
  onReview,
}: {
  latest: Task;
  reviewRef: Ref<HTMLButtonElement>;
  onReview: (event?: Event) => void;
}) {
  const section = useRef<HTMLElement>(null);
  const version = latest.version;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new Version is a new note
  useEffect(() => {
    revealConflictNote(section.current);
  }, [version]);
  return (
    <section className="task-conflict" aria-label="Conflict" ref={section}>
      <p role="alert" id="task-conflict-reason">
        {conflictNotice(latest)}
      </p>
      <div className="task-conflict-actions">
        <Button
          ref={reviewRef}
          type="button"
          onClick={(event) => onReview(event.nativeEvent)}
        >
          Review conflict
        </Button>
      </div>
    </section>
  );
}

// Said once a resolution settled: what was kept, as the Task details' status, with Dismiss. The wrapper is always there so a
// screen reader hears the sentence appear.
export function ResolvedNotice({
  version,
  kind,
  onDismiss,
}: {
  version: number;
  kind: Resolution | undefined;
  onDismiss: () => void;
}) {
  return (
    <div className="task-resolved-live" role="status">
      {kind !== undefined && (
        <div className="task-resolved">
          <Icon name="check" />
          <p>
            <strong>Conflict resolved.</strong> {resolvedTail(version, kind)}
          </p>
          <Button type="button" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      )}
    </div>
  );
}
