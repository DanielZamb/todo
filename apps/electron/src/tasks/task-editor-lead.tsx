import { taskDisplayFields } from "@todo/contract";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Textarea } from "@ui-sdk/react/textarea";
import { Icon } from "../shell/icons.tsx";
import type { Task, TaskDraft } from "./commands.ts";
import type { CompactField } from "./task-editor-state.ts";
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
}: {
  values: TaskDraft;
  locked: boolean;
  active: CompactField | null;
  onChange: <Key extends "title" | "description">(
    key: Key,
    value: TaskDraft[Key],
    event: Event | undefined,
  ) => void;
}) {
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
        name="description"
        className="task-editor-description"
        data-field="description"
        data-active={active === "description" || undefined}
      >
        <FieldLabel className="sr-only">{leadLabels.description}</FieldLabel>
        <Textarea
          rows={2}
          placeholder="Add a description. Markdown works."
          value={values.description ?? ""}
          readOnly={locked}
          onValueChange={(value, details) =>
            onChange("description", value === "" ? null : value, details.event)
          }
        />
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
