import { Button } from "@ui-sdk/react/button";
import { type Ref, useEffect, useRef } from "react";
import { HiddenValue } from "../shell/hidden-value.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { Task } from "./commands.ts";
import { ConflictRows } from "./conflict-fields.tsx";
import {
  type ConflictField,
  type ConflictReference,
  conflictNotice,
  startLabel,
} from "./conflict-guard.ts";

// The Current Task section of the editor when a refusal named a newer accepted
// Version. It says what happened and that the draft was not sent; Review conflict
// loads the latest accepted values and the fields the draft would write into the
// comparison, and Start from Version N makes that Version the form's base (the
// Conflict resolution view, P1 6886134b, will add Your change against Latest accepted).
export function TaskConflict({
  latest,
  fields,
  seen,
  headingRef,
  onReview,
  onStart,
  profiler,
}: {
  latest: Task;
  fields: readonly ConflictField[];
  seen: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  onReview: () => void;
  onStart: () => void;
  profiler?: ShellProfiler | undefined;
}) {
  const section = useRef<HTMLElement>(null);
  const review = useRef<HTMLButtonElement>(null);
  const version = latest.version;
  // A refusal lands where the person was not looking: bring the section into view, and put
  // focus on Review conflict. Once reviewed the editor moves focus to the heading.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new Version or a review is a new note
  useEffect(() => {
    section.current?.scrollIntoView({ block: "nearest" });
    if (!seen) review.current?.focus({ preventScroll: true });
  }, [version, seen]);
  return (
    <section className="task-conflict" aria-label="Current Task" ref={section}>
      <h3 ref={headingRef} tabIndex={-1}>
        Current Task
      </h3>
      <p role="alert" id="task-conflict-reason">
        {conflictNotice(latest, seen)}
      </p>
      <div className="task-conflict-actions">
        {seen ? (
          <Button type="button" data-variant="solid" onClick={onStart}>
            {startLabel(latest)}
          </Button>
        ) : (
          <Button ref={review} type="button" onClick={onReview}>
            Review conflict
          </Button>
        )}
      </div>
      {seen && (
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
          {fields.length > 0 && (
            <ConflictRows
              label="Your changes"
              version={latest.version}
              fields={fields}
              profiler={profiler}
            />
          )}
        </>
      )}
    </section>
  );
}

// After Start from Version N: the form holds the latest accepted values, and the draft it
// replaced stays here, read only, so it can be re-applied by hand. Nothing in it is sent.
export function TaskReference({
  reference,
  headingRef,
  profiler,
}: {
  reference: ConflictReference;
  headingRef: Ref<HTMLHeadingElement>;
  profiler?: ShellProfiler | undefined;
}) {
  return (
    <section
      className="task-conflict"
      data-started=""
      aria-label="Your earlier changes"
    >
      <h3 ref={headingRef} tabIndex={-1}>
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
