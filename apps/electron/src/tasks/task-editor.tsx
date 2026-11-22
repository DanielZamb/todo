import { taskDisplayFields } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Textarea } from "@ui-sdk/react/textarea";
import {
  type FormEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type DesktopBridge, wideWindowWidth } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import { HiddenValue } from "../shell/hidden-value.tsx";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { TaskIdentity } from "../shell/task-id.tsx";
import {
  editTask,
  type Task,
  type TaskDraft,
  type Transition,
  transitionTask,
} from "./commands.ts";
import { TaskDetails } from "./task-details.tsx";
import { taskInteraction, useTaskWrite } from "./task-write.ts";
import "./task-editor.css";

export type TaskEditorHost = {
  session: DesktopSession;
  bridge: DesktopBridge;
  profiler?: ShellProfiler;
  canWrite: boolean;
  pending: boolean;
  dismiss: (event: Event | undefined) => void;
};
export type EditorDraft = { base: Task; values: TaskDraft };

const transitionLabels = {
  complete: "Complete task",
  cancel: "Cancel task",
  reopen: "Reopen task",
} satisfies Record<Transition, string>;
const compactQuery = `(width < ${wideWindowWidth}px)`;
const leadFields = taskDisplayFields
  .filter((field) => field.group === "Lead")
  .sort((a, b) => a.order - b.order);

