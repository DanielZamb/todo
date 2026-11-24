import type { ProfileSnapshot } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import { Toggle } from "@ui-sdk/react/toggle";
import { useState } from "react";
import { HiddenValue } from "../shell/hidden-value.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { Task, TaskDraft } from "./commands.ts";
import {
  isValidTaskSource,
  mergePendingTagNames,
  normalizeExternalId,
  normalizeNewProjectName,
  normalizeNewTagNames,
  parseEstimateMinutes,
  TASK_SOURCES,
  toggleTagSelection,
} from "./task-editor-metadata-state.ts";
import "./task-editor-controls.css";

type Catalog = Pick<ProfileSnapshot["catalog"], "projects" | "tags">;

export type EditMetadataField = <Key extends keyof TaskDraft>(
  key: Key,
  value: TaskDraft[Key],
  event: Event | undefined,
) => void;

const newProjectValue = "__pending_new_project__";

export function ProjectField({
  value,
  projectName,
  projects,
  locked,
  onEdit,
}: {
  readonly value: Task["project_id"];
  readonly projectName?: string;
  readonly projects: Catalog["projects"];
  readonly locked: boolean;
  readonly onEdit: EditMetadataField;
}) {
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [error, setError] = useState<string>();

  const pendingName = projectName?.trim();
  const selectValue = pendingName ? newProjectValue : (value ?? "");

  function addProject(event: Event | undefined) {
    const parsed = normalizeNewProjectName(draftName);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError(undefined);
    const existing = projects.find(
      (project) => project.name.toLowerCase() === parsed.name.toLowerCase(),
    );
    if (existing) {
      onEdit("project_id", existing.id, event);
    } else {
      onEdit("project_name", parsed.name, event);
    }
    setDraftName("");
    setCreating(false);
  }

  return (
    <div className="task-edit-inline">
      <div className="task-edit-row">
        <select
          className="task-edit-select"
          aria-label="Project"
          disabled={locked}
          value={selectValue}
          onChange={(event) => {
            const next = event.currentTarget.value;
            if (next === newProjectValue) return;
            setError(undefined);
            onEdit(
              "project_id",
              next === "" ? null : (next as Task["project_id"]),
              event.nativeEvent,
            );
          }}
        >
          <option value="">No Project</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
          {pendingName && (
            <option value={newProjectValue}>New: {pendingName}</option>
          )}
        </select>
        {!creating && (
          <Button
            type="button"
            className="task-edit-btn"
            disabled={locked}
            onClick={() => {
              setError(undefined);
              setDraftName(pendingName ?? "");
              setCreating(true);
            }}
          >
            New project
          </Button>
        )}
      </div>
      {creating && (
        <div className="task-edit-row">
          <input
            type="text"
            className="task-edit-input"
            aria-label="New project name"
            placeholder="Project name"
            value={draftName}
            disabled={locked}
            onChange={(event) => setDraftName(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addProject(event.nativeEvent);
              }
            }}
          />
          <Button
            type="button"
            className="task-edit-btn"
            data-variant="solid"
            disabled={locked}
            onClick={(event) => addProject(event.nativeEvent)}
          >
            Use project
          </Button>
          <Button
            type="button"
            className="task-edit-btn"
            onClick={() => {
              setError(undefined);
              setCreating(false);
            }}
          >
            Close
          </Button>
        </div>
      )}
      {error && (
        <p className="task-edit-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function TagsField({
  value,
  tagNames,
  catalogTags,
  locked,
  onEdit,
}: {
  readonly value: Task["tags"];
  readonly tagNames?: readonly string[];
  readonly catalogTags: Catalog["tags"];
  readonly locked: boolean;
  readonly onEdit: EditMetadataField;
}) {
  const [creating, setCreating] = useState(false);
  const [draftTags, setDraftTags] = useState("");
  const [error, setError] = useState<string>();
  const pendingNames = tagNames ?? [];

  function addTags(event: Event | undefined) {
    const parsed = normalizeNewTagNames(
      draftTags,
      value.length + pendingNames.length,
    );
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError(undefined);
    const byName = new Map(
      catalogTags.map((tag) => [tag.name.toLowerCase(), tag]),
    );
    let nextIds = value;
    const unmatched: string[] = [];
    for (const name of parsed.names) {
      const existing = byName.get(name);
      if (existing) {
        if (!nextIds.includes(existing.id)) nextIds = [...nextIds, existing.id];
      } else {
        unmatched.push(name);
      }
    }
    if (nextIds !== value) onEdit("tags", nextIds, event);
    const selectedCatalogNames = new Set(
      nextIds
        .map((id) =>
          catalogTags.find((tag) => tag.id === id)?.name.toLowerCase(),
        )
        .filter((name): name is string => Boolean(name)),
    );
    const mergedPending = mergePendingTagNames(
      pendingNames,
      unmatched,
      selectedCatalogNames,
    );
    if (unmatched.length > 0 || mergedPending.length !== pendingNames.length) {
      onEdit("tag_names", mergedPending, event);
    }
    setDraftTags("");
    setCreating(false);
  }

  return (
    <div className="task-edit-inline">
      <fieldset className="task-edit-chips" aria-label="Tags">
        {catalogTags.map((tag) => {
          const pressed = value.includes(tag.id);
          return (
            <Toggle
              key={tag.id}
              className="task-edit-chip"
              aria-label={`Tag ${tag.name}`}
              pressed={pressed}
              disabled={locked}
              onPressedChange={(next, details) => {
                if (next !== pressed && !locked) {
                  onEdit(
                    "tags",
                    toggleTagSelection(value, tag.id),
                    details.event,
                  );
                }
              }}
            >
              #{tag.name}
            </Toggle>
          );
        })}
        {pendingNames.map((name) => (
          <Button
            key={name}
            type="button"
            className="task-edit-chip task-edit-chip-pending"
            aria-label={`Remove pending tag ${name}`}
            disabled={locked}
            onClick={(event) =>
              onEdit(
                "tag_names",
                pendingNames.filter((item) => item !== name),
                event.nativeEvent,
              )
            }
          >
            #{name} ×
          </Button>
        ))}
        {!creating && (
          <Button
            type="button"
            className="task-edit-btn"
            disabled={locked}
            onClick={() => {
              setError(undefined);
              setCreating(true);
            }}
          >
            New tag
          </Button>
        )}
      </fieldset>
      {creating && (
        <div className="task-edit-row">
          <input
            type="text"
            className="task-edit-input"
            aria-label="New tag names"
            placeholder="tag-one, tag-two"
            value={draftTags}
            disabled={locked}
            onChange={(event) => setDraftTags(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addTags(event.nativeEvent);
              }
            }}
          />
          <Button
            type="button"
            className="task-edit-btn"
            data-variant="solid"
            disabled={locked}
            onClick={(event) => addTags(event.nativeEvent)}
          >
            Add tag
          </Button>
          <Button
            type="button"
            className="task-edit-btn"
            onClick={() => {
              setError(undefined);
              setCreating(false);
            }}
          >
            Close
          </Button>
        </div>
      )}
      {error && (
        <p className="task-edit-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function EstimateField({
  value,
  locked,
  onEdit,
}: {
  readonly value: Task["estimate_min"];
  readonly locked: boolean;
  readonly onEdit: EditMetadataField;
}) {
  const [text, setText] = useState(() => (value === null ? "" : String(value)));
  const [lastProp, setLastProp] = useState(value);
  const [error, setError] = useState<string>();

  if (value !== lastProp) {
    setLastProp(value);
    setText(value === null ? "" : String(value));
    setError(undefined);
  }

  return (
    <div className="task-edit-inline">
      <div className="task-edit-row">
        <input
          type="number"
          min={1}
          step={1}
          inputMode="numeric"
          className="task-edit-control"
          aria-label="Estimate (minutes)"
          placeholder="Minutes"
          value={text}
          disabled={locked}
          onChange={(event) => {
            const raw = event.currentTarget.value;
            setText(raw);
            const parsed = parseEstimateMinutes(raw);
            if (!parsed.ok) {
              setError(parsed.error);
              return;
            }
            setError(undefined);
            onEdit("estimate_min", parsed.value, event.nativeEvent);
          }}
        />
        {value !== null && (
          <Button
            type="button"
            className="task-edit-btn"
            disabled={locked}
            onClick={(event) => {
              setError(undefined);
              setText("");
              onEdit("estimate_min", null, event.nativeEvent);
            }}
          >
            Clear
          </Button>
        )}
      </div>
      {error && (
        <p className="task-edit-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function SourceField({
  value,
  locked,
  onEdit,
}: {
  readonly value: string;
  readonly locked: boolean;
  readonly onEdit: EditMetadataField;
}) {
  return (
    <select
      className="task-edit-select"
      aria-label="Source"
      disabled={locked}
      value={isValidTaskSource(value) ? value : "manual"}
      onChange={(event) => {
        const next = event.currentTarget.value;
        if (isValidTaskSource(next)) {
          onEdit("source", next, event.nativeEvent);
        }
      }}
    >
      {TASK_SOURCES.map((source) => (
        <option key={source} value={source}>
          {source}
        </option>
      ))}
    </select>
  );
}

export function ExternalIdField({
  value,
  locked,
  profiler,
  onEdit,
}: {
  readonly value: string | null | undefined;
  readonly locked: boolean;
  readonly profiler?: ShellProfiler;
  readonly onEdit: EditMetadataField;
}) {
  const [editing, setEditing] = useState(false);
  const [draftValue, setDraftValue] = useState("");
  const [error, setError] = useState<string>();

  if (!editing) {
    return (
      <div className="task-edit-row">
        {value ? (
          <HiddenValue
            label="External id"
            value={value}
            profiler={profiler}
            showLabel={false}
          />
        ) : (
          <span>—</span>
        )}
        <Button
          type="button"
          className="task-edit-btn"
          disabled={locked}
          onClick={() => {
            setError(undefined);
            setDraftValue(value ?? "");
            setEditing(true);
          }}
        >
          {value ? "Edit external ID" : "Set external ID"}
        </Button>
      </div>
    );
  }

  return (
    <div className="task-edit-inline">
      <div className="task-edit-row">
        <input
          type="text"
          className="task-edit-input"
          aria-label="External id"
          placeholder="External reference ID"
          value={draftValue}
          disabled={locked}
          onChange={(event) => setDraftValue(event.currentTarget.value)}
        />
        <Button
          type="button"
          className="task-edit-btn"
          data-variant="solid"
          disabled={locked}
          onClick={(event) => {
            const parsed = normalizeExternalId(draftValue);
            if (!parsed.ok) {
              setError(parsed.error);
              return;
            }
            setError(undefined);
            onEdit("external_id", parsed.value, event.nativeEvent);
            setEditing(false);
          }}
        >
          Apply
        </Button>
        <Button
          type="button"
          className="task-edit-btn"
          onClick={() => {
            setError(undefined);
            setEditing(false);
          }}
        >
          Close
        </Button>
      </div>
      {error && (
        <p className="task-edit-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
