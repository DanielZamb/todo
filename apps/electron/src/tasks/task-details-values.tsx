import type { ProfileSnapshot } from "@todo/client-core";
import type { Task, TaskDisplayField } from "@todo/contract";
import { HiddenValue } from "../shell/hidden-value.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";

type Context = Pick<ProfileSnapshot["catalog"], "projects" | "tags">;
const missing = "—";
const calendarDate = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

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

function TimeValue({ value }: { value: Task["due_at"] }) {
  if (!value) return missing;
  if (value.kind === "date")
    return (
      <time dateTime={value.date}>
        {calendarDate.format(new Date(value.date))}
      </time>
    );

  const local = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: value.time_zone,
  }).format(new Date(value.utc));
  return (
    <time dateTime={value.utc}>
      {local} · {value.time_zone}
    </time>
  );
}

function OccurrenceValue({ value }: { value: Task["occurrence"] }) {
  if (!value) return missing;
  return <TimeValue value={value.time ?? { kind: "date", date: value.date }} />;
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
}: {
  field: TaskDisplayField;
  task: Task;
  catalog: Context;
  profiler?: ShellProfiler;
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
      return <TimeValue value={task[field.key]} />;
    case "occurrence":
      return <OccurrenceValue value={task[field.key]} />;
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
