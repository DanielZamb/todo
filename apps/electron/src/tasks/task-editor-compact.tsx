import type { ProfileSnapshot } from "@todo/client-core";
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { useId, useLayoutEffect, useRef } from "react";
import { Icon } from "../shell/icons.tsx";
import type { Task, TaskDraft } from "./commands.ts";
import {
  type compactOptions,
  compactOptionsFor,
  compactSummary,
} from "./task-editor-fields.ts";
import type { CompactField } from "./task-editor-state.ts";
import "./task-editor-compact.css";

type Option = (typeof compactOptions)[number];
type Catalog = Pick<ProfileSnapshot["catalog"], "projects" | "tags">;

// The first nine options are the two-column question. The rest are quiet rows.
const asked = (options: readonly Option[]) => options.slice(0, 9);
const more = (options: readonly Option[]) => options.slice(9);

// A row opens its field, or its section, from the button the person pressed: History returns focus to it.
export type OpenField = (
  field: CompactField,
  event: Event,
  trigger: HTMLElement,
) => void;

export function CompactOverview({
  task,
  values,
  catalog,
  relations,
  onOpen,
}: {
  task: Task;
  values: TaskDraft;
  catalog: Catalog;
  // How many Dependencies the Task has: the Dependencies row says it.
  relations: number;
  onOpen: OpenField;
}) {
  const summary = (option: Option) =>
    compactSummary(option.key, task, values, catalog, {}, relations);
  const id = useId();
  return (
    <div className="task-editor-ask">
      <p className="task-editor-ask-title">{values.title || "Untitled Task"}</p>
      <h3 className="task-editor-question">What do you want to change?</h3>
      <ul className="task-editor-ask-grid">
        {asked(compactOptionsFor(task)).map((option) => (
          <li key={option.key}>
            <button
              type="button"
              className="task-editor-ask-option"
              data-option={option.key}
              aria-label={option.label}
              aria-describedby={`${id}-${option.key}`}
              onClick={(event) =>
                onOpen(option.key, event.nativeEvent, event.currentTarget)
              }
            >
              <Icon name={option.icon} />
              <span>{option.label}</span>
              <small id={`${id}-${option.key}`}>{summary(option)}</small>
            </button>
          </li>
        ))}
      </ul>
      <ul className="task-editor-drills" aria-label="More about this Task">
        {more(compactOptionsFor(task)).map((option) => (
          <li key={option.key}>
            <button
              type="button"
              className="task-editor-drill"
              data-option={option.key}
              aria-label={option.label}
              aria-describedby={`${id}-${option.key}`}
              onClick={(event) =>
                onOpen(option.key, event.nativeEvent, event.currentTarget)
              }
            >
              <Icon name={option.icon} />
              <span>{option.label}</span>
              <small id={`${id}-${option.key}`}>{summary(option)}</small>
              <Icon name="forward" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CompactNav({
  task,
  field,
  onField,
  onBack,
}: {
  task: Pick<Task, "external_id">;
  field: CompactField;
  onField: OpenField;
  onBack: (event: Event) => void;
}) {
  const nav = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    nav.current
      ?.querySelector("[aria-current]")
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  });
  return (
    <Toolbar ref={nav} className="task-editor-nav" aria-label="Fields">
      <ToolbarButton
        className="task-editor-nav-item"
        aria-label="All fields"
        onClick={(event) => onBack(event.nativeEvent)}
      >
        <Icon name="fields" />
      </ToolbarButton>
      {compactOptionsFor(task).map((option) => (
        <ToolbarButton
          key={option.key}
          className="task-editor-nav-item"
          aria-current={option.key === field || undefined}
          onClick={(event) => {
            if (option.key !== field)
              onField(option.key, event.nativeEvent, event.currentTarget);
          }}
        >
          <Icon name={option.icon} />
          {option.label}
        </ToolbarButton>
      ))}
    </Toolbar>
  );
}
