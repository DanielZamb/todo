import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Label } from "@ui-sdk/react/label";
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import { Textarea } from "@ui-sdk/react/textarea";
import { Icon } from "../shell/icons.tsx";
import {
  type BatchDraftValue,
  parseTagNamesInput,
  quickDueDates,
} from "./batch-edit-state.ts";
import type { Task } from "./commands.ts";

const estimatePresets = [15, 30, 45, 60, 90, 120, 240] as const;

function DateQuickCards({
  fieldLabel,
  text,
  cleared,
  todayDay,
  disabled,
  onSelectDate,
  onClear,
}: {
  readonly fieldLabel: string;
  readonly text: string;
  readonly cleared: boolean;
  readonly todayDay: string;
  readonly disabled: boolean;
  readonly onSelectDate: (date: string, event: Event | undefined) => void;
  readonly onClear: (event: Event | undefined) => void;
}) {
  const dates = quickDueDates(todayDay);
  const value = cleared ? "__clear__" : text;
  return (
    <div className="batch-field-stack">
      <RadioGroup<string>
        className="batch-quick-grid"
        aria-label={fieldLabel}
        value={value}
        disabled={disabled}
        onValueChange={(next, details) => {
          if (next === null) return;
          if (next === "__clear__") onClear(details.event);
          else onSelectDate(next, details.event);
        }}
      >
        {dates.map((card) => (
          <Radio key={card.id} value={card.date} className="batch-date-card">
            <RadioIndicator />
            <span className="batch-date-card-text">
              <strong>{card.label}</strong>
              <small>{card.shortLabel}</small>
            </span>
          </Radio>
        ))}
        <Radio value="__clear__" className="batch-date-card">
          <RadioIndicator />
          <span className="batch-date-card-text">
            <strong>No date</strong>
            <small>Clears date</small>
          </span>
        </Radio>
      </RadioGroup>
      <Field name={`batch-${fieldLabel}`}>
        <FieldLabel>{fieldLabel} (YYYY-MM-DD)</FieldLabel>
        <Input
          aria-label={fieldLabel}
          value={cleared ? "" : text}
          readOnly={disabled}
          placeholder="YYYY-MM-DD"
          onValueChange={(next, details) => onSelectDate(next, details.event)}
        />
      </Field>
    </div>
  );
}

