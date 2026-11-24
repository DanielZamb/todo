import type { Task, TaskDraft } from "./commands.ts";
import { TaskDatePicker } from "./task-date-picker.tsx";
import type { DateFieldKey } from "./task-editor-dates-state.ts";

export function TaskDateField({
  fieldKey,
  label,
  value,
  locked,
  today,
  onEdit,
  onDateChooser,
}: {
  readonly fieldKey: DateFieldKey;
  readonly label: string;
  readonly value: Task["due_at"];
  readonly locked: boolean;
  readonly today?: string;
  readonly onEdit: <Key extends DateFieldKey>(
    key: Key,
    next: TaskDraft[Key],
    event: Event | undefined,
  ) => void;
  readonly onDateChooser?: (event: Event | undefined) => void;
}) {
  return (
    <div className="task-edit-dates" data-date-field={fieldKey}>
      <TaskDatePicker
        label={label}
        ariaLabel={`${label} date`}
        value={value}
        locked={locked}
        today={today}
        triggerClassName="task-when-date-trigger"
        placeholder="Choose date"
        align="start"
        onOpen={onDateChooser}
        onChange={(next, event) => onEdit(fieldKey, next, event)}
      />
    </div>
  );
}
