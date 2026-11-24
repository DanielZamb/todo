import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Label } from "@ui-sdk/react/label";
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import { Textarea } from "@ui-sdk/react/textarea";
import { Icon } from "../shell/icons.tsx";
import type { BatchDraftValue } from "./batch-edit-state.ts";
import type { Task } from "./commands.ts";

export function BatchFieldControls({
  draft,
  disabled,
  onChange,
}: {
  draft: BatchDraftValue;
  disabled: boolean;
  onChange: (patch: Partial<BatchDraftValue>, event: Event | undefined) => void;
}) {
  switch (draft.field) {
    case "priority":
      return (
        <RadioGroup<Task["priority"]>
          className="bulk-field-grid"
          aria-label="Priority"
          value={draft.priority}
          disabled={disabled}
          onValueChange={(value, details) => {
            if (
              value === "P1" ||
              value === "P2" ||
              value === "P3" ||
              value === "P4"
            ) {
              onChange({ priority: value }, details.event);
            }
          }}
        >
          {(["P1", "P2", "P3", "P4"] as const).map((priority) => (
            <Radio key={priority} value={priority} className="bulk-radio-chip">
              <RadioIndicator />
              {priority}
            </Radio>
          ))}
        </RadioGroup>
      );

    case "title":
      return (
        <Field name="batch-title">
          <FieldLabel>New Title</FieldLabel>
          <Input
            aria-label="New Title"
            value={draft.title}
            readOnly={disabled}
            placeholder="Enter a non-empty Title"
            onValueChange={(value, details) =>
              onChange({ title: value }, details.event)
            }
          />
        </Field>
      );

    case "description":
      return (
        <div className="bulk-section">
          <Label className="bulk-radio-chip">
            <Checkbox
              checked={draft.clearDescription}
              disabled={disabled}
              onCheckedChange={(checked, details) =>
                onChange({ clearDescription: checked === true }, details.event)
              }
            >
              <CheckboxIndicator>
                <Icon name="check" />
              </CheckboxIndicator>
            </Checkbox>
            Clear Description
          </Label>
          {!draft.clearDescription && (
            <Field name="batch-description">
              <FieldLabel>Description</FieldLabel>
              <Textarea
                aria-label="Description"
                className="bulk-textarea"
                value={draft.description}
                readOnly={disabled}
                onValueChange={(value, details) =>
                  onChange({ description: value }, details.event)
                }
              />
            </Field>
          )}
        </div>
      );

    case "project_name":
      return (
        <Field name="batch-project">
          <FieldLabel>Project name (leave blank to clear)</FieldLabel>
          <Input
            aria-label="Project name"
            value={draft.projectName}
            readOnly={disabled}
            placeholder="e.g. Work"
            onValueChange={(value, details) =>
              onChange({ projectName: value }, details.event)
            }
          />
        </Field>
      );

    case "tag_names":
      return (
        <Field name="batch-tags">
          <FieldLabel>Tags (comma-separated, leave blank to clear)</FieldLabel>
          <Input
            aria-label="Tags"
            value={draft.tagNamesText}
            readOnly={disabled}
            placeholder="e.g. urgent, home"
            onValueChange={(value, details) =>
              onChange({ tagNamesText: value }, details.event)
            }
          />
        </Field>
      );

    case "energy":
      return (
        <RadioGroup<BatchDraftValue["energy"]>
          className="bulk-field-grid"
          aria-label="Energy"
          value={draft.energy}
          disabled={disabled}
          onValueChange={(value, details) => {
            if (
              value === "1" ||
              value === "2" ||
              value === "3" ||
              value === "4" ||
              value === "5" ||
              value === "clear"
            ) {
              onChange({ energy: value }, details.event);
            }
          }}
        >
          {(["1", "2", "3", "4", "5", "clear"] as const).map((level) => (
            <Radio key={level} value={level} className="bulk-radio-chip">
              <RadioIndicator />
              {level === "clear" ? "Clear" : `Energy ${level}`}
            </Radio>
          ))}
        </RadioGroup>
      );

    case "estimate_min":
      return (
        <div className="bulk-section">
          <Label className="bulk-radio-chip">
            <Checkbox
              checked={draft.clearEstimate}
              disabled={disabled}
              onCheckedChange={(checked, details) =>
                onChange({ clearEstimate: checked === true }, details.event)
              }
            >
              <CheckboxIndicator>
                <Icon name="check" />
              </CheckboxIndicator>
            </Checkbox>
            Clear estimate
          </Label>
          {!draft.clearEstimate && (
            <Field name="batch-estimate">
              <FieldLabel>Estimate (minutes)</FieldLabel>
              <Input
                aria-label="Estimate (minutes)"
                value={draft.estimateText}
                readOnly={disabled}
                placeholder="e.g. 30"
                onValueChange={(value, details) =>
                  onChange({ estimateText: value }, details.event)
                }
              />
            </Field>
          )}
        </div>
      );

    case "due_at":
      return (
        <div className="bulk-section">
          <Label className="bulk-radio-chip">
            <Checkbox
              checked={draft.clearDueDate}
              disabled={disabled}
              onCheckedChange={(checked, details) =>
                onChange({ clearDueDate: checked === true }, details.event)
              }
            >
              <CheckboxIndicator>
                <Icon name="check" />
              </CheckboxIndicator>
            </Checkbox>
            Clear due date
          </Label>
          {!draft.clearDueDate && (
            <Field name="batch-due-at">
              <FieldLabel>Due date (YYYY-MM-DD)</FieldLabel>
              <Input
                aria-label="Due date"
                value={draft.dueDateText}
                readOnly={disabled}
                placeholder="YYYY-MM-DD"
                onValueChange={(value, details) =>
                  onChange({ dueDateText: value }, details.event)
                }
              />
            </Field>
          )}
        </div>
      );

    case "scheduled_at":
      return (
        <div className="bulk-section">
          <Label className="bulk-radio-chip">
            <Checkbox
              checked={draft.clearScheduledDate}
              disabled={disabled}
              onCheckedChange={(checked, details) =>
                onChange(
                  { clearScheduledDate: checked === true },
                  details.event,
                )
              }
            >
              <CheckboxIndicator>
                <Icon name="check" />
              </CheckboxIndicator>
            </Checkbox>
            Clear scheduled date
          </Label>
          {!draft.clearScheduledDate && (
            <Field name="batch-scheduled-at">
              <FieldLabel>Scheduled date (YYYY-MM-DD)</FieldLabel>
              <Input
                aria-label="Scheduled date"
                value={draft.scheduledDateText}
                readOnly={disabled}
                placeholder="YYYY-MM-DD"
                onValueChange={(value, details) =>
                  onChange({ scheduledDateText: value }, details.event)
                }
              />
            </Field>
          )}
        </div>
      );
  }
}
