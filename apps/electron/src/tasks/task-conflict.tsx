import { Button } from "@ui-sdk/react/button";
import type { Ref } from "react";
import { HiddenValue } from "../shell/hidden-value.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { Task } from "./commands.ts";
import { conflictNotice } from "./conflict-guard.ts";

// The Current Task section of the editor when a refusal named a newer accepted
// Version. It says what happened and that the draft was not sent; Review conflict
// loads the latest accepted values into the comparison (the Conflict resolution view,
// P1 6886134b, will replace it with Your change against Latest accepted).
export function TaskConflict({
  latest,
  reason,
  seen,
  headingRef,
  onReview,
  profiler,
}: {
  latest: Task;
  reason: string | undefined;
  seen: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  onReview: () => void;
  profiler?: ShellProfiler | undefined;
}) {
  return (
    <section className="task-conflict" aria-label="Current Task">
      <h3 ref={headingRef} tabIndex={-1}>
        Current Task
      </h3>
      <p role="alert" id="task-conflict-reason">
        {reason} {conflictNotice(latest)}
      </p>
      {seen ? (
        <>
          <dl>
            <dt>Title</dt>
            <dd>{latest.title}</dd>
            <dt>Status</dt>
            <dd>{latest.status}</dd>
            <dt>Version</dt>
            <dd>{latest.version}</dd>
            <dt>Priority</dt>
            <dd>{latest.priority}</dd>
          </dl>
          {latest.description && (
            <HiddenValue
              label="Current description"
              value={latest.description}
              profiler={profiler}
            />
          )}
        </>
      ) : (
        <Button type="button" onClick={onReview}>
          Review conflict
        </Button>
      )}
    </section>
  );
}
