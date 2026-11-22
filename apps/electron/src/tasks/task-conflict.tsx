import { Button } from "@ui-sdk/react/button";
import { type Ref, useEffect, useRef } from "react";
import type { Task } from "./commands.ts";
import { conflictNotice } from "./conflict-guard.ts";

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
  onReview: () => void;
}) {
  const section = useRef<HTMLElement>(null);
  const version = latest.version;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new Version is a new note
  useEffect(() => {
    section.current?.scrollIntoView({ block: "nearest" });
  }, [version]);
  return (
    <section className="task-conflict" aria-label="Conflict" ref={section}>
      <p role="alert" id="task-conflict-reason">
        {conflictNotice(latest)}
      </p>
      <div className="task-conflict-actions">
        <Button ref={reviewRef} type="button" onClick={onReview}>
          Review conflict
        </Button>
      </div>
    </section>
  );
}
