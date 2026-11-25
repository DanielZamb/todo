import type { ProfileSnapshot } from "@todo/client-core";
import type { SeriesRule, Task, TaskDisplayField } from "@todo/contract";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { memo } from "react";
import { HiddenValue } from "../shell/hidden-value.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import {
  type AttachmentEditing,
  AttachmentsPanel,
} from "./attachments-panel.tsx";
import type { TaskDraft } from "./commands.ts";
import {
  type SeriesController,
  SeriesRecurrence,
} from "./series-recurrence.tsx";
import { TaskDateField } from "./task-editor-dates.tsx";
import {
  EstimateField,
  ExternalIdField,
  ProjectField,
  TagsField,
} from "./task-editor-metadata.tsx";
import { energyFromChange, energyFromClick } from "./task-editor-state.ts";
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

export type EditField = <Key extends keyof TaskDraft>(
  key: Key,
  value: TaskDraft[Key],
  event: Event | undefined,
) => void;

function PriorityValue({
  value,
  onEdit,
  locked,
}: {
  value: Task["priority"];
  onEdit?: EditField;
  locked: boolean;
}) {
  if (!onEdit)
    return (
      <span className="task-detail-priority" data-priority={value}>
        {value}
      </span>
    );
  return (
    <SegmentedControl
      className="task-detail-segments task-detail-priorities"
      aria-label="Priority"
      value={value}
      readOnly={locked}
      onValueChange={(next, details) => {
        if (next) onEdit("priority", next as Task["priority"], details.event);
      }}
    >
      {(["P1", "P2", "P3", "P4"] as const).map((priority) => (
        <SegmentedControlItem
          key={priority}
          value={priority}
          data-priority={priority}
        >
          {priority}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}

// Pressing the checked step again clears Energy, as candidate 16 does.
function EnergyValue({
  value,
  onEdit,
  locked,
}: {
  value: Task["energy"];
  onEdit?: EditField;
  locked: boolean;
}) {
  if (!onEdit) return <NumberValue value={value} />;
  return (
    <SegmentedControl
      className="task-detail-segments task-detail-energy"
      aria-label="Energy"
      value={value === null ? null : String(value)}
      readOnly={locked}
      onValueChange={(next, details) => {
        const energy = energyFromChange(value, next);
        if (energy !== undefined) onEdit("energy", energy, details.event);
      }}
    >
      {[1, 2, 3, 4, 5].map((energy) => (
        <SegmentedControlItem
          key={energy}
          value={String(energy)}
          aria-label={`Energy ${energy}`}
          title={energy === value ? "Select again to clear" : undefined}
          onClick={(event) => {
            const cleared = energyFromClick(value, energy);
            if (cleared !== undefined && !locked)
              onEdit("energy", cleared, event.nativeEvent);
          }}
        >
          {energy}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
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
  if (!value?.length) return "None";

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

type TaskDetailsValueProps = {
  field: TaskDisplayField;
  task: Task;
  values?: TaskDraft;
  catalog: Context;
  profiler?: ShellProfiler;
  onEdit?: EditField;
  locked?: boolean;
  onDateChooser?: (event: Event | undefined) => void;
  today?: string;
  seriesRule?: SeriesRule;
  series?: SeriesController;
  attachments?: AttachmentEditing;
  returnRecurrenceFocus: () => HTMLElement | null;
};

/** Compares editing props by the fields that affect rendered background controls. */
export function sameEditing(
  prev: AttachmentEditing | undefined,
  next: AttachmentEditing | undefined,
): boolean {
  if (prev === next) return true;
  if (!prev || !next) return false;
  return (
    prev.snapshot === next.snapshot &&
    prev.task === next.task &&
    prev.canWrite === next.canWrite &&
    prev.busy === next.busy &&
    prev.reason === next.reason
  );
}

function sameDetailsValueProps(
  prev: TaskDetailsValueProps,
  next: TaskDetailsValueProps,
): boolean {
  if (
    prev.field !== next.field ||
    prev.field.kind === "occurrence" ||
    prev.task !== next.task ||
    prev.values !== next.values ||
    prev.catalog !== next.catalog ||
    prev.locked !== next.locked ||
    prev.today !== next.today ||
    prev.profiler !== next.profiler
  ) {
    return false;
  }
  if (prev.field.kind === "attachments") {
    return sameEditing(prev.attachments, next.attachments);
  }
  return true;
}

export const TaskDetailsValue = memo(function TaskDetailsValue({
  field,
  task,
  values = task,
  catalog,
  profiler,
  onEdit,
  locked = true,
  onDateChooser,
  today,
  seriesRule,
  series,
  attachments,
  returnRecurrenceFocus,
}: TaskDetailsValueProps) {
  switch (field.kind) {
    case "text":
      if (onEdit && field.key === "external_id") {
        const externalValue =
          values.external_id !== undefined
            ? values.external_id
            : task.external_id;
        return (
          <ExternalIdField
            value={externalValue}
            locked={locked}
            profiler={profiler}
            onEdit={onEdit}
          />
        );
      }
      return (
        <TextValue
          label={field.label}
          value={task[field.key]}
          reveal={field.reveal}
          profiler={profiler}
        />
      );
    case "time": {
      const timeValue =
        field.key === "due_at"
          ? values.due_at !== undefined
            ? values.due_at
            : task.due_at
          : values.scheduled_at !== undefined
            ? values.scheduled_at
            : task.scheduled_at;
      if (onEdit) {
        return (
          <TaskDateField
            fieldKey={field.key}
            label={field.label}
            value={timeValue}
            locked={locked}
            today={today}
            onEdit={onEdit}
            onDateChooser={onDateChooser}
          />
        );
      }
      return <TaskTimeValue value={task[field.key]} />;
    }
    case "occurrence": {
      const occurrence = task[field.key];
      return (
        <SeriesRecurrence
          date={
            occurrence && (
              <TaskTimeValue
                value={
                  occurrence.time ?? { kind: "date", date: occurrence.date }
                }
              />
            )
          }
          rule={seriesRule}
          series={series}
          returnFocus={returnRecurrenceFocus}
          profiler={profiler}
        />
      );
    }
    case "priority":
      return (
        <PriorityValue
          value={values.priority}
          onEdit={onEdit}
          locked={locked}
        />
      );
    case "project": {
      if (onEdit) {
        const projectValue =
          values.project_id !== undefined ? values.project_id : task.project_id;
        return (
          <ProjectField
            value={projectValue}
            projectName={values.project_name}
            projects={catalog.projects}
            locked={locked}
            onEdit={onEdit}
          />
        );
      }
      return (
        <ProjectValue value={task[field.key]} projects={catalog.projects} />
      );
    }
    case "tags": {
      if (onEdit) {
        const tagIds = values.tags !== undefined ? values.tags : task.tags;
        return (
          <TagsField
            value={tagIds}
            tagNames={values.tag_names}
            catalogTags={catalog.tags}
            locked={locked}
            onEdit={onEdit}
          />
        );
      }
      return <TagsValue value={task[field.key]} tags={catalog.tags} />;
    }
    case "number":
      return field.key === "energy" ? (
        <EnergyValue value={values.energy} onEdit={onEdit} locked={locked} />
      ) : (
        <NumberValue value={task[field.key]} />
      );
    case "minutes": {
      if (onEdit) {
        const estimateValue =
          values.estimate_min !== undefined
            ? values.estimate_min
            : task.estimate_min;
        return (
          <EstimateField
            value={estimateValue}
            locked={locked}
            onEdit={onEdit}
          />
        );
      }
      return <MinutesValue value={task[field.key]} />;
    }
    case "attachments":
      return attachments ? (
        <AttachmentsPanel
          key={`${attachments.snapshot.profile_id}:${task.id}`}
          editing={attachments}
          reveal={field.reveal}
        />
      ) : (
        <AttachmentsValue
          value={task[field.key]}
          reveal={field.reveal}
          profiler={profiler}
        />
      );
  }
}, sameDetailsValueProps);