function subscribeToLayout(listener: () => void) {
  const media = matchMedia(compactQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

export function TaskEditor({
  task,
  seriesRule,
  session,
  bridge,
  profiler,
  pending,
  canWrite,
  dismiss,
  catalog,
  connection,
  initialDraft,
  back,
}: TaskEditorHost & {
  task: Task;
  seriesRule?: Parameters<typeof TaskDetails>[0]["seriesRule"];
  catalog: Parameters<typeof TaskDetails>[0]["catalog"] & {
    profile: { name: string };
  };
  connection: ReactNode;
  initialDraft: EditorDraft | undefined;
  back: (event: Event, draft: EditorDraft | undefined) => void;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const [attemptedTransition, setAttemptedTransition] = useState<Transition>();
  const write = useTaskWrite(session, task.profile_id, profiler);
  const field = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [fieldName, setFieldName] = useState("title");
  const compact = useSyncExternalStore(
    subscribeToLayout,
    () => matchMedia(compactQuery).matches,
  );
  useLayoutEffect(() => field.current?.focus(), []);
  useShortcut(
    "mod+s",
    (event) => {
      if (form.current?.reportValidity()) save(event);
    },
    {
      allowInInput: true,
      when: () => form.current?.contains(document.activeElement) ?? false,
    },
  );
  useShortcut("escape", (event) => dismiss(event), {
    allowInInput: true,
    when: () =>
      !pending && form.current?.contains(document.activeElement) === true,
  });

  const busy = pending || write.state.kind === "pending";
  const unknown =
    write.state.kind === "unknown" || write.state.kind === "stale_scope";
  const refusal = write.state.kind === "refused" ? write.state : undefined;
  const conflict =
    refusal?.current &&
    (task.version > refusal.current.version ? task : refusal.current);
  const locked =
    !canWrite || busy || unknown || Boolean(attemptedTransition && conflict);
  const values = draft?.values ?? task;
  const dirty =
    draft !== undefined &&
    (values.title !== draft.base.title ||
      values.description !== draft.base.description);
  const actions: readonly Transition[] =
    task.status === "done" || task.status === "cancelled"
      ? ["reopen"]
      : ["complete", "cancel"];

  function change<K extends keyof TaskDraft>(
    key: K,
    value: TaskDraft[K],
    event: Event | undefined,
  ) {
    setAttemptedTransition(undefined);
    const interaction = taskInteraction(
      profiler,
      {
        inventory_id: "I09",
        subtype: key === "title" ? "editTitle" : "editDescription",
      },
      event,
    );
    if (interaction)
      write.receipt.current = { interaction, outcome: "completed" };
    setDraft((previous) => ({
      base: previous?.base ?? task,
      values: {
        ...(previous?.values ?? {
          title: task.title,
          description: task.description,
        }),
        [key]: value,
      },
    }));
  }

  function save(event: Event) {
    if (!canWrite || busy || unknown) return;
    if (conflict && attemptedTransition) {
      write.submit(
        transitionTask(conflict, attemptedTransition),
        task.id,
        { inventory_id: "I16", subtype: "retryAction" },
        event,
        () => setAttemptedTransition(undefined),
      );
    } else if (dirty && draft) {
      write.submit(
        editTask(
          draft.base,
          draft.values,
          conflict?.version ?? draft.base.version,
        ),
        task.id,
        conflict
          ? { inventory_id: "I16", subtype: "saveResolution" }
          : { inventory_id: "I12", subtype: "save" },
        event,
        () => setDraft(undefined),
      );
    }
  }

  function transition(action: Transition, event: Event) {
    setAttemptedTransition(action);
    write.submit(
      transitionTask(task, action),
      task.id,
      { inventory_id: "I12", subtype: action },
      event,
      () => setAttemptedTransition(undefined),
    );
  }

  function editorField({ key, label }: (typeof leadFields)[number]) {
    return (
      <Field key={key} name={key} className="task-field">
        <FieldLabel className={compact ? "sr-only" : undefined}>
          {label}
        </FieldLabel>
        {key === "title" ? (
          <Input
            ref={field}
            value={values.title}
            required
            readOnly={locked}
            onValueChange={(value, details) =>
              change(key, value, details.event)
            }
          />
        ) : (
          <Textarea
            rows={4}
            value={values.description ?? ""}
            readOnly={locked}
            onValueChange={(value, details) =>
              change(key, value === "" ? null : value, details.event)
            }
          />
        )}
      </Field>
    );
  }

  return (
    <section
      className="task-editor"
      ref={write.surface}
      aria-labelledby="task-editor-title"
    >
      <header>
        <div className="task-editor-heading">
          <div className="task-editor-heading-title">
            <Button
              className="shell-control"
              aria-label="Back to tasks"
              disabled={busy || unknown}
              onClick={(event) =>
                back(event.nativeEvent, dirty ? draft : undefined)
              }
            >
              <Icon name="back" />
            </Button>
            <h2 id="task-editor-title">Edit task</h2>
          </div>
          <Menu>
            <MenuTrigger
              className="shell-control"
              disabled={
                !canWrite || busy || dirty || unknown || Boolean(conflict)
              }
            >
              Task actions
            </MenuTrigger>
            <MenuContent className="shell-menu" align="end">
              {actions.map((action) => (
                <MenuItem
                  key={action}
                  value={action}
                  onSelect={(event) => transition(action, event)}
                >
                  {transitionLabels[action]}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        </div>
        <TaskIdentity
          id={task.id}
          copyText={bridge.copyText}
          profiler={profiler}
        />
        <p className="task-version">
          {task.status} · Version {task.version}
        </p>
        <p className="task-version">Profile · {catalog.profile.name}</p>
      </header>
      <form
        ref={form}
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          save(event.nativeEvent);
        }}
        aria-busy={busy}
      >
        {compact ? (
          <Tabs
            value={fieldName}
            onValueChange={(next) => {
              if (next) setFieldName(next);
            }}
          >
            <TabsList className="task-field-tabs" aria-label="Task fields">
              {leadFields.map(({ key, label }) => (
                <TabsTab key={key} value={key}>
                  {label}
                </TabsTab>
              ))}
            </TabsList>
            {leadFields.map((descriptor) => (
              <TabsPanel
                key={descriptor.key}
                value={descriptor.key}
                keepMounted
              >
                {editorField(descriptor)}
              </TabsPanel>
            ))}
          </Tabs>
        ) : (
          leadFields.map(editorField)
        )}
        {dirty && !conflict && draft?.base.version !== task.version && (
          <p role="status">
            The Task changed while you were editing Version{" "}
            {draft?.base.version}.
          </p>
        )}
        {conflict && (
          <section className="task-conflict" aria-label="Current Task">
            <h3>Current Task</h3>
            <p role="alert">{refusal?.reason}</p>
            <dl>
              <dt>Title</dt>
              <dd>{conflict.title}</dd>
              <dt>Status</dt>
              <dd>{conflict.status}</dd>
              <dt>Version</dt>
              <dd>{conflict.version}</dd>
              <dt>Priority</dt>
              <dd>{conflict.priority}</dd>
            </dl>
            {conflict.description && (
              <HiddenValue
                label="Current description"
                value={conflict.description}
                profiler={profiler}
              />
            )}
          </section>
        )}
        <WriteFeedback state={write.state} pending={busy} />
        <footer>
          <Button
            type="button"
            className="access-secondary"
            disabled={busy}
            onClick={(event) => dismiss(event.nativeEvent)}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            data-variant="solid"
            disabled={
              !canWrite ||
              busy ||
              unknown ||
              (!dirty && !(attemptedTransition && conflict))
            }
            onClick={(event) => {
              event.preventDefault();
              if (form.current?.reportValidity()) save(event.nativeEvent);
            }}
          >
            {conflict
              ? attemptedTransition
                ? "Resubmit transition"
                : "Resubmit changes"
              : "Save changes"}
          </Button>
        </footer>
      </form>
      {connection}
      <TaskDetails
        task={task}
        seriesRule={seriesRule}
        catalog={catalog}
        profiler={profiler}
      />
    </section>
  );
}

export function WriteFeedback({
  state,
  pending,
}: {
  state: ReturnType<typeof useTaskWrite>["state"];
  pending: boolean;
}) {
  if (pending) return <p role="status">Pending…</p>;
  switch (state.kind) {
    case "settled":
      return <p role="status">Saved</p>;
    case "refused":
      return state.current ? null : <p role="alert">{state.reason}</p>;
    case "failed":
      return <p role="alert">{state.error.message}</p>;
    case "unknown":
      return <p role="alert">{state.reason}</p>;
    case "stale_scope":
      return (
        <p role="alert">
          The authorized scope changed. Check History before trying again.
        </p>
      );
    default:
      return null;
  }
}
