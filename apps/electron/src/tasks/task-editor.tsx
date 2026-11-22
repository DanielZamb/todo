import { Button } from "@ui-sdk/react/button";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type DesktopBridge, wideWindowWidth } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { TaskIdRecord, useCopyTaskId } from "../shell/task-id.tsx";
import {
  editTask,
  type Task,
  type TaskDraft,
  type Transition,
  transitionTask,
} from "./commands.ts";
import {
  type ConflictRule,
  conflictFields,
  saveGate,
  savePlan,
} from "./conflict-guard.ts";
import { seriesController } from "./series-controller.ts";
import { seriesAlert } from "./series-dialog-state.ts";
import { TaskConflict, TaskReference } from "./task-conflict.tsx";
import { TaskDetails } from "./task-details.tsx";
import { CompactNav, CompactOverview } from "./task-editor-compact.tsx";
import { writableFields } from "./task-editor-fields.ts";
import { EditorFooter } from "./task-editor-footer.tsx";
import {
  drillInteraction,
  editInteraction,
} from "./task-editor-interactions.ts";
import { EditorContext, LeadFields } from "./task-editor-lead.tsx";
import {
  type CloseTrigger,
  type CompactField,
  closeRequest,
  drillReturnField,
  type EditorAction,
  type EditorDraft,
  editorDirty,
  editorReducer,
  editorView,
  escapeAction,
  focusWithin,
  footerState,
  initialEditorState,
  restartAction,
  taskActionsState,
} from "./task-editor-state.ts";
import { copyFeedbackPlacement } from "./task-row-actions.tsx";
import { taskInteraction, useTaskWrite } from "./task-write.ts";
import "./task-editor.css";

export type TaskEditorHost = {
  session: DesktopSession;
  bridge: DesktopBridge;
  profiler?: ShellProfiler;
  canWrite: boolean;
  pending: boolean;
  dismiss: (event: Event | undefined) => void;
  // Create Series makes a new Task and the editor opens it, as candidates 15
  // and 16 do; the Task being left keeps its draft parked.
  openCreated: (
    created: Task["id"],
    draft: EditorDraft | undefined,
    announcement: string,
  ) => void;
};
export type { EditorDraft };

const formId = "task-editor-form";
const transitionLabels = {
  complete: "Complete task",
  cancel: "Cancel task",
  reopen: "Reopen task",
} satisfies Record<Transition, string>;
const compactQuery = `(width < ${wideWindowWidth}px)`;

const compactNow = () => matchMedia(compactQuery).matches;