export function BatchFieldControls({
  draft,
  disabled,
  projects = [],
  tags = [],
  todayDay = "2026-11-21",
  onChange,
}: {
  readonly draft: BatchDraftValue;
  readonly disabled: boolean;
  readonly projects?: readonly string[];
  readonly tags?: readonly string[];
  readonly todayDay?: string;
  readonly onChange: (
    patch: Partial<BatchDraftValue>,
    event: Event | undefined,
  ) => void;
}) {
  switch (draft.field) {
    case "priority":
      return (
        <RadioGroup<Task["priority"]>
          className="batch-choices"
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
            <Radio
              key={priority}
              value={priority}
              className="batch-choice-pill"
              data-priority={priority}
            >
              <RadioIndicator />
              {priority}
            </Radio>
          ))}
        </RadioGroup>
      );

    case "energy":
      return (
        <RadioGroup<BatchDraftValue["energy"]>
          className="batch-choices"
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
            <Radio key={level} value={level} className="batch-choice-pill">
              <RadioIndicator />
              {level === "clear" ? (
                "Clear"
              ) : (
                <span className="batch-energy-option">
                  <span className="batch-energy-bars" aria-hidden="true">
                    {[1, 2, 3, 4, 5].map((bar) => (
                      <i
                        key={bar}
                        data-on={bar <= Number(level) || undefined}
                      />
                    ))}
                  </span>
                  <span>Energy {level}</span>
                </span>
              )}
            </Radio>
          ))}
        </RadioGroup>
      );

    case "project_name": {
      const normalized = draft.projectName.trim();
      const customProject = projects.includes(normalized)
        ? ""
        : draft.projectName;
      return (
        <div className="batch-field-stack">
          {projects.length > 0 && (
            <RadioGroup<string>
              className="batch-checklist"
              aria-label="Choose Project"
              value={normalized}
              disabled={disabled}
              onValueChange={(value, details) => {
                if (value !== null)
                  onChange({ projectName: value }, details.event);
              }}
            >
              <Radio value="" className="batch-check-row">
                <RadioIndicator />
                No Project
              </Radio>
              {projects.map((name) => (
                <Radio key={name} value={name} className="batch-check-row">
                  <RadioIndicator />
                  <Icon name="folder" />
                  {name}
                </Radio>
              ))}
            </RadioGroup>
          )}
          <Field name="batch-project">
            <FieldLabel>Project name (leave blank to clear)</FieldLabel>
            <Input
              aria-label="Project name"
              value={projects.length > 0 ? customProject : draft.projectName}
              readOnly={disabled}
              placeholder="Or type a new Project name"
              onValueChange={(value, details) => {
                if (value !== null)
                  onChange({ projectName: value }, details.event);
              }}
            />
          </Field>
        </div>
      );
    }

    case "tag_names": {
      const chosen = parseTagNamesInput(draft.tagNamesText);
      const mergedTagNames = [
        ...new Set([...tags.map((tag) => tag.toLowerCase()), ...chosen]),
      ].sort();
      const toggleTag = (name: string, nextChecked: boolean, event?: Event) => {
        const next = nextChecked
          ? [...new Set([...chosen, name])].sort()
          : chosen.filter((entry) => entry !== name);
        onChange({ tagNamesText: next.join(", ") }, event);
      };
      return (
        <div className="batch-field-stack">
          {mergedTagNames.length > 0 && (
            <fieldset className="batch-checklist">
              <legend className="sr-only">Tag list</legend>
              {mergedTagNames.map((name) => (
                <Label key={name} className="batch-check-row">
                  <Checkbox
                    checked={chosen.includes(name)}
                    disabled={disabled}
                    onCheckedChange={(checked, details) =>
                      toggleTag(name, checked === true, details.event)
                    }
                  >
                    <CheckboxIndicator>
                      <Icon name="check" />
                    </CheckboxIndicator>
                  </Checkbox>
                  <span>#{name}</span>
                </Label>
              ))}
            </fieldset>
          )}
          <Field name="batch-tags">
            <FieldLabel>
              Tags (comma-separated, leave blank to clear)
            </FieldLabel>
            <Input
              aria-label="Tags"
              value={draft.tagNamesText}
              readOnly={disabled}
              placeholder="Add tag and press Enter (or comma-separated)"
              onValueChange={(value, details) =>
                onChange({ tagNamesText: value }, details.event)
              }
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                const typed = event.currentTarget.value.trim().toLowerCase();
                if (!typed) return;
                event.preventDefault();
                if (typed.includes(",")) return;
                const next = [...new Set([...chosen, typed])].sort();
                onChange({ tagNamesText: next.join(", ") }, event.nativeEvent);
              }}
            />
          </Field>
          <p className="batch-help-note">
            Replaces existing Tags on each Task.
          </p>
        </div>
      );
    }

    case "due_at":
      return (
        <DateQuickCards
          fieldLabel="Due date"
          text={draft.dueDateText}
          cleared={draft.clearDueDate}
          todayDay={todayDay}
          disabled={disabled}
          onSelectDate={(value, event) =>
            onChange({ dueDateText: value, clearDueDate: false }, event)
          }
          onClear={(event) =>
            onChange({ dueDateText: "", clearDueDate: true }, event)
          }
        />
      );

    case "scheduled_at":
      return (
        <DateQuickCards
          fieldLabel="Scheduled date"
          text={draft.scheduledDateText}
          cleared={draft.clearScheduledDate}
          todayDay={todayDay}
          disabled={disabled}
          onSelectDate={(value, event) =>
            onChange(
              { scheduledDateText: value, clearScheduledDate: false },
              event,
            )
          }
          onClear={(event) =>
            onChange({ scheduledDateText: "", clearScheduledDate: true }, event)
          }
        />
      );

    case "estimate_min": {
      const minutes = Number(draft.estimateText) || 0;
      const hoursPart = Math.floor(minutes / 60);
      const minsPart = minutes % 60;
      return (
        <div className="batch-field-stack">
          <div className="batch-choices">
            {estimatePresets.map((choice) => (
              <Button
                key={choice}
                type="button"
                className="batch-choice-pill"
                data-checked={
                  !draft.clearEstimate && minutes === choice ? "" : undefined
                }
                disabled={disabled}
                onClick={(event) =>
                  onChange(
                    { estimateText: String(choice), clearEstimate: false },
                    event.nativeEvent,
                  )
                }
              >
                {choice < 60 ? `${choice}m` : `${choice / 60}h`}
              </Button>
            ))}
            <Button
              type="button"
              className="batch-choice-pill"
              data-checked={draft.clearEstimate ? "" : undefined}
              disabled={disabled}
              onClick={(event) =>
                onChange(
                  { estimateText: "", clearEstimate: true },
                  event.nativeEvent,
                )
              }
            >
              None
            </Button>
          </div>
          {!draft.clearEstimate && (
            <>
              <div className="batch-hm-row">
                <Field name="batch-est-hours">
                  <FieldLabel>Hours</FieldLabel>
                  <Input
                    aria-label="Hours"
                    type="number"
                    min={0}
                    max={99}
                    value={String(hoursPart)}
                    readOnly={disabled}
                    onValueChange={(value, details) => {
                      const nextH = Math.max(
                        0,
                        Number.parseInt(value, 10) || 0,
                      );
                      const total = nextH * 60 + minsPart;
                      onChange(
                        { estimateText: total > 0 ? String(total) : "" },
                        details.event,
                      );
                    }}
                  />
                </Field>
                <Field name="batch-est-mins">
                  <FieldLabel>Minutes</FieldLabel>
                  <Input
                    aria-label="Minutes"
                    type="number"
                    min={0}
                    max={59}
                    value={String(minsPart)}
                    readOnly={disabled}
                    onValueChange={(value, details) => {
                      const nextM = Math.max(
                        0,
                        Math.min(59, Number.parseInt(value, 10) || 0),
                      );
                      const total = hoursPart * 60 + nextM;
                      onChange(
                        { estimateText: total > 0 ? String(total) : "" },
                        details.event,
                      );
                    }}
                  />
                </Field>
              </div>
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
            </>
          )}
        </div>
      );
    }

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
        <div className="batch-field-stack">
          <Label className="batch-choice-pill">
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
                className="batch-textarea"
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
  }
}
