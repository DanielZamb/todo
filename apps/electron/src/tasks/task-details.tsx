import {
  type Task,
  type TaskDisplayField,
  taskDisplayFields,
} from "@todo/contract";
import { type ComponentProps, useRef } from "react";
import { Icon } from "../shell/icons.tsx";
import { TaskDetailsValue } from "./task-details-values.tsx";
import { compactFieldOf } from "./task-editor-fields.ts";
import type { CompactField } from "./task-editor-state.ts";
import "./task-details.css";

const detailGroups = new Map<TaskDisplayField["group"], TaskDisplayField[]>();
for (const field of taskDisplayFields.toSorted((a, b) => a.order - b.order)) {
  if (field.group === "Lead") continue;
  const group = detailGroups.get(field.group) ?? [];
  group.push(field);
  detailGroups.set(field.group, group);
}

// A hidden text value with nothing to hide (an empty External id) is not drawn.
const emptyReveal = (
  field: TaskDisplayField,
  task: Task,
  values?: ComponentProps<typeof TaskDetailsValue>["values"],
) =>
  field.kind === "text" &&
  field.reveal &&
  !task[field.key] &&
  !(field.key === "external_id" && values?.external_id);

export function TaskDetails({
  activeField,
  omit = [],
  ...props
}: Omit<
  ComponentProps<typeof TaskDetailsValue>,
  "field" | "returnRecurrenceFocus"
> & {
  activeField?: CompactField | null;
  // Groups drawn elsewhere: Wide draws Attachments as a tab of the detail panel.
  omit?: readonly TaskDisplayField["group"][];
}) {
  const whenHeading = useRef<HTMLHeadingElement>(null);
  return (
    <div className="task-details">
      {Array.from(detailGroups)
        .filter(([group]) => !omit.includes(group))
        .map(([group, fields]) => (
          <section key={group} aria-label={group} data-group={group}>
            {group === "When" ? (
              <h3 ref={whenHeading} tabIndex={-1}>
                {group}
              </h3>
            ) : (
              <h3>{group}</h3>
            )}
            <dl>
              {fields.map((field) => {
                if (emptyReveal(field, props.task, props.values)) return null;
                const compact = compactFieldOf.get(field.key);
                return (
                  <div
                    key={field.key}
                    data-field={compact}
                    data-active={compact === activeField || undefined}
                    tabIndex={compact === activeField ? -1 : undefined}
                  >
                    <dt
                      className={
                        field.kind === "attachments" ? "sr-only" : undefined
                      }
                    >
                      {compact === "recurrence" ? (
                        <Icon name="recurrence" />
                      ) : null}
                      {field.label}
                    </dt>
                    <dd
                      className={
                        field.kind === "attachments"
                          ? "task-detail-attachments"
                          : undefined
                      }
                    >
                      <TaskDetailsValue
                        field={field}
                        returnRecurrenceFocus={() => whenHeading.current}
                        {...props}
                      />
                    </dd>
                  </div>
                );
              })}
            </dl>
          </section>
        ))}
    </div>
  );
}
