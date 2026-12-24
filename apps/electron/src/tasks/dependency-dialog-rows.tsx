import { Button } from "@ui-sdk/react/button";
import { Checkbox } from "@ui-sdk/react/checkbox";
import { Label } from "@ui-sdk/react/label";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { memo } from "react";
import { MatchText } from "../search/match-text.tsx";
import { Icon, iconElement } from "../shell/icons.tsx";

const checkIcon = iconElement("check");

import type { Task } from "./commands.ts";
import type { DependencyDirection } from "./dependency-choices.ts";
import type { DependencyDialogState } from "./dependency-dialog-state.ts";
import {
  attemptedLine,
  type FailureView,
  failureRole,
} from "./dependency-presentation.ts";

export const DependencyDirectionControl = memo(
  function DependencyDirectionControl({
    direction,
    onDirection,
  }: {
    readonly direction: DependencyDirection;
    readonly onDirection: (next: DependencyDirection) => void;
  }) {
    return (
      <SegmentedControl
        aria-label="Dependency direction"
        value={direction}
        onValueChange={(next) => {
          if (next === "dependsOn" || next === "blocks") onDirection(next);
        }}
      >
        <SegmentedControlIndicator />
        <SegmentedControlItem value="dependsOn">
          Depends on
        </SegmentedControlItem>
        <SegmentedControlItem value="blocks">Blocks</SegmentedControlItem>
      </SegmentedControl>
    );
  },
);

export const DependencyChoiceRow = memo(function DependencyChoiceRow({
  task,
  checked,
  pending,
  disabled,
  attempted,
  attemptRole,
  matches,
  names,
  meta,
  position,
  setSize,
  onToggle,
}: {
  readonly task: Task;
  readonly checked: boolean;
  readonly pending: boolean;
  readonly disabled: boolean;
  readonly attempted: boolean;
  readonly attemptRole: ReturnType<typeof failureRole> | undefined;
  readonly matches: Parameters<typeof MatchText>[0]["matches"];
  readonly names: string;
  readonly meta: string;
  /** Said only when the list draws some of its rows. */
  readonly position?: number | undefined;
  readonly setSize?: number | undefined;
  readonly onToggle: (
    candidate: Task,
    checked: boolean,
    event: Event | undefined,
  ) => void;
}) {
  return (
    <li aria-posinset={position} aria-setsize={setSize}>
      <Label
        className="dependency-choice"
        data-pending={pending || undefined}
        aria-busy={pending || undefined}
      >
        <Checkbox
          data-testid={`dependency-choice-${task.id}`}
          aria-labelledby={`${names}-title-${task.id}`}
          aria-describedby={`${names}-meta-${task.id}`}
          checked={checked}
          readOnly={disabled}
          aria-disabled={disabled ? "true" : undefined}
          aria-invalid={attempted || undefined}
          data-disabled={disabled ? "" : undefined}
          data-failure-role={attemptRole}
          onCheckedChange={(next, details) => {
            if (!disabled) onToggle(task, next === true, details.event);
          }}
        >
          {checked && (
            <span data-slot="checkbox-indicator" aria-hidden="true">
              {checkIcon}
            </span>
          )}
        </Checkbox>
        <span className="dependency-choice-text">
          <span
            className="dependency-choice-title"
            id={`${names}-title-${task.id}`}
          >
            <MatchText text={task.title} field="title" matches={matches} />
          </span>
          <span
            className="dependency-choice-meta"
            id={`${names}-meta-${task.id}`}
          >
            {meta}
          </span>
        </span>
        {pending && (
          <span className="dependency-choice-busy" role="status">
            Updating
          </span>
        )}
      </Label>
    </li>
  );
});

// A write that did not settle: what happened to which Task, why, and the Tasks the reason names. A Conflict is answered by
// Reload, which draws the Task as it is now; the others are dismissed.
export function Failure({
  view,
  attempted,
  onReload,
  onDismiss,
}: {
  view: FailureView;
  attempted: DependencyDialogState["attempted"];
  onReload: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      className="dependency-failure"
      data-kind={view.kind}
      data-role={failureRole(view.kind)}
    >
      <p>
        {attempted && (
          <span
            className="dependency-failure-attempted"
            title={attempted.task.title}
          >
            {attemptedLine(attempted.action, attempted.task.title)}{" "}
          </span>
        )}
        <span>{view.message}</span>
      </p>
      {view.advice && <p>{view.advice}</p>}
      {view.witnesses.length > 0 && (
        <ol className="dependency-witness" data-loop={view.loop}>
          {view.witnesses.map(({ id, title, status }, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a loop names the same Task twice, once as its start and once as its end
            <li key={`${id}:${index}`} title={title}>
              {view.loop && index > 0 && <span aria-hidden="true">→ </span>}
              {title}
              {status && ` · ${status === "cancelled" ? "Cancelled" : status}`}
            </li>
          ))}
        </ol>
      )}
      {view.kind === "conflict" ? (
        <Button
          type="button"
          data-testid="dependency-reload"
          onClick={onReload}
        >
          Reload
        </Button>
      ) : (
        <Button
          type="button"
          className="dependency-failure-dismiss"
          aria-label="Dismiss"
          onClick={onDismiss}
        >
          <Icon name="close" />
        </Button>
      )}
    </div>
  );
}
