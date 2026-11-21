import { type TaskDisplayField, taskDisplayFields } from "@todo/contract";
import type { ComponentProps } from "react";
import { TaskDetailsValue } from "./task-details-values.tsx";
import "./task-details.css";

const detailGroups = new Map<TaskDisplayField["group"], TaskDisplayField[]>();
for (const field of taskDisplayFields.toSorted((a, b) => a.order - b.order)) {
  if (field.group === "Lead") continue;
  const group = detailGroups.get(field.group) ?? [];
  group.push(field);
  detailGroups.set(field.group, group);
}

export function TaskDetails(
  props: Omit<ComponentProps<typeof TaskDetailsValue>, "field">,
) {
  return (
    <div className="task-details">
      {Array.from(detailGroups, ([group, fields]) => (
        <section key={group} aria-label={group}>
          <h3>{group}</h3>
          <dl>
            {fields.map((field) => (
              <div key={field.key}>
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
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
