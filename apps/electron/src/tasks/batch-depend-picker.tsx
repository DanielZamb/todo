import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxLabel,
  ComboboxList,
  ComboboxTrigger,
} from "@ui-sdk/react/combobox";
import { useState } from "react";
import { Icon } from "../shell/icons.tsx";
import { taskLabel } from "./batch-depend-state.ts";
import type { Task } from "./commands.ts";

/** Searchable Task selector built on @ui-sdk/react/combobox for Batch Dependencies. */
export function BatchTaskCombobox({
  label,
  inputAriaLabel,
  triggerAriaLabel,
  placeholder,
  value,
  tasks,
  projectNames,
  disabled,
  onSelect,
}: {
  readonly label: string;
  readonly inputAriaLabel: string;
  readonly triggerAriaLabel: string;
  readonly placeholder: string;
  readonly value: Task["id"] | "";
  readonly tasks: readonly Task[];
  readonly projectNames: ReadonlyMap<string, string>;
  readonly disabled: boolean;
  readonly onSelect: (id: Task["id"]) => void;
}) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const titleFor = (id: string) => byId.get(id as Task["id"])?.title ?? "";

  const [query, setQuery] = useState(() => (value ? titleFor(value) : ""));
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    setPrevValue(value);
    setQuery(value ? titleFor(value) : "");
  }

  return (
    <div className="batch-depend-combobox">
      <Combobox
        value={value || null}
        query={query}
        onQueryChange={(next) => setQuery(next)}
        itemToLabel={titleFor}
        disabled={disabled}
        onValueChange={(next) => {
          if (typeof next === "string" && byId.has(next as Task["id"])) {
            onSelect(next as Task["id"]);
          }
        }}
      >
        <ComboboxLabel className="batch-depend-combobox-label">
          {label}
        </ComboboxLabel>
        <div className="batch-depend-combobox-row">
          <ComboboxInput
            aria-label={inputAriaLabel}
            placeholder={placeholder}
            className="batch-depend-combobox-input"
          />
          <ComboboxTrigger
            aria-label={triggerAriaLabel}
            className="batch-depend-combobox-trigger"
          >
            <Icon name="chevronDown" />
          </ComboboxTrigger>
        </div>
        <ComboboxContent className="batch-depend-combobox-content">
          <ComboboxEmpty className="batch-depend-combobox-empty">
            No matching Tasks.
          </ComboboxEmpty>
          <ComboboxList className="batch-depend-combobox-list">
            {tasks.map((candidate) => {
              const fullLabel = taskLabel(
                candidate,
                projectNames,
                candidate.id,
              );
              return (
                <ComboboxItem
                  key={candidate.id}
                  value={candidate.id}
                  label={fullLabel}
                  className="batch-depend-combobox-item"
                >
                  <span className="batch-depend-combobox-item-label">
                    {fullLabel}
                  </span>
                  <ComboboxItemIndicator>
                    <Icon name="check" />
                  </ComboboxItemIndicator>
                </ComboboxItem>
              );
            })}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
