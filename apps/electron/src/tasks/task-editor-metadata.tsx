import type { ProfileSnapshot } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import { useState } from "react";
import { HiddenValue } from "../shell/hidden-value.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { Task, TaskDraft } from "./commands.ts";
import {
  isValidTaskSource,
  normalizeExternalId,
  parseEstimateMinutes,
  TASK_SOURCES,
} from "./task-editor-metadata-state.ts";
import { TaskProjectPicker } from "./task-project-picker.tsx";
import { TaskTagsPicker } from "./task-tags-picker.tsx";
import "./task-editor-controls.css";
import "./task-pickers.css";

type Catalog = Pick<ProfileSnapshot["catalog"], "projects" | "tags">;

export type EditMetadataField = <Key extends keyof TaskDraft>(
  key: Key,
  value: TaskDraft[Key],
  event: Event | undefined,
) => void;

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
  return (
    <TaskProjectPicker
      value={value}
      projectName={projectName}
      projects={projects}
      locked={locked}
      onEdit={onEdit}
    />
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
  return (
    <TaskTagsPicker
      value={value}
      tagNames={tagNames}
      catalogTags={catalogTags}
      locked={locked}
      onEdit={onEdit}
    />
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
    <div className="task-estimate-field">
      <div className="task-estimate-row">
        <input
          type="number"
          min={1}
          step={1}
          inputMode="numeric"
          className="task-estimate-input"
          aria-label="Estimate (minutes)"
          placeholder="None"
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
        <span className="task-estimate-unit" aria-hidden="true">
          min
        </span>
      </div>
      {error && (
        <p className="task-picker-error" role="alert">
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
