import { type TaskDisplayField, taskDisplayFields } from "@todo/contract";
import { type ComponentProps, useRef } from "react";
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
  props: Omit<
    ComponentProps<typeof TaskDetailsValue>,
    "field" | "returnRecurrenceFocus"
  >,
) {
  const whenHeading = useRef<HTMLHeadingElement>(null);
  return (
    <div className="task-details">
      {Array.from(detailGroups, ([group, fields]) => (
        <section key={group} aria-label={group}>
          {group === "When" ? (
            <h3 ref={whenHeading} tabIndex={-1}>
              {group}
            </h3>
          ) : (
            <h3>{group}</h3>
          )}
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
                  <TaskDetailsValue
                    field={field}
                    returnRecurrenceFocus={() => whenHeading.current}
                    {...props}
                  />
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
