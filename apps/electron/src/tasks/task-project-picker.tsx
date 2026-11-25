import type { ProfileSnapshot } from "@todo/client-core";
import {
  Combobox,
  ComboboxContent,
  ComboboxCreate,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from "@ui-sdk/react/combobox";
import { useState } from "react";
import { Icon } from "../shell/icons.tsx";
import type { Task, TaskDraft } from "./commands.ts";
import { normalizeNewProjectName } from "./task-editor-metadata-state.ts";
import "./task-pickers.css";

type CatalogProjects = ProfileSnapshot["catalog"]["projects"];
const NO_PROJECT_VALUE = "__no_project__";

export type EditMetadata = <Key extends keyof TaskDraft>(
  key: Key,
  value: TaskDraft[Key],
  event: Event | undefined,
) => void;

export function TaskProjectPicker({
  value,
  projectName,
  projects,
  locked,
  onEdit,
}: {
  readonly value: Task["project_id"];
  readonly projectName?: string;
  readonly projects: CatalogProjects;
  readonly locked: boolean;
  readonly onEdit: EditMetadata;
}) {
  const [triggerEl, setTriggerEl] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string>();

  const pendingName = projectName?.trim();
  const currentValue = pendingName
    ? `pending:${pendingName}`
    : (value ?? NO_PROJECT_VALUE);

  const labelFor = (itemValue: string) => {
    if (itemValue === NO_PROJECT_VALUE) return "No Project";
    if (itemValue.startsWith("pending:")) return itemValue.slice(8);
    return projects.find((entry) => entry.id === itemValue)?.name ?? itemValue;
  };

  function commitProjectName(raw: string, event: Event | undefined) {
    const parsed = normalizeNewProjectName(raw);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError(undefined);
    const existing = projects.find(
      (entry) => entry.name.toLowerCase() === parsed.name.toLowerCase(),
    );
    if (existing) onEdit("project_id", existing.id, event);
    else onEdit("project_name", parsed.name, event);
    setQuery("");
    setOpen(false);
  }

  return (
    <div className="task-picker-field" data-picker="project">
      <Combobox
        value={currentValue}
        itemToLabel={labelFor}
        query={query}
        onQueryChange={(next) => {
          setQuery(next);
          if (error) setError(undefined);
        }}
        open={open}
        disabled={locked}
        autoHighlight
        onOpenChange={(next) => {
          if (locked && next) return;
          setOpen(next);
          if (next) {
            setQuery("");
            setError(undefined);
          }
        }}
        onOpenChangeComplete={(next) => {
          if (!next) triggerEl?.focus();
        }}
        onValueChange={(next, details) => {
          if (locked || typeof next !== "string") return;
          setError(undefined);
          if (next === NO_PROJECT_VALUE) {
            onEdit("project_id", null, details?.event);
          } else if (next.startsWith("pending:")) {
            onEdit("project_name", next.slice(8), details?.event);
          } else {
            onEdit("project_id", next as Task["project_id"], details?.event);
          }
          setQuery("");
          setOpen(false);
        }}
      >
        <ComboboxTrigger
          ref={setTriggerEl}
          type="button"
          className="task-picker-trigger"
          aria-label="Project"
          disabled={locked}
          data-empty={!pendingName && value === null ? "" : undefined}
        >
          <span className="task-picker-trigger-label">
            <ComboboxValue>
              {(state) => state.label || "No Project"}
            </ComboboxValue>
          </span>
          <Icon name="chevronDown" />
        </ComboboxTrigger>
        <ComboboxContent
          anchor={triggerEl}
          className="task-picker-popover"
          align="start"
          sideOffset={6}
        >
          <div className="task-picker-search">
            <Icon name="search" />
            <ComboboxInput
              autoFocus
              aria-label="Project name"
              placeholder="Find or create project…"
            />
          </div>
          <ComboboxEmpty className="task-picker-empty">
            No matching project.
          </ComboboxEmpty>
          <ComboboxList className="task-picker-list">
            <ComboboxItem
              className="task-picker-item"
              value={NO_PROJECT_VALUE}
              label="No Project"
            >
              <span>No Project</span>
              <ComboboxItemIndicator>
                <Icon name="check" />
              </ComboboxItemIndicator>
            </ComboboxItem>
            {projects.map((project) => (
              <ComboboxItem
                key={project.id}
                className="task-picker-item"
                value={project.id}
                label={project.name}
              >
                <span>{project.name}</span>
                <ComboboxItemIndicator>
                  <Icon name="check" />
                </ComboboxItemIndicator>
              </ComboboxItem>
            ))}
            {pendingName && (
              <ComboboxItem
                className="task-picker-item"
                value={`pending:${pendingName}`}
                label={pendingName}
              >
                <span>{pendingName}</span>
                <ComboboxItemIndicator>
                  <Icon name="check" />
                </ComboboxItemIndicator>
              </ComboboxItem>
            )}
            <ComboboxCreate
              className="task-picker-create"
              minLength={1}
              onCreate={(raw) => commitProjectName(raw, undefined)}
            >
              {(state) => (
                <>
                  <Icon name="add" />
                  <span>Create “{state.query.trim()}”</span>
                </>
              )}
            </ComboboxCreate>
          </ComboboxList>
          {error && (
            <p className="task-picker-error" role="alert">
              {error}
            </p>
          )}
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