function subscribeToLayout(listener: () => void) {
  const media = matchMedia(compactQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

export function TaskEditor({
  task,
  session,
  bridge,
  profiler,
  pending,
  canWrite,
  dismiss,
  openCreated,
  catalog,
  seriesRule,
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
  const [state, dispatch] = useReducer(
    editorReducer,
    initialDraft,
    initialEditorState,
  );
  const [attemptedTransition, setAttemptedTransition] = useState<Transition>();
  // The Version of the latest accepted Task the person has opened for review.
  const [reviewed, setReviewed] = useState<number>();
  const conflictHeading = useRef<HTMLHeadingElement>(null);
  const write = useTaskWrite(session, task.profile_id, profiler);
  const form = useRef<HTMLFormElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [seriesWriting, setSeriesWriting] = useState(false);
  const copyId = useCopyTaskId({
    id: task.id,
    copyText: bridge.copyText,
    profiler,
  });
  const entering = useRef<CompactField | null>(null);
  const compact = useSyncExternalStore(
    subscribeToLayout,
    compactNow,
    compactNow,
  );
  const view = editorView(state, compact);
  const activeField = view.kind === "field" ? view.field : null;

  useLayoutEffect(() => {
    write.surface.current?.focus();
  }, [write.surface]);

  useLayoutEffect(() => {
    const field = entering.current;
    entering.current = null;
    if (field && form.current) focusField(form.current);
    const opener = drillReturnField(state, compact);
    if (!opener) return;
    form.current
      ?.querySelector<HTMLElement>(`[data-option="${opener}"]`)
      ?.focus();
    dispatch({ type: "focusReturned" });
  });

  useShortcut(
    "mod+s",
    (event) => {
      if (form.current?.reportValidity()) save(event);
    },
    {
      allowInInput: true,
      when: () => focusWithin(write.surface.current, document.activeElement),
    },
  );
  useShortcut(
    "escape",
    (event) => {
      const action = escapeAction({ menuOpen, view });
      if (action === "close-menu") setMenuOpen(false);
      else if (action === "leave-field") leaveField(event);
      else close("escape", event);
    },
    {
      allowInInput: true,
      when: () =>
        !pending && focusWithin(write.surface.current, document.activeElement),
    },
  );

  const busy = pending || write.state.kind === "pending";
  const unknown =
    write.state.kind === "unknown" || write.state.kind === "stale_scope";
  const refusal = write.state.kind === "refused" ? write.state : undefined;
  const conflict =
    refusal?.current &&
    (task.version > refusal.current.version ? task : refusal.current);
  const locked =
    !canWrite || busy || unknown || Boolean(attemptedTransition && conflict);
  const draft = state.draft;
  const values = draft?.values ?? task;
  const dirty = editorDirty(draft);
  const actions: readonly Transition[] =
    task.status === "done" || task.status === "cancelled"
      ? ["reopen"]
      : ["complete", "cancel"];
  const menu = taskActionsState({
    busy,
    unknown,
    conflict: Boolean(conflict),
    canWrite,
    dirty,
  });
  const feedback = copyFeedbackPlacement(copyId.message, menuOpen);
  const footer = footerState({
    busy,
    canWrite,
    dirty,
    version: task.version,
  });
  const gate = saveGate({
    canWrite,
    busy,
    unknown,
    dirty,
    conflict: Boolean(conflict),
    attemptedTransition: Boolean(attemptedTransition),
  });
  // A draft is never resent against a Task that moved on (conflict-guard.ts); only a
  // transition retried after a conflict keeps its Resubmit.
  const saveLabel =
    conflict && attemptedTransition ? "Resubmit transition" : "Save changes";
  const seen = conflict ? reviewed === conflict.version : false;
  const reference = conflict ? undefined : state.reference;
  // What Save would carry that the latest accepted Task holds differently: the review's rows.
  const fields = conflict
    ? conflictFields(draft?.base ?? task, values, conflict)
    : [];
  useEffect(() => {
    if (seen || reference) conflictHeading.current?.focus();
  }, [seen, reference]);

  // Start from Version N: the latest accepted Task becomes the form's base and values, the
  // earlier draft stays on screen read only, and nothing is sent. Save is then an ordinary
  // Save against that Version, so a second conflict repeats the whole flow.
  function startFrom(rule?: ConflictRule) {
    if (!conflict) return;
    write.reset();
    setSeriesWriting(false);
    setReviewed(undefined);
    setAttemptedTransition(undefined);
    dispatch(
      restartAction({
        latest: conflict,
        earlier: draft?.base ?? task,
        values,
        rule,
      }),
    );
  }

  function commit(interaction: ReturnType<typeof taskInteraction>) {
    if (interaction)
      write.receipt.current = { interaction, outcome: "completed" };
  }

  function change<Key extends keyof TaskDraft>(
    key: Key,
    value: TaskDraft[Key],
    event: Event | undefined,
  ) {
    setAttemptedTransition(undefined);
    commit(taskInteraction(profiler, editInteraction[key], event));
    dispatch({ type: "change", task, key, value } as EditorAction);
  }

  function close(trigger: CloseTrigger, event: Event) {
    const request = closeRequest(trigger, draft, dirty);
    if (request.via === "back") back(event, request.draft);
    else dismiss(event);
  }

  function openField(field: CompactField, event: Event) {
    commit(taskInteraction(profiler, drillInteraction.open, event));
    entering.current = field;
    dispatch({ type: state.field === null ? "open" : "next", field });
  }

  function leaveField(event: Event) {
    commit(taskInteraction(profiler, drillInteraction.back, event));
    dispatch({ type: "back" });
  }

  function save(event: Event) {
    const plan = savePlan({
      canWrite,
      busy,
      unknown,
      dirty,
      conflict: Boolean(conflict),
      attemptedTransition: Boolean(attemptedTransition),
    });
    if (plan === "none") return;
    setSeriesWriting(false);
    if (plan === "transition" && conflict && attemptedTransition) {
      write.submit(
        transitionTask(conflict, attemptedTransition),
        task.id,
        { inventory_id: "I16", subtype: "retryAction" },
        event,
        () => setAttemptedTransition(undefined),
      );
    } else if (plan === "edit" && draft) {
      write.submit(
        editTask(draft.base, draft.values, draft.base.version),
        task.id,
        { inventory_id: "I12", subtype: "save" },
        event,
        () => dispatch({ type: "saved" }),
      );
    }
  }

  function transition(action: Transition, event: Event) {
    setSeriesWriting(false);
    setAttemptedTransition(action);
    write.submit(
      transitionTask(task, action),
      task.id,
      { inventory_id: "I12", subtype: action },
      event,
      () => setAttemptedTransition(undefined),
    );
  }

  const projectName =
    task.project_id === null
      ? "No Project"
      : (catalog.projects.find(({ id }) => id === task.project_id)?.name ??
        task.project_id);

  // Where the conflict is said: under the Task details in Wide, and first in Compact, where
  // the details are a drill-down and a panel at the end would sit below the fold.
  const conflictPanel = conflict ? (
    <TaskConflict
      latest={conflict}
      fields={fields}
      seen={seen}
      headingRef={conflictHeading}
      onReview={() => setReviewed(conflict.version)}
      onStart={() => startFrom()}
      profiler={profiler}
    />
  ) : reference ? (
    <TaskReference
      reference={reference}
      headingRef={conflictHeading}
      profiler={profiler}
    />
  ) : null;

  return (
    <section
      className="task-editor"
      ref={write.surface}
      aria-labelledby="task-editor-title"
      data-view={view.kind}
      tabIndex={-1}
    >
      <header className="task-editor-heading">
        <Button
          className="shell-control"
          aria-label="Back to tasks"
          disabled={busy || unknown}
          onClick={(event) => close("back", event.nativeEvent)}
        >
          <Icon name={compact ? "back" : "close"} />
        </Button>
        <h2 id="task-editor-title" className="sr-only">
          Edit task
        </h2>
        <p className="task-version">
          <span className="sr-only">{task.status} · </span>Version{" "}
          {task.version}
        </p>
        <Menu open={menuOpen} onOpenChange={setMenuOpen}>
          <MenuTrigger
            className="shell-control"
            aria-label="Task actions"
            disabled={menu.triggerDisabled}
          >
            <Icon name="more" />
          </MenuTrigger>
          <MenuContent className="shell-menu" align="end">
            <MenuGroup>
              {compact && (
                <MenuGroupLabel>Version {task.version}</MenuGroupLabel>
              )}
              {actions.map((action) => (
                <MenuItem
                  key={action}
                  value={action}
                  disabled={menu.transitionsDisabled}
                  onSelect={(event) => transition(action, event)}
                >
                  {transitionLabels[action]}
                </MenuItem>
              ))}
              <MenuItem
                value="copy-id"
                closeOnSelect={false}
                onSelect={(event) => {
                  void copyId.copy(event);
                }}
              >
                Copy Task id
                <span className="task-editor-menu-status" aria-hidden="true">
                  {feedback.menu}
                </span>
              </MenuItem>
              {menu.canDiscard && (
                <MenuItem
                  value="discard"
                  data-destructive=""
                  onSelect={(event) => close("discard", event)}
                >
                  Discard changes
                </MenuItem>
              )}
            </MenuGroup>
          </MenuContent>
        </Menu>
      </header>
      <div className="task-editor-body">
        <form
          id={formId}
          ref={form}
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            save(event.nativeEvent);
          }}
          aria-busy={busy}
        >
          <div className="task-editor-lead">
            <EditorContext
              profile={catalog.profile.name}
              project={projectName}
              status={task.status}
            />
            {compact && conflictPanel}
            {view.kind === "overview" && (
              <CompactOverview
                task={task}
                values={values}
                catalog={catalog}
                onOpen={openField}
              />
            )}
            {view.kind === "field" && (
              <CompactNav
                task={task}
                field={view.field}
                onField={openField}
                onBack={leaveField}
              />
            )}
            <LeadFields
              values={values}
              locked={locked}
              active={activeField}
              onChange={change}
            />
          </div>
          <TaskDetails
            task={task}
            values={values}
            seriesRule={seriesRule}
            series={seriesController({
              task,
              draft,
              values,
              conflict: conflict
                ? {
                    version: conflict.version,
                    reviewed: seen,
                    review: () => setReviewed(conflict.version),
                    startFrom,
                    fields,
                  }
                : undefined,
              reference,
              dirty,
              today: new Date().toLocaleDateString("en-CA"),
              locked,
              busy,
              alert: seriesWriting ? seriesAlert(write.state) : undefined,
              submit: (call, id, category, event, complete) => {
                setSeriesWriting(true);
                write.submit(call, id, category, event, complete);
              },
              saved: () => dispatch({ type: "saved" }),
              openCreated: (created) =>
                openCreated(created, draft, "Series created"),
            })}
            catalog={catalog}
            profiler={profiler}
            onEdit={change}
            locked={locked}
            activeField={activeField}
          />
          {view.kind === "field" && !writableFields.has(view.field) && (
            <p className="task-editor-readonly">Read only here</p>
          )}
          {dirty && !conflict && draft?.base.version !== task.version && (
            <p role="status">
              The Task changed while you were editing Version{" "}
              {draft?.base.version}.
            </p>
          )}
          {!compact && conflictPanel}
          <WriteAlerts state={write.state} />
        </form>
        {connection}
        <div className="task-editor-record">
          <TaskIdRecord
            id={task.id}
            copy={copyId.copy}
            message={feedback.announce}
            status={copyId.status}
            covered={feedback.menu !== undefined}
          />
        </div>
      </div>
      <EditorFooter
        state={footer}
        form={formId}
        canSave={gate.canSave}
        unavailable={!canWrite || busy || unknown}
        blocked={gate.blockedByConflict}
        reason={gate.blockedByConflict ? "task-conflict-reason" : undefined}
        label={saveLabel}
        onSave={(event) => {
          if (form.current?.reportValidity()) save(event);
        }}
      />
    </section>
  );
}

function focusField(form: HTMLFormElement) {
  const target =
    form.querySelector<HTMLElement>(
      '[data-active] :is(textarea, [role="radio"][aria-checked="true"], [role="radio"]:not([aria-disabled="true"]), button:not(:disabled))',
    ) ?? form.querySelector<HTMLElement>("[data-active]");
  target?.focus();
}

export function WriteFeedback({
  state,
  pending,
}: {
  state: ReturnType<typeof useTaskWrite>["state"];
  pending: boolean;
}) {
  if (pending) return <p role="status">Pending…</p>;
  if (state.kind === "settled") return <p role="status">Saved</p>;
  return <WriteAlerts state={state} />;
}

// The editor's footer says saved, pending and offline. The form adds alerts only.
function WriteAlerts({
  state,
}: {
  state: ReturnType<typeof useTaskWrite>["state"];
}) {
  switch (state.kind) {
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
