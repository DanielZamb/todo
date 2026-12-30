import { taskDisplayFields } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Textarea } from "@ui-sdk/react/textarea";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../shell/icons.tsx";
import type { Task, TaskDraft } from "./commands.ts";
import type { CompactField } from "./task-editor-state.ts";
import { TaskMarkdown } from "./task-markdown.tsx";
import { toggleMarkdownCheckbox } from "./task-markdown-parse.ts";
import { titleKeyAction, titleText } from "./task-title-input.ts";

const leadLabels = Object.fromEntries(
  taskDisplayFields
    .filter((field) => field.group === "Lead")
    .map(({ key, label }) => [key, label]),
);

export function EditorContext({
  profile,
  project,
  status,
}: {
  profile: string;
  project: string;
  status: Task["status"];
}) {
  return (
    <p className="task-editor-context">
      <span>
        <span className="sr-only">Profile · </span>
        {profile}
      </span>
      <Icon name="forward" />
      <span>{project}</span>
      {status !== "open" && (
        <span className="task-editor-status" data-status={status}>
          {status}
        </span>
      )}
    </p>
  );
}

export function LeadFields({
  values,
  locked,
  active,
  onChange,
  onOpenLink,
}: {
  values: TaskDraft;
  locked: boolean;
  active: CompactField | null;
  onChange: <Key extends "title" | "description">(
    key: Key,
    value: TaskDraft[Key],
    event: Event | undefined,
  ) => void;
  onOpenLink?: (url: string) => void;
}) {
  const [editingDescription, setEditingDescription] = useState(false);
  const descriptionFieldRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const descriptionText = values.description ?? "";
  const hasDescription = descriptionText.trim().length > 0;
  const showingPreview = hasDescription && !editingDescription;

  const focusDescriptionTextarea = useCallback(() => {
    setEditingDescription(true);
    queueMicrotask(() => {
      descriptionFieldRef.current?.querySelector("textarea")?.focus();
    });
  }, []);

  useEffect(() => {
    const node = previewRef.current;
    if (!showingPreview || locked || !node) return;
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest("a, button, [role='checkbox'], [data-slot='checkbox']")
      ) {
        return;
      }
      if (window.getSelection?.()?.toString()) return;
      focusDescriptionTextarea();
    };
    node.addEventListener("click", onClick);
    return () => node.removeEventListener("click", onClick);
  }, [showingPreview, locked, focusDescriptionTextarea]);

  return (
    <>
      <Field
        name="title"
        className="task-editor-title"
        data-field="title"
        data-active={active === "title" || undefined}
      >
        <FieldLabel className="sr-only">{leadLabels.title}</FieldLabel>
        <Textarea
          rows={1}
          required
          placeholder="Task title"
          value={values.title}
          readOnly={locked}
          onValueChange={(value, details) =>
            onChange("title", titleText(value), details.event)
          }
          onKeyDown={(event) => {
            if (titleKeyAction(event.nativeEvent) !== "submit") return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }}
        />
      </Field>
      <Field
        ref={descriptionFieldRef}
        name="description"
        className="task-editor-description"
        data-field="description"
        data-active={active === "description" || undefined}
        data-mode={showingPreview ? "preview" : "edit"}
        onBlur={(event) => {
          const next = event.relatedTarget as Node | null;
          if (!descriptionFieldRef.current?.contains(next)) {
            setEditingDescription(false);
          }
        }}
      >
        <FieldLabel className="sr-only">{leadLabels.description}</FieldLabel>
        {/* Keep the textarea mounted in preview mode so Tab, CDP fill, and Compact drill-in focus seamlessly switch into editing. */}
        <Textarea
          rows={2}
          className={showingPreview ? "sr-only" : undefined}
          placeholder="Add a description. Markdown works."
          value={descriptionText}
          readOnly={locked}
          onFocus={() => setEditingDescription(true)}
          onValueChange={(value, details) =>
            onChange("description", value === "" ? null : value, details.event)
          }
        />
        {showingPreview ? (
          <div
            ref={previewRef}
            className="task-description-preview"
            data-testid="task-description-preview"
            data-locked={locked || undefined}
          >
            <TaskMarkdown
              content={descriptionText}
              locked={locked}
              {...(onOpenLink ? { onOpenLink } : {})}
              onToggleCheckbox={(lineIndex, event) =>
                onChange(
                  "description",
                  toggleMarkdownCheckbox(descriptionText, lineIndex),
                  event,
                )
              }
            />
            {!locked && (
              <Button
                type="button"
                className="task-description-mode"
                aria-label="Edit description"
                onClick={(event) => {
                  event.stopPropagation();
                  focusDescriptionTextarea();
                }}
              >
                Edit
              </Button>
            )}
          </div>
        ) : (
          hasDescription && (
            <div className="task-description-bar">
              <Button
                type="button"
                className="task-description-mode"
                aria-label="Preview description"
                onClick={() => setEditingDescription(false)}
              >
                Preview
              </Button>
            </div>
          )
        )}
      </Field>
    </>
  );
}

export function focusField(form: HTMLFormElement) {
  const target =
    form.querySelector<HTMLElement>(
      '[data-active] :is(textarea, [role="radio"][aria-checked="true"], [role="radio"]:not([aria-disabled="true"]), button:not(:disabled))',
    ) ?? form.querySelector<HTMLElement>("[data-active]");
  target?.focus();
}
