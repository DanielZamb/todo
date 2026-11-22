import {
  type Task,
  type TaskDisplayField,
  taskDisplayFields,
} from "@todo/contract";
import type { ComponentProps } from "react";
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
const emptyReveal = (field: TaskDisplayField, task: Task) =>
  field.kind === "text" && field.reveal && !task[field.key];

export function TaskDetails({
  activeField,
  ...props
}: Omit<ComponentProps<typeof TaskDetailsValue>, "field"> & {
  activeField?: CompactField | null;
}) {
  return (
    <div className="task-details">
      {Array.from(detailGroups, ([group, fields]) => (
        <section key={group} aria-label={group} data-group={group}>
          <h3>{group}</h3>
          <dl>
            {fields.map((field) => {
              if (emptyReveal(field, props.task)) return null;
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
                    {field.label}
                  </dt>
                  <dd
                    className={
                      field.kind === "attachments" &&
                      props.task[field.key]?.length
                        ? "task-detail-attachments"
                        : undefined
                    }
                  >
                    <TaskDetailsValue field={field} {...props} />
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
