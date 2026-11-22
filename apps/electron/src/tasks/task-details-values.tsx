import type { ProfileSnapshot } from "@todo/client-core";
import type { SeriesRule, Task, TaskDisplayField } from "@todo/contract";
import { HiddenValue } from "../shell/hidden-value.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { SeriesRecurrence } from "./series-recurrence.tsx";
import { TaskTimeValue } from "./task-time-value.tsx";

type Context = Pick<ProfileSnapshot["catalog"], "projects" | "tags">;
const missing = "—";

function TextValue({
  label,
  value,
  reveal,
  profiler,
}: {
  label: string;
  value: string | null | undefined;
  reveal: boolean;
  profiler?: ShellProfiler;
}) {
  if (value == null || value === "") return missing;
  return reveal ? (
    <HiddenValue
      label={label}
      value={value}
      profiler={profiler}
      showLabel={false}
    />
  ) : (
    value
  );
}

function PriorityValue({ value }: { value: Task["priority"] }) {
  return (
    <span className="task-detail-priority" data-priority={value}>
      {value}
    </span>
  );
}

function ProjectValue({
  value,
  projects,
}: {
  value: Task["project_id"];
  projects: Context["projects"];
}) {
  return value == null
    ? missing
    : (projects.find(({ id }) => id === value)?.name ?? value);
}

function TagsValue({
  value,
  tags,
}: {
  value: Task["tags"];
  tags: Context["tags"];
}) {
  return value.length === 0 ? (
    missing
  ) : (
    <ul className="task-detail-tags" aria-label="Tags">
      {value.map((id) => (
        <li key={id}>{tags.find((tag) => tag.id === id)?.name ?? id}</li>
      ))}
    </ul>
  );
}

function NumberValue({ value }: { value: number | null | undefined }) {
  return value ?? missing;
}

function MinutesValue({ value }: { value: number | null }) {
  return value == null ? missing : <>{value} min</>;
}

function AttachmentsValue({
  value,
  reveal,
  profiler,
}: {
  value: Task["attachments"];
  reveal: boolean;
  profiler?: ShellProfiler;
}) {
  if (!value?.length) return missing;

  return (
    <dl>
      {value.map((attachment, index) => {
        const target =
          attachment.kind === "link" ? attachment.url : attachment.path;
        const name =
          attachment.label ?? attachment.name ?? `Attachment ${index + 1}`;
        return (
          <div key={attachment.id}>
            <dt>{name}</dt>
            <dd>
              {reveal ? (
                <HiddenValue
                  label={name}
                  value={target}
                  profiler={profiler}
                  showLabel={false}
                />
              ) : (
                target
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function TaskDetailsValue({
  field,
  task,
  catalog,
  profiler,
  seriesRule,
  returnRecurrenceFocus,
}: {
  field: TaskDisplayField;
  task: Task;
  catalog: Context;
  profiler?: ShellProfiler;
  seriesRule?: SeriesRule;
  returnRecurrenceFocus: () => HTMLElement | null;
}) {
  switch (field.kind) {
    case "text":
      return (
        <TextValue
          label={field.label}
          value={task[field.key]}
          reveal={field.reveal}
          profiler={profiler}
        />
      );
    case "time":
      return <TaskTimeValue value={task[field.key]} />;
    case "occurrence": {
      const occurrence = task[field.key];
      return (
        <>
          {occurrence ? (
            <TaskTimeValue
              value={occurrence.time ?? { kind: "date", date: occurrence.date }}
            />
          ) : (
            !seriesRule && missing
          )}
          <SeriesRecurrence
            rule={seriesRule}
            returnFocus={returnRecurrenceFocus}
            profiler={profiler}
          />
        </>
      );
    }
    case "priority":
      return <PriorityValue value={task[field.key]} />;
    case "project":
      return (
        <ProjectValue value={task[field.key]} projects={catalog.projects} />
      );
    case "tags":
      return <TagsValue value={task[field.key]} tags={catalog.tags} />;
    case "number":
      return <NumberValue value={task[field.key]} />;
    case "minutes":
      return <MinutesValue value={task[field.key]} />;
    case "attachments":
      return (
        <AttachmentsValue
          value={task[field.key]}
          reveal={field.reveal}
          profiler={profiler}
        />
      );
  }
}
