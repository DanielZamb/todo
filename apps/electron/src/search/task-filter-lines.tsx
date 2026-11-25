import { Button } from "@ui-sdk/react/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Input } from "@ui-sdk/react/input";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import type { ReactNode } from "react";
import { Icon } from "../shell/icons.tsx";
import { FilterDatePicker } from "./filter-date-picker.tsx";
import {
  type DateFilterState,
  ENERGY_MEANINGS,
  type FilterPriority,
  type FilterStatus,
  nextWeekdayIso,
  PRIORITY_MEANINGS,
  type TaskFilterModalDraft,
} from "./task-filter-model.ts";

type CountedItem = {
  readonly id: string;
  readonly name: string;
  readonly open_task_count?: number;
};

type Choice = readonly [value: string, label: ReactNode, dataAttr?: string];

function FilterLine({
  label,
  meaning,
  children,
  note,
}: {
  readonly label: string;
  readonly meaning: string;
  readonly children: ReactNode;
  readonly note?: ReactNode;
}) {
  return (
    <div className="filter-line" data-filter-row={label}>
      <div className="filter-line-label">
        <span>{label}</span>
        <small>{meaning}</small>
      </div>
      <div className="filter-row-control">
        {children}
        {note}
      </div>
    </div>
  );
}

function FilterChipGroup({
  label,
  value,
  choices,
  onChange,
  size = "default",
  disabled = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly choices: readonly Choice[];
  readonly onChange: (nextValue: string, event: Event | undefined) => void;
  readonly size?: "default" | "lg";
  readonly disabled?: boolean;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      className="filter-chips"
      data-size={size}
      disabled={disabled}
      value={[value]}
      onValueChange={(next, details) => onChange(next[0] ?? "", details.event)}
    >
      {choices.map(([choice, text, extra]) => (
        <Toggle
          key={choice || "any"}
          value={choice}
          className="filter-chip"
          data-value={choice || "any"}
          data-priority={extra}
        >
          {text}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

function EnergyMeter({ level }: { readonly level: number }) {
  return (
    <span className="energy-meter" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((step) => (
        <i key={step} data-on={step <= level || undefined} />
      ))}
    </span>
  );
}

function DateFilterLine({
  label,
  value,
  todayIso,
  includeFriday,
  onChange,
}: {
  readonly label: "Due" | "Scheduled";
  readonly value: DateFilterState;
  readonly todayIso: string;
  readonly includeFriday: boolean;
  readonly onChange: (next: DateFilterState, event: Event | undefined) => void;
}) {
  const fridayIso = nextWeekdayIso(5, todayIso);
  const fridayLabel = fridayIso === todayIso ? "Today, Friday" : "Friday";
  const mode =
    value.kind === "any"
      ? ""
      : value.kind === "none"
        ? "none"
        : value.kind === "today"
          ? "today"
          : value.kind === "tomorrow"
            ? "tomorrow"
            : value.kind === "weekday" && value.weekday === "friday"
              ? "friday"
              : "on";

  const choices: Choice[] = [
    ["", "Any time"],
    ["today", "Today"],
    ["tomorrow", "Tomorrow"],
    ...(includeFriday ? ([["friday", fridayLabel]] as const) : []),
    ["on", "On a date…"],
    ["none", label === "Due" ? "No due date" : "Not scheduled"],
  ];

  return (
    <>
      <FilterChipGroup
        label={`${label} date`}
        value={mode}
        choices={choices}
        onChange={(nextMode, event) => {
          if (nextMode === "") onChange({ kind: "any" }, event);
          else if (nextMode === "today") onChange({ kind: "today" }, event);
          else if (nextMode === "tomorrow")
            onChange({ kind: "tomorrow" }, event);
          else if (nextMode === "friday")
            onChange({ kind: "weekday", weekday: "friday" }, event);
          else if (nextMode === "none") onChange({ kind: "none" }, event);
          else onChange({ kind: "date", date: todayIso }, event);
        }}
      />
      {mode === "on" && value.kind === "date" && (
        <FilterDatePicker
          label={`${label} on`}
          value={value.date}
          today={todayIso}
          onChange={(date, event) => onChange({ kind: "date", date }, event)}
        />
      )}
    </>
  );
}

export function TaskFilterLines({
  draft,
  projects,
  tags,
  planning,
  todayIso,
  advancedCount,
  moreOpen,
  prefixInvalid,
  onMoreOpenChange,
  onDraftChange,
}: {
  readonly draft: TaskFilterModalDraft;
  readonly projects: readonly CountedItem[];
  readonly tags: readonly CountedItem[];
  readonly planning: boolean;
  readonly todayIso: string;
  readonly advancedCount: number;
  readonly moreOpen: boolean;
  readonly prefixInvalid: boolean;
  readonly onMoreOpenChange: (open: boolean) => void;
  readonly onDraftChange: (
    group: string,
    event: Event | undefined,
    update: (current: TaskFilterModalDraft) => TaskFilterModalDraft,
  ) => void;
}) {
  const projectMax = Math.max(
    1,
    ...projects.map((entry) => entry.open_task_count ?? 0),
  );

  return (
    <div className="filter-lines">
      <FilterLine label="Priority" meaning="How urgent it is">
        <FilterChipGroup
          label="Priority"
          size="lg"
          value={draft.priority}
          choices={[
            ["", "Any"],
            ...PRIORITY_MEANINGS.map(
              ([value, meaning]): Choice => [
                value,
                <span
                  key={value}
                  className="filter-priority"
                  data-priority={value}
                >
                  {value}
                  <small>{meaning}</small>
                </span>,
                value,
              ],
            ),
          ]}
          onChange={(next, event) =>
            onDraftChange("Priority", event, (current) => ({
              ...current,
              priority: next as FilterPriority | "",
            }))
          }
        />
      </FilterLine>

      <FilterLine label="Energy" meaning="What it takes out of you">
        <FilterChipGroup
          label="Energy"
          value={draft.energy}
          choices={[
            ["", "Any"],
            ...ENERGY_MEANINGS.map(
              (meaning, index): Choice => [
                String(index + 1),
                <span key={meaning} className="filter-energy">
                  <EnergyMeter level={index + 1} />
                  {meaning}
                </span>,
              ],
            ),
            ["none", "No Energy"],
          ]}
          onChange={(next, event) =>
            onDraftChange("Energy", event, (current) => ({
              ...current,
              energy: next as TaskFilterModalDraft["energy"],
            }))
          }
        />
      </FilterLine>

      <FilterLine label="Dependencies" meaning="What it waits on">
        <div className="filter-chips">
          {(["ready", "blocked"] as const).map((key) => (
            <Toggle
              key={key}
              id={`filter-${key}`}
              data-testid={`filter-${key}`}
              className="filter-chip filter-deps"
              data-deps={key}
              pressed={draft.readiness === key}
              onPressedChange={(pressed, details) =>
                onDraftChange("Dependencies", details.event, (current) => ({
                  ...current,
                  readiness: pressed ? key : "",
                }))
              }
            >
              {key === "ready" ? (
                <>
                  <Icon name="circleCheck" />
                  Ready now
                </>
              ) : (
                <>
                  <Icon name="lock" />
                  Blocked
                </>
              )}
            </Toggle>
          ))}
        </div>
      </FilterLine>

      <FilterLine label="Project" meaning="Where it belongs">
        <FilterChipGroup
          label="Filter by Project"
          value={draft.projectId ?? ""}
          choices={[
            ["", "All Projects"],
            ...projects.map(
              (entry): Choice => [
                entry.id,
                <span key={entry.id} className="filter-project">
                  {entry.name}
                  <i
                    aria-hidden="true"
                    style={{
                      width: `${((entry.open_task_count ?? 0) / projectMax) * 28 + 4}px`,
                    }}
                  />
                  <small>{entry.open_task_count ?? 0}</small>
                </span>,
              ],
            ),
          ]}
          onChange={(next, event) =>
            onDraftChange("Project", event, (current) => ({
              ...current,
              projectId: next || null,
            }))
          }
        />
      </FilterLine>

      <FilterLine label="Due" meaning="When it must be done">
        <DateFilterLine
          label="Due"
          value={draft.due}
          todayIso={todayIso}
          includeFriday
          onChange={(next, event) =>
            onDraftChange("Due", event, (current) => ({
              ...current,
              due: next,
            }))
          }
        />
      </FilterLine>

      <Collapsible
        className="filter-tier"
        data-tier="more"
        open={moreOpen}
        onOpenChange={onMoreOpenChange}
      >
        <CollapsibleTrigger
          render={
            <Button
              type="button"
              className="shell-control filter-more-trigger"
            />
          }
        >
          <Icon name="chevronRight" />
          More filters
          <span className="filter-more-summary">
            {advancedCount > 0
              ? `${advancedCount} active`
              : "Tag, Scheduled, Status, Estimate, Attachment, Id"}
          </span>
        </CollapsibleTrigger>
        <CollapsiblePanel className="filter-more">
          <FilterLine label="Tag" meaning="How you grouped it">
            <div className="filter-chips">
              <Button
                type="button"
                className="filter-chip"
                data-value="any"
                aria-pressed={draft.tagIds.length === 0}
                onClick={(event) =>
                  onDraftChange("Tag", event.nativeEvent, (current) => ({
                    ...current,
                    tagIds: [],
                  }))
                }
              >
                All Tags
              </Button>
              {tags.length > 0 && (
                <ToggleGroup
                  multiple
                  aria-label="Filter by Tag"
                  className="filter-chips"
                  value={[...draft.tagIds]}
                  onValueChange={(next, details) =>
                    onDraftChange("Tag", details.event, (current) => ({
                      ...current,
                      tagIds: next,
                    }))
                  }
                >
                  {tags.map((entry) => (
                    <Toggle
                      key={entry.id}
                      value={entry.id}
                      className="filter-chip"
                      data-tag="true"
                    >
                      #{entry.name}
                    </Toggle>
                  ))}
                </ToggleGroup>
              )}
            </div>
          </FilterLine>

          <FilterLine label="Scheduled" meaning="When you plan it">
            <DateFilterLine
              label="Scheduled"
              value={draft.scheduled}
              todayIso={todayIso}
              includeFriday={false}
              onChange={(next, event) =>
                onDraftChange("Scheduled", event, (current) => ({
                  ...current,
                  scheduled: next,
                }))
              }
            />
          </FilterLine>

          <FilterLine label="Status" meaning="Every state, exactly">
            <FilterChipGroup
              label="All statuses"
              disabled={planning}
              value={planning ? "open" : draft.status}
              choices={[
                ["", "Any"],
                ["open", "Open"],
                ["done", "Done"],
                ["cancelled", "Cancelled"],
                ["snoozed", "Snoozed"],
                ["closed", "Closed"],
              ]}
              onChange={(next, event) =>
                onDraftChange("Status", event, (current) => ({
                  ...current,
                  status: next as FilterStatus | "",
                }))
              }
            />
          </FilterLine>

          <FilterLine label="Estimate" meaning="Minutes it should take">
            <div className="filter-inline">
              <Input
                id="filter-estimate"
                aria-label="Estimated time, minutes"
                inputMode="numeric"
                pattern="[1-9][0-9]*"
                placeholder="Minutes"
                value={draft.estimate === "none" ? "" : draft.estimate}
                onChange={(event) => {
                  const estimate = event.currentTarget.value;
                  onDraftChange("Estimate", event.nativeEvent, (current) => ({
                    ...current,
                    estimate,
                  }));
                }}
              />
              <label className="filter-checkbox">
                <input
                  type="checkbox"
                  checked={draft.estimate === "none"}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    onDraftChange("Estimate", event.nativeEvent, (current) => ({
                      ...current,
                      estimate: checked ? "none" : "",
                    }));
                  }}
                />
                No estimate
              </label>
            </div>
          </FilterLine>

          <FilterLine label="Attachment" meaning="Files and links">
            <Input
              id="filter-attachment"
              aria-label="Attachment contains"
              placeholder="Name, label, path or URL"
              value={draft.attachment}
              onChange={(event) => {
                const attachment = event.currentTarget.value;
                onDraftChange("Attachment", event.nativeEvent, (current) => ({
                  ...current,
                  attachment,
                }));
              }}
            />
          </FilterLine>

          <FilterLine
            label="Id"
            meaning="The start of a Task id"
            note={
              prefixInvalid && (
                <p id="filter-prefix-error" role="alert">
                  Use 1 to 36 hex digits or hyphens.
                </p>
              )
            }
          >
            <Input
              id="filter-prefix"
              aria-label="Id starts with"
              value={draft.prefix}
              placeholder="Id starts with…"
              aria-invalid={prefixInvalid || undefined}
              aria-describedby={
                prefixInvalid ? "filter-prefix-error" : undefined
              }
              onChange={(event) => {
                const prefix = event.currentTarget.value;
                onDraftChange("Id", event.nativeEvent, (current) => ({
                  ...current,
                  prefix,
                }));
              }}
            />
          </FilterLine>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}
